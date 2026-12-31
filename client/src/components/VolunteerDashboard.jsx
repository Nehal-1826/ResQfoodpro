import React, { useEffect, useState } from 'react';
import {
  Truck, QrCode, MapPin, Copy, ShieldAlert, Check, Navigation, Phone, Radio, Clock, CheckCircle2, AlertTriangle
} from 'lucide-react';
import { apiFetch } from '../api';

const DELAY_CHIPS = ['Heavy Traffic', 'Kitchen Delay', 'Rain / Weather', 'Vehicle Issue'];

export default function VolunteerDashboard({ data, onRefresh, onOpenMap }) {
  const { deliveries } = data;
  const [availability, setAvailability] = useState('available');
  const [viewTab, setViewTab] = useState('active'); // 'active' | 'completed'
  const [feedback, setFeedback] = useState(null);
  const [delayReason, setDelayReason] = useState({});
  const [routeStep, setRouteStep] = useState({});
  const [autoBroadcastTaskId, setAutoBroadcastTaskId] = useState(null);

  const activeDeliveries = deliveries.filter((d) => !['HANDED_OVER', 'CANCELLED', 'FAILED'].includes(d.status));
  const completedDeliveries = deliveries.filter((d) => d.status === 'HANDED_OVER');
  const totalMealsRescued = completedDeliveries.reduce((sum, d) => sum + (d.received_qty || d.allocated_qty || 0), 0);

  async function toggleDuty(nextStatus) {
    try {
      await apiFetch('/volunteers/availability', {
        method: 'PATCH',
        body: JSON.stringify({ availability: nextStatus })
      });
      setAvailability(nextStatus);
      setFeedback({ type: 'success', text: `Partner status set to ${nextStatus.toUpperCase()}` });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function updateStatus(taskId, status, customReason = null) {
    setFeedback(null);
    try {
      await apiFetch(`/deliveries/${taskId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status, delayReason: customReason || delayReason[taskId] })
      });
      setFeedback({ type: 'success', text: `Delivery status updated to ${status}` });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function shareLocation(d, simulateStep = false) {
    const sendCoords = async (lat, lng, label) => {
      try {
        await apiFetch(`/deliveries/${d.id}/location`, {
          method: 'POST',
          body: JSON.stringify({ lat, lng })
        });
        setFeedback({ type: 'success', text: `${label} (${lat.toFixed(4)}, ${lng.toFixed(4)})` });
      } catch (err) {
        setFeedback({ type: 'error', text: err.message });
      }
    };

    if (!simulateStep && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => sendCoords(pos.coords.latitude, pos.coords.longitude, 'Live device GPS broadcast'),
        () => {
          const step = Math.min(1, ((routeStep[d.id] || 0) + 0.25));
          setRouteStep((prev) => ({ ...prev, [d.id]: step }));
          const lat = d.pickup_lat + (d.drop_lat - d.pickup_lat) * step;
          const lng = d.pickup_lng + (d.drop_lng - d.pickup_lng) * step;
          sendCoords(lat, lng, `Route GPS (${Math.round(step * 100)}% to NGO)`);
        },
        { enableHighAccuracy: true, timeout: 3500 }
      );
      return;
    }

    const step = Math.min(1, ((routeStep[d.id] || 0) + 0.25));
    setRouteStep((prev) => ({ ...prev, [d.id]: step }));
    const lat = d.pickup_lat + (d.drop_lat - d.pickup_lat) * step;
    const lng = d.pickup_lng + (d.drop_lng - d.pickup_lng) * step;
    await sendCoords(lat, lng, `Simulated route GPS (${Math.round(step * 100)}% to NGO)`);
  }

  // Swiggy/Zomato-style auto-GPS ping every 8 seconds when enabled
  useEffect(() => {
    if (!autoBroadcastTaskId) return;
    const task = activeDeliveries.find((d) => d.id === autoBroadcastTaskId);
    if (!task) {
      setAutoBroadcastTaskId(null);
      return;
    }
    const timer = setInterval(() => {
      shareLocation(task, true);
    }, 8000);
    return () => clearInterval(timer);
  }, [autoBroadcastTaskId, activeDeliveries.length]);

  async function ackRevocation(leaseId) {
    try {
      await apiFetch(`/custody-leases/${leaseId}/ack-revocation`, { method: 'POST' });
      setFeedback({ type: 'success', text: 'Revocation acknowledged. Donor can now reassign safely.' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  function copyToken(token) {
    navigator.clipboard.writeText(token);
    setFeedback({ type: 'success', text: 'Custody code copied! Show QR or paste token to Donor.' });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Swiggy / Zomato Partner Top Summary Bar */}
      <div className="grid-3">
        <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div className="kpi-label">Partner Duty Status</div>
            <div style={{ fontWeight: 700, fontSize: '1.1rem', color: availability === 'offline' ? 'var(--danger)' : 'var(--primary)', textTransform: 'uppercase' }}>
              {availability.replace('_', ' ')}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.35rem' }}>
            <button
              className={`btn btn-sm ${availability === 'available' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => toggleDuty('available')}
            >
              Online
            </button>
            <button
              className={`btn btn-sm ${availability === 'offline' ? 'btn-danger' : 'btn-secondary'}`}
              onClick={() => toggleDuty('offline')}
            >
              Offline
            </button>
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">Active Delivery Tasks</div>
          <div className="kpi-value">{activeDeliveries.length}</div>
        </div>

        <div className="card">
          <div className="kpi-label">Completed &amp; Meals Rescued</div>
          <div className="kpi-value" style={{ color: 'var(--primary)' }}>
            {completedDeliveries.length} <span style={{ fontSize: '0.9rem', fontWeight: 500, color: 'var(--muted)' }}>({totalMealsRescued} meals)</span>
          </div>
        </div>
      </div>

      {feedback && (
        <div className={`alert ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`}>
          {feedback.text}
        </div>
      )}

      <div className="tabs" style={{ marginBottom: 0 }}>
        <button className={`tab ${viewTab === 'active' ? 'active' : ''}`} onClick={() => setViewTab('active')}>
          Active Deliveries ({activeDeliveries.length})
        </button>
        <button className={`tab ${viewTab === 'completed' ? 'active' : ''}`} onClick={() => setViewTab('completed')}>
          Completed History ({completedDeliveries.length})
        </button>
      </div>

      {viewTab === 'active' && (
        activeDeliveries.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: '2.5rem' }}>
            <Truck size={36} color="#9ca3af" style={{ marginBottom: '0.5rem' }} />
            <h3 style={{ margin: '0 0 0.25rem' }}>You&apos;re Online &amp; Ready for Pickup</h3>
            <p style={{ color: 'var(--muted)', margin: 0, fontSize: '0.88rem' }}>
              New delivery assignments from Donors will appear here automatically in real time.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {activeDeliveries.map((d) => {
              const gmapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${d.pickup_lat},${d.pickup_lng}&destination=${d.drop_lat},${d.drop_lng}&travelmode=driving`;
              const isAuto = autoBroadcastTaskId === d.id;

              return (
                <div key={d.id} className="card" style={{ borderLeft: '4px solid #15803d' }}>
                  {/* Header */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.9rem' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontWeight: 700, color: '#15803d' }}>{d.batch_code}</span>
                        <span className="pill pill-blue">{d.status}</span>
                        <span className="pill pill-green">{d.allocated_qty} {d.unit}</span>
                      </div>
                      <h3 style={{ margin: '0.3rem 0 0' }}>{d.food_name}</h3>
                    </div>

                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <a href={gmapsUrl} target="_blank" rel="noreferrer" className="btn btn-amber btn-sm" style={{ textDecoration: 'none' }}>
                        <Navigation size={14} /> Navigate (Google Maps)
                      </a>
                      <button className="btn btn-secondary btn-sm" onClick={() => onOpenMap(d)}>
                        <MapPin size={14} /> Live Map
                      </button>
                      {d.lease_status === 'REVOCATION_PENDING' && (
                        <button className="btn btn-danger btn-sm" onClick={() => ackRevocation(d.lease_id)}>
                          <ShieldAlert size={14} /> Ack Revocation
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Pickup & Drop Cards (Swiggy/Blinkit style) */}
                  <div className="grid-2" style={{ marginBottom: '0.9rem' }}>
                    <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '0.75rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="pill pill-green">1. PICKUP KITCHEN</span>
                        {d.donor_phone && (
                          <a href={`tel:${d.donor_phone}`} className="btn btn-secondary btn-sm" style={{ textDecoration: 'none' }}>
                            <Phone size={12} /> Call Donor
                          </a>
                        )}
                      </div>
                      <div style={{ fontWeight: 700, marginTop: '0.35rem' }}>{d.donor_name}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>{d.pickup_address}</div>
                    </div>

                    <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '0.75rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="pill pill-amber">2. DROP NGO / SHELTER</span>
                        {d.ngo_phone && (
                          <a href={`tel:${d.ngo_phone}`} className="btn btn-secondary btn-sm" style={{ textDecoration: 'none' }}>
                            <Phone size={12} /> Call NGO
                          </a>
                        )}
                      </div>
                      <div style={{ fontWeight: 700, marginTop: '0.35rem' }}>{d.ngo_name}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>{d.drop_address}</div>
                    </div>
                  </div>

                  {/* Primary Action + Live GPS Controls */}
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.85rem' }}>
                    {d.status === 'ASSIGNED' && (
                      <button className="btn btn-primary" onClick={() => updateStatus(d.id, 'ACCEPTED')}>
                        <Check size={16} /> Accept Delivery Task
                      </button>
                    )}
                    {['COLLECTED', 'DELAYED'].includes(d.status) && (
                      <button className="btn btn-primary" onClick={() => updateStatus(d.id, 'IN_TRANSIT')}>
                        <Truck size={16} /> Start Trip to NGO
                      </button>
                    )}
                    {d.status === 'IN_TRANSIT' && (
                      <button className="btn btn-primary" onClick={() => updateStatus(d.id, 'ARRIVED')}>
                        <CheckCircle2 size={16} /> Reached NGO Drop
                      </button>
                    )}

                    <button className="btn btn-secondary btn-sm" onClick={() => shareLocation(d, false)}>
                      <MapPin size={14} /> Ping GPS Now
                    </button>
                    <button className="btn btn-secondary btn-sm" onClick={() => shareLocation(d, true)}>
                      <Navigation size={14} /> Step Along Route
                    </button>
                    <button
                      className={`btn btn-sm ${isAuto ? 'btn-amber' : 'btn-outline-green'}`}
                      onClick={() => setAutoBroadcastTaskId(isAuto ? null : d.id)}
                    >
                      <Radio size={14} /> {isAuto ? 'Auto-GPS: ON (8s)' : 'Auto-Stream GPS'}
                    </button>
                  </div>

                  {/* Quick Delay Chips */}
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.85rem' }}>
                    <span style={{ fontSize: '0.76rem', color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                      <AlertTriangle size={13} /> Report Delay:
                    </span>
                    {DELAY_CHIPS.map((chip) => (
                      <button key={chip} className="btn btn-secondary btn-sm" onClick={() => updateStatus(d.id, 'DELAYED', chip)}>
                        {chip}
                      </button>
                    ))}
                    <input
                      className="input"
                      style={{ width: 170, padding: '0.32rem 0.6rem', fontSize: '0.78rem' }}
                      placeholder="Custom delay reason..."
                      value={delayReason[d.id] || ''}
                      onChange={(e) => setDelayReason({ ...delayReason, [d.id]: e.target.value })}
                    />
                    <button className="btn btn-amber btn-sm" onClick={() => updateStatus(d.id, 'DELAYED')}>Send</button>
                  </div>

                  {/* Custody QR Handover Pass */}
                  {d.custody_token && (
                    <div style={{ background: 'var(--surface-alt)', borderRadius: 10, padding: '0.8rem', display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
                      {d.custodyQrDataUrl && <img src={d.custodyQrDataUrl} alt="Custody QR" style={{ width: 96, height: 96, borderRadius: 8 }} />}
                      <div style={{ flex: 1, minWidth: 220 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 600, fontSize: '0.86rem' }}>
                          <QrCode size={15} /> Pickup Custody Pass (v{d.lease_version})
                          <span className="pill pill-green">{d.lease_status}</span>
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--muted)', margin: '0.2rem 0' }}>
                          <Clock size={12} style={{ verticalAlign: 'middle' }} /> Lease valid until: {new Date(d.lease_expires_at).toLocaleString()}
                        </div>
                        <button className="btn btn-secondary btn-sm" onClick={() => copyToken(d.custody_token)}>
                          <Copy size={13} /> Copy Signed Pickup Token
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}

      {viewTab === 'completed' && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Completed Deliveries ({completedDeliveries.length})</h3>
          </div>
          {completedDeliveries.length === 0 ? (
            <p style={{ color: 'var(--muted)' }}>No completed deliveries yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Batch</th><th>Food</th><th>Donor → NGO</th><th>Delivered Qty</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {completedDeliveries.map((d) => (
                    <tr key={d.id}>
                      <td className="mono">{d.batch_code}</td>
                      <td>{d.food_name}</td>
                      <td>{d.donor_name} → {d.ngo_name}</td>
                      <td>{d.received_qty ?? d.allocated_qty} {d.unit}</td>
                      <td><span className="pill pill-green">HANDED OVER</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
