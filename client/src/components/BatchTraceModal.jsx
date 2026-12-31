import React, { useEffect, useState } from 'react';
import { X, QrCode, CheckCircle2, AlertTriangle, Sparkles, ExternalLink } from 'lucide-react';
import { apiFetch } from '../api';

export default function BatchTraceModal({ batchId, onClose }) {
  const [trace, setTrace] = useState(null);
  const [verify, setVerify] = useState(null);
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [t, v, m] = await Promise.all([
          apiFetch(`/batches/${batchId}/trace`),
          apiFetch(`/batches/${batchId}/verify-ledger`),
          apiFetch(`/batches/${batchId}/match`)
        ]);
        if (!active) return;
        setTrace(t);
        setVerify(v);
        setMatches(m.matches || []);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [batchId]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="card-header">
          <h3 className="card-title"><QrCode size={18} /> Batch Traceability, QR Lineage &amp; Ledger</h3>
          <button className="btn btn-secondary btn-sm" onClick={onClose}><X size={15} /></button>
        </div>

        {loading && <p>Loading batch traceability...</p>}
        {error && <div className="alert alert-error">{error}</div>}

        {trace && (
          <>
            <div className="card" style={{ background: 'var(--surface-alt)', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <div className="mono" style={{ fontSize: '0.82rem', color: 'var(--primary)', fontWeight: 700 }}>{trace.batch.batch_code}</div>
                  <h4 style={{ margin: '0.2rem 0' }}>{trace.listing.food_name}</h4>
                  <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                    Donor: {trace.listing.donor_name} ({trace.listing.fssai_reg || 'Verified'}) · Allergens: {trace.listing.allergens}
                  </div>
                </div>
                <span className="pill pill-green">{trace.batch.status}</span>
              </div>

              <div className="grid-3" style={{ marginTop: '0.85rem', fontSize: '0.82rem' }}>
                <div>Listed: <strong>{trace.batch.listed_qty}</strong></div>
                <div>Available: <strong>{trace.batch.available_qty}</strong></div>
                <div>Reserved: <strong>{trace.batch.reserved_qty}</strong></div>
                <div>In Transit: <strong>{trace.batch.in_transit_qty}</strong></div>
                <div>Received: <strong>{trace.batch.received_qty}</strong></div>
                <div>Lost/Closed: <strong>{trace.batch.lost_rejected_qty + trace.batch.closed_qty}</strong></div>
              </div>
            </div>

            {verify && (
              <div className={`alert ${verify.consistent ? 'alert-success' : 'alert-error'}`}>
                {verify.consistent ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}
                <span>
                  {verify.consistent
                    ? `Ledger Balance Check PASSED (${verify.ledgerCount} append-only entries). Listed = Available + Reserved + In Transit + Received + Lost + Closed.`
                    : `Ledger Mismatch: ${verify.reason}`}
                </span>
              </div>
            )}

            <h4 style={{ margin: '1rem 0 0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
              <span>QR Codes (Image-Backed Food Details &amp; Child Allocations)</span>
              <a
                className="btn btn-primary btn-sm"
                href={`/?qrBatch=${batchId}`}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={13} /> Open Scanned QR Food Card
              </a>
            </h4>
            {trace.evidence?.find((ev) => ev.evidence_type === 'photo')?.url_or_data && (
              <div style={{ marginBottom: '0.85rem' }}>
                <img
                  src={trace.evidence.find((ev) => ev.evidence_type === 'photo').url_or_data}
                  alt={trace.listing.food_name}
                  style={{ maxHeight: 150, borderRadius: 10, border: '1px solid var(--border)' }}
                />
              </div>
            )}
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
              {trace.qrCodes.map((q) => (
                <div key={q.id} className="card" style={{ padding: '0.75rem', textAlign: 'center', width: 175 }}>
                  <img src={q.dataUrl} alt={q.code_type} style={{ width: 135, height: 135 }} />
                  <div className="pill pill-blue" style={{ marginTop: '0.35rem' }}>{q.code_type}</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--muted)', marginTop: '0.25rem' }}>
                    Contains full food &amp; allergen info
                  </div>
                </div>
              ))}
            </div>

            <h4 style={{ margin: '1rem 0 0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <Sparkles size={16} /> Intelligent NGO Match Ranking (Section 8.1)
            </h4>
            <div className="table-wrap" style={{ marginBottom: '1rem' }}>
              <table>
                <thead>
                  <tr>
                    <th>NGO</th>
                    <th>Score</th>
                    <th>Distance</th>
                    <th>Capacity</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {matches.map((m) => (
                    <tr key={m.ngoId}>
                      <td>{m.ngoName}</td>
                      <td><strong>{m.score}</strong></td>
                      <td>{m.distanceKm != null ? `${m.distanceKm} km` : '—'}</td>
                      <td>{m.capacityMeals} meals</td>
                      <td>{m.eligible ? <span className="pill pill-green">Eligible</span> : <span className="pill pill-red">{m.reason}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h4 style={{ margin: '1rem 0 0.5rem' }}>Append-Only Reservation Ledger</h4>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Event</th>
                    <th>Qty</th>
                    <th>Avail</th>
                    <th>Res</th>
                    <th>Transit</th>
                    <th>Recv</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {trace.ledger.map((e) => (
                    <tr key={e.id}>
                      <td className="mono">{e.id}</td>
                      <td><span className="pill pill-gray">{e.event_type}</span></td>
                      <td>{e.qty}</td>
                      <td>{e.available_after}</td>
                      <td>{e.reserved_after}</td>
                      <td>{e.in_transit_after}</td>
                      <td>{e.received_after}</td>
                      <td>{e.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
