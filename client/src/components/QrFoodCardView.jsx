import React, { useEffect, useState } from 'react';
import { QrCode, Clock, MapPin, AlertTriangle, Package, ArrowLeft, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../api';

export default function QrFoodCardView({ batchId, allocationId = null, onBack = null }) {
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ batchId });
    if (allocationId) qs.set('allocationId', allocationId);
    apiFetch(`/qr/scan?${qs.toString()}`)
      .then((res) => { if (active) setInfo(res); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [batchId, allocationId]);

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)', padding: '1.5rem' }}>
      <div style={{ maxWidth: 760, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <div style={{ fontSize: '1.35rem', fontWeight: 800 }}>
            <span style={{ color: '#15803d' }}>ResQ</span>
            <span style={{ color: '#f97316' }}>food</span>
            <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#4b5563', marginLeft: '0.6rem' }}>
              QR Food Batch Label
            </span>
          </div>
          {onBack && (
            <button className="btn btn-secondary btn-sm" onClick={onBack}>
              <ArrowLeft size={14} /> Back to Dashboard
            </button>
          )}
        </div>

        {loading && <div className="card">Loading QR food details...</div>}
        {error && <div className="alert alert-error">{error}</div>}

        {info && (
          <div className="card" style={{ padding: 0, overflow: 'hidden', borderRadius: 16 }}>
            {info.photoUrl ? (
              <img
                src={info.photoUrl}
                alt={info.foodName}
                style={{ width: '100%', maxHeight: 280, objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <div style={{ background: 'linear-gradient(135deg, #16a34a, #15803d)', color: '#fff', padding: '2rem 1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <span className="pill" style={{ background: 'rgba(255,255,255,0.2)', color: '#fff' }}>{info.category}</span>
                  <h2 style={{ margin: '0.5rem 0 0', fontSize: '1.65rem' }}>{info.foodName}</h2>
                </div>
                <Package size={44} style={{ opacity: 0.85 }} />
              </div>
            )}

            <div style={{ padding: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontWeight: 700, color: '#15803d', fontSize: '0.88rem' }}>{info.batchCode}</span>
                    <span className="pill pill-green">{info.status}</span>
                    <span className="pill pill-blue">{info.category}</span>
                  </div>
                  <h2 style={{ margin: '0.35rem 0 0.25rem' }}>{info.foodName}</h2>
                  <div style={{ fontSize: '0.88rem', color: 'var(--muted)' }}>
                    {info.description || 'Surplus food batch registered on ResQFood.'}
                  </div>
                </div>

                {info.qrDataUrl && (
                  <div style={{ textAlign: 'center', border: '1px solid var(--border)', borderRadius: 12, padding: '0.5rem', background: '#fff' }}>
                    <img src={info.qrDataUrl} alt="Batch QR" style={{ width: 120, height: 120, display: 'block' }} />
                    <div style={{ fontSize: '0.68rem', color: 'var(--muted)', fontWeight: 600 }}>SCAN FOR DETAILS</div>
                  </div>
                )}
              </div>

              <div className="grid-3" style={{ marginTop: '1.25rem' }}>
                <div className="card" style={{ background: 'var(--surface-alt)', padding: '0.85rem' }}>
                  <div className="kpi-label">Batch Quantities</div>
                  <div style={{ fontWeight: 700, fontSize: '1.05rem', marginTop: '0.2rem' }}>
                    {info.availableQty} / {info.listedQty} {info.unit} available
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                    Reserved: {info.reservedQty} · In Transit: {info.inTransitQty} · Received: {info.receivedQty}
                  </div>
                </div>

                <div className="card" style={{ background: 'var(--surface-alt)', padding: '0.85rem' }}>
                  <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    <Clock size={13} /> Safety &amp; Timing (IST)
                  </div>
                  <div style={{ fontSize: '0.8rem', marginTop: '0.25rem' }}>
                    <div><strong>Prepared:</strong> {new Date(info.preparedAt).toLocaleString()}</div>
                    <div><strong>Consume By:</strong> {new Date(info.consumeBy).toLocaleString()}</div>
                    <div><strong>Pickup Until:</strong> {new Date(info.pickupEnd).toLocaleString()}</div>
                  </div>
                </div>

                <div className="card" style={{ background: 'var(--surface-alt)', padding: '0.85rem' }}>
                  <div className="kpi-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    <MapPin size={13} /> Donor &amp; Location
                  </div>
                  <div style={{ fontSize: '0.82rem', marginTop: '0.25rem' }}>
                    <strong>{info.donorName}</strong>
                    <div style={{ color: 'var(--muted)' }}>{info.address}, {info.city}</div>
                  </div>
                </div>
              </div>

              <div className="grid-2" style={{ marginTop: '1rem' }}>
                <div className="alert alert-warn" style={{ marginBottom: 0 }}>
                  <AlertTriangle size={16} />
                  <div>
                    <strong>Declared Allergens:</strong> {info.allergens || 'None declared'}
                  </div>
                </div>
                <div className="alert alert-success" style={{ marginBottom: 0 }}>
                  <ShieldCheck size={16} />
                  <div>
                    <strong>Storage &amp; Transport:</strong> {info.storageNotes} · {info.transportNotes}
                  </div>
                </div>
              </div>

              <div style={{ marginTop: '1rem', fontSize: '0.75rem', color: 'var(--muted)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <span><QrCode size={12} style={{ verticalAlign: 'middle' }} /> Scanned as role: <strong>{info.scannedAsRole}</strong></span>
                <span>Note: Donor declarations are not microbiological safety certification (Section 8.4).</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
