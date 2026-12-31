import React, { useEffect, useState } from 'react';
import {
  X, MapPin, Navigation, ExternalLink, RefreshCw, Truck, Phone, CheckCircle2, Clock, ShieldCheck
} from 'lucide-react';
import { apiFetch } from '../api';

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const STEPS = [
  { key: 'ASSIGNED', label: 'Assigned' },
  { key: 'ACCEPTED', label: 'Accepted' },
  { key: 'COLLECTED', label: 'Picked Up' },
  { key: 'IN_TRANSIT', label: 'On the Way' },
  { key: 'ARRIVED', label: 'Arrived' },
  { key: 'HANDED_OVER', label: 'Delivered' }
];

function getStepIndex(status) {
  if (status === 'DELAYED') return 3;
  const idx = STEPS.findIndex((s) => s.key === status);
  return idx >= 0 ? idx : 0;
}

export default function DeliveryMapModal({ delivery, socket, onClose }) {
  const [locations, setLocations] = useState([]);
  const [mapMode, setMapMode] = useState('route');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadLocations() {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch(`/deliveries/${delivery.id}/location`);
      setLocations(res.locations || []);
      if ((res.locations || []).length > 0 && mapMode === 'route') {
        setMapMode('volunteer');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadLocations();
  }, [delivery.id]);

  useEffect(() => {
    if (!socket) return;
    const onLoc = (payload) => {
      if (payload.deliveryTaskId === delivery.id) {
        setLocations((prev) => [
          {
            id: `live-${Date.now()}`,
            delivery_task_id: payload.deliveryTaskId,
            volunteer_id: payload.volunteerId,
            lat: payload.lat,
            lng: payload.lng,
            recorded_at: payload.recordedAt
          },
          ...prev
        ]);
      }
    };
    socket.on('delivery:location', onLoc);
    return () => socket.off('delivery:location', onLoc);
  }, [socket, delivery.id]);

  const latest = locations[0] || null;
  const volLat = latest ? latest.lat : delivery.pickup_lat;
  const volLng = latest ? latest.lng : delivery.pickup_lng;
  const distToDropKm = haversineKm(volLat, volLng, delivery.drop_lat, delivery.drop_lng);
  const etaMins = Math.max(2, Math.round((distToDropKm / 25) * 60));
  const currentStep = getStepIndex(delivery.status);

  let embedUrl = '';
  if (mapMode === 'volunteer' && latest) {
    embedUrl = `https://maps.google.com/maps?q=${latest.lat},${latest.lng}&z=15&output=embed`;
  } else if (mapMode === 'pickup') {
    embedUrl = `https://maps.google.com/maps?q=${delivery.pickup_lat},${delivery.pickup_lng}&z=15&output=embed`;
  } else if (mapMode === 'drop') {
    embedUrl = `https://maps.google.com/maps?q=${delivery.drop_lat},${delivery.drop_lng}&z=15&output=embed`;
  } else {
    embedUrl = `https://maps.google.com/maps?saddr=${delivery.pickup_lat},${delivery.pickup_lng}&daddr=${delivery.drop_lat},${delivery.drop_lng}&output=embed`;
  }

  const googleMapsDirUrl = `https://www.google.com/maps/dir/?api=1&origin=${volLat},${volLng}&destination=${delivery.drop_lat},${delivery.drop_lng}&travelmode=driving`;

  const headline =
    delivery.status === 'HANDED_OVER' ? 'Delivered to NGO!'
    : delivery.status === 'ARRIVED' ? 'Delivery Partner has arrived at NGO'
    : delivery.status === 'DELAYED' ? `Delayed (${delivery.delay_reason || 'Traffic'}) · ~${etaMins} mins`
    : delivery.status === 'IN_TRANSIT' ? `Arriving in ${etaMins} mins`
    : delivery.status === 'COLLECTED' ? `Picked up! Heading to NGO (${etaMins} mins)`
    : `Partner assigned · ${distToDropKm.toFixed(1)} km route`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 900, padding: 0, overflow: 'hidden' }} onClick={(e) => e.stopPropagation()}>
        {/* Blinkit / Zomato / Swiggy Hero ETA Banner */}
        <div style={{ background: 'linear-gradient(135deg, #15803d, #166534)', color: '#fff', padding: '1.1rem 1.4rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: '0.75rem', opacity: 0.85, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Live Delivery Tracker · <span className="mono">{delivery.batch_code}</span>
            </div>
            <h3 style={{ margin: '0.2rem 0 0', fontSize: '1.35rem', fontWeight: 800 }}>{headline}</h3>
          </div>
          <button className="btn btn-sm" style={{ background: 'rgba(255,255,255,0.18)', color: '#fff' }} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '1.25rem 1.4rem' }}>
          {/* 6-Step Progress Stepper */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.15rem', overflowX: 'auto', gap: '0.35rem' }}>
            {STEPS.map((s, idx) => {
              const done = idx <= currentStep;
              return (
                <div key={s.key} style={{ flex: 1, minWidth: 80, textAlign: 'center' }}>
                  <div style={{
                    height: 6,
                    borderRadius: 999,
                    background: done ? '#15803d' : '#e5e7eb',
                    marginBottom: '0.35rem',
                    transition: 'background 0.25s ease'
                  }} />
                  <div style={{ fontSize: '0.72rem', fontWeight: done ? 700 : 500, color: done ? '#15803d' : '#9ca3af' }}>
                    {s.label}
                  </div>
                </div>
              );
            })}
          </div>

          {error && <div className="alert alert-error">{error}</div>}

          {/* Map Controls */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.65rem' }}>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              <button className={`btn btn-sm ${mapMode === 'route' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMapMode('route')}>
                <Navigation size={13} /> Pickup → Drop Route
              </button>
              <button className={`btn btn-sm ${mapMode === 'volunteer' ? 'btn-primary' : 'btn-secondary'}`} disabled={!latest} onClick={() => setMapMode('volunteer')}>
                <Truck size={13} /> Live Partner Pin
              </button>
              <button className={`btn btn-sm ${mapMode === 'pickup' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMapMode('pickup')}>
                Kitchen Pin
              </button>
              <button className={`btn btn-sm ${mapMode === 'drop' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMapMode('drop')}>
                NGO Pin
              </button>
            </div>
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <button className="btn btn-secondary btn-sm" onClick={loadLocations} disabled={loading}>
                <RefreshCw size={13} /> Refresh
              </button>
              <a className="btn btn-amber btn-sm" href={googleMapsDirUrl} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                <ExternalLink size={13} /> Open Google Maps
              </a>
            </div>
          </div>

          {/* Embedded Google Map */}
          <div style={{ borderRadius: 12, overflow: 'hidden', border: '1px solid var(--border)', height: 320, background: '#e5e7eb', marginBottom: '1rem' }}>
            <iframe
              title="Google Maps Delivery Tracker"
              src={embedUrl}
              width="100%"
              height="100%"
              style={{ border: 0 }}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              allowFullScreen
            />
          </div>

          {/* Delivery Partner & Route Details */}
          <div className="grid-2">
            <div className="card" style={{ background: 'var(--surface-alt)', padding: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <div style={{ width: 38, height: 38, borderRadius: '50%', background: '#dcfce7', color: '#15803d', display: 'grid', placeItems: 'center', fontWeight: 700 }}>
                    {delivery.volunteer_name?.[0] || 'V'}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{delivery.volunteer_name || 'Assigning Partner...'}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                      {delivery.vehicle_type || 'Delivery Partner'} · <ShieldCheck size={12} style={{ verticalAlign: 'middle' }} /> Verified
                    </div>
                  </div>
                </div>
                {delivery.volunteer_phone && (
                  <a href={`tel:${delivery.volunteer_phone}`} className="btn btn-primary btn-sm" style={{ textDecoration: 'none' }}>
                    <Phone size={13} /> Call
                  </a>
                )}
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                {latest
                  ? `Last GPS ping: ${latest.lat.toFixed(4)}, ${latest.lng.toFixed(4)} at ${new Date(latest.recorded_at).toLocaleTimeString()}`
                  : 'Awaiting live GPS ping from partner device'}
              </div>
            </div>

            <div className="card" style={{ background: 'var(--surface-alt)', padding: '0.9rem' }}>
              <div style={{ fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div>
                  <span className="pill pill-green" style={{ marginRight: '0.4rem' }}>PICKUP</span>
                  <strong>{delivery.donor_name}</strong> — {delivery.pickup_address}
                </div>
                <div>
                  <span className="pill pill-amber" style={{ marginRight: '0.4rem' }}>DROP</span>
                  <strong>{delivery.ngo_name}</strong> — {delivery.drop_address}
                </div>
                <div style={{ color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Clock size={12} /> {delivery.allocated_qty} {delivery.unit} of {delivery.food_name}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
