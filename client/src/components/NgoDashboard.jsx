import React, { useState } from 'react';
import { Search, QrCode, CheckCircle2, XCircle, MapPin } from 'lucide-react';
import { apiFetch } from '../api';

export default function NgoDashboard({ data, onRefresh, onOpenTrace, onOpenMap }) {
  const { listings, requests, reservations, deliveries } = data;
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [reqQty, setReqQty] = useState({});
  const [reqNotes, setReqNotes] = useState({});
  const [receivedInput, setReceivedInput] = useState({});
  const [shortfallReason, setShortfallReason] = useState({});
  const [liveLoc, setLiveLoc] = useState({});
  const [feedback, setFeedback] = useState(null);

  const filteredListings = listings.filter((l) => {
    if (l.available_qty <= 0) return false;
    if (categoryFilter !== 'All' && l.category !== categoryFilter) return false;
    if (search && !l.food_name.toLowerCase().includes(search.toLowerCase()) && !l.donor_name.toLowerCase().includes(search.toLowerCase())) {
      return false;
    }
    return true;
  });

  async function handleRequest(l) {
    setFeedback(null);
    const qty = Number(reqQty[l.batch_id] || Math.min(25, l.available_qty));
    try {
      await apiFetch('/requests', {
        method: 'POST',
        body: JSON.stringify({
          batchId: l.batch_id,
          requestedQty: qty,
          requestKey: `req-${l.batch_id}-${Date.now()}`,
          notes: reqNotes[l.batch_id] || ''
        })
      });
      setFeedback({ type: 'success', text: `Requested ${qty} ${l.unit} of ${l.food_name}.` });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleWithdraw(reqId) {
    try {
      await apiFetch(`/requests/${reqId}/withdraw`, { method: 'POST' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleCancelReservation(resId) {
    setFeedback(null);
    try {
      await apiFetch(`/reservations/${resId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by NGO before collection' })
      });
      setFeedback({ type: 'success', text: 'Reservation cancelled and quantity released.' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleConfirmHandover(d) {
    setFeedback(null);
    const rec = receivedInput[d.id] != null ? Number(receivedInput[d.id]) : d.allocated_qty;
    try {
      await apiFetch(`/deliveries/${d.id}/handover`, {
        method: 'POST',
        body: JSON.stringify({
          receivedQty: rec,
          shortfallReason: shortfallReason[d.id] || ''
        })
      });
      setFeedback({ type: 'success', text: 'Handover confirmed and recorded in Reservation Ledger!' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function fetchLiveLocation(taskId) {
    try {
      const res = await apiFetch(`/deliveries/${taskId}/location`);
      setLiveLoc((prev) => ({ ...prev, [taskId]: res.locations?.[0] || null }));
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {feedback && (
        <div className={`alert ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`}>
          {feedback.text}
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h3 className="card-title"><Search size={18} /> Available Surplus Food Listings</h3>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ width: 210 }}
              placeholder="Search food or donor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select className="select" style={{ width: 160 }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              <option value="All">All Categories</option>
              <option>Cooked Meals</option>
              <option>Bakery</option>
              <option>Produce</option>
              <option>Packaged</option>
              <option>Dairy</option>
            </select>
          </div>
        </div>

        {filteredListings.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>No available surplus listings match your filters.</p>
        ) : (
          <div className="grid-2">
            {filteredListings.map((l) => (
              <div key={l.batch_id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '0.9rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                  <div>
                    <span className="mono" style={{ fontSize: '0.76rem', color: 'var(--primary)', fontWeight: 700 }}>{l.batch_code}</span>
                    <h4 style={{ margin: '0.15rem 0' }}>{l.food_name}</h4>
                    <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                      {l.donor_name} · {l.address}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.25rem' }}>
                    <span className="pill pill-green">{l.available_qty} {l.unit} left</span>
                    <span className={`pill ${l.is_free ? 'pill-blue' : 'pill-amber'}`}>
                      {l.is_free ? 'FREE' : `₹${l.discounted_price} (Orig ₹${l.original_price})`}
                    </span>
                  </div>
                </div>
                {l.photo_url && (
                  <img src={l.photo_url} alt={l.food_name} style={{ width: '100%', maxHeight: 140, objectFit: 'cover', borderRadius: 8, marginTop: '0.5rem' }} />
                )}
                <div style={{ fontSize: '0.79rem', color: 'var(--muted)', margin: '0.45rem 0' }}>
                  Allergens: <strong>{l.allergens}</strong> · Consume by: {new Date(l.consume_by).toLocaleString()}
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem', alignItems: 'center' }}>
                  <input
                    className="input"
                    type="number"
                    min="1"
                    max={l.available_qty}
                    style={{ width: 90 }}
                    value={reqQty[l.batch_id] ?? Math.min(25, l.available_qty)}
                    onChange={(e) => setReqQty({ ...reqQty, [l.batch_id]: e.target.value })}
                  />
                  <input
                    className="input"
                    placeholder="Notes (optional)"
                    value={reqNotes[l.batch_id] || ''}
                    onChange={(e) => setReqNotes({ ...reqNotes, [l.batch_id]: e.target.value })}
                  />
                  <button className="btn btn-primary btn-sm" onClick={() => handleRequest(l)}>Request</button>
                  <button className="btn btn-secondary btn-sm" onClick={() => onOpenTrace(l.batch_id)}><QrCode size={14} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h3 className="card-title">My Requests ({requests.length})</h3></div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Batch</th><th>Food</th><th>Qty</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.batch_code}</td>
                    <td>{r.food_name}</td>
                    <td>{r.requested_qty} {r.unit}</td>
                    <td><span className="pill pill-blue">{r.status}</span></td>
                    <td>
                      {r.status === 'PENDING' && (
                        <button className="btn btn-secondary btn-sm" onClick={() => handleWithdraw(r.id)}>Withdraw</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h3 className="card-title">My Reservations ({reservations.length})</h3></div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Batch</th><th>Qty</th><th>Status</th><th>Lease Expires</th><th>Action</th></tr>
              </thead>
              <tbody>
                {reservations.map((res) => (
                  <tr key={res.id}>
                    <td className="mono">{res.batch_code}</td>
                    <td>{res.approved_qty} {res.unit}</td>
                    <td><span className="pill pill-green">{res.status}</span></td>
                    <td style={{ fontSize: '0.78rem' }}>{new Date(res.lease_expires_at).toLocaleTimeString()}</td>
                    <td>
                      {['RESERVED', 'CONFIRMED'].includes(res.status) && (
                        <button className="btn btn-secondary btn-sm" onClick={() => handleCancelReservation(res.id)}>
                          <XCircle size={13} /> Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h3 className="card-title">Incoming Deliveries &amp; Handover Confirmation</h3></div>
        {deliveries.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>No active deliveries yet.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            {deliveries.map((d) => (
              <div key={d.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '0.9rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div>
                    <span className="mono" style={{ fontWeight: 700, color: 'var(--primary)' }}>{d.batch_code}</span>
                    <strong style={{ marginLeft: '0.5rem' }}>{d.food_name}</strong> ({d.allocated_qty} {d.unit})
                    <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                      From: {d.donor_name} · Volunteer: {d.volunteer_name || 'Pending assignment'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                    <span className="pill pill-blue">{d.status}</span>
                    {['ASSIGNED', 'ACCEPTED', 'COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'DELAYED'].includes(d.status) && (
                      <button className="btn btn-secondary btn-sm" onClick={() => onOpenMap(d)}>
                        <MapPin size={14} /> Track on Google Maps
                      </button>
                    )}
                  </div>
                </div>

                {liveLoc[d.id] && (
                  <div className="alert alert-warn" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
                    <MapPin size={15} /> Live Volunteer GPS: {liveLoc[d.id].lat.toFixed(4)}, {liveLoc[d.id].lng.toFixed(4)} (at {new Date(liveLoc[d.id].recorded_at).toLocaleTimeString()})
                  </div>
                )}

                {['COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'DELAYED'].includes(d.status) && (
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 600 }}>Received Qty:</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      max={d.allocated_qty}
                      style={{ width: 90 }}
                      value={receivedInput[d.id] ?? d.allocated_qty}
                      onChange={(e) => setReceivedInput({ ...receivedInput, [d.id]: e.target.value })}
                    />
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 200 }}
                      placeholder="Shortfall reason (required if received < allocated)"
                      value={shortfallReason[d.id] || ''}
                      onChange={(e) => setShortfallReason({ ...shortfallReason, [d.id]: e.target.value })}
                    />
                    <button className="btn btn-primary btn-sm" onClick={() => handleConfirmHandover(d)}>
                      <CheckCircle2 size={14} /> Confirm Receipt
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
