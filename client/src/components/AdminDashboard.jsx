import React, { useState } from 'react';
import { BarChart3, ShieldCheck, Users, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../api';

export default function AdminDashboard({ data, onRefresh, onOpenTrace }) {
  const { analytics, adminOverview, listings } = data;
  const [verifyResults, setVerifyResults] = useState({});
  const [feedback, setFeedback] = useState(null);

  async function verifyBatch(batchId) {
    try {
      const res = await apiFetch(`/batches/${batchId}/verify-ledger`);
      setVerifyResults((prev) => ({ ...prev, [batchId]: res }));
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function toggleUserStatus(u) {
    const next = u.status === 'active' ? 'suspended' : 'active';
    await apiFetch(`/admin/users/${u.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: next })
    });
    onRefresh();
  }

  const t = analytics?.totals || {};

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {feedback && <div className="alert alert-error">{feedback.text}</div>}

      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">Total Meals Listed</div>
          <div className="kpi-value">{t.total_listed || 0}</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>{t.total_batches || 0} batches</div>
        </div>
        <div className="card">
          <div className="kpi-label">Redistributed (Received)</div>
          <div className="kpi-value" style={{ color: 'var(--primary)' }}>{t.total_received || 0}</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>{t.total_in_transit || 0} in transit · {t.total_reserved || 0} reserved</div>
        </div>
        <div className="card">
          <div className="kpi-label">Ecosystem Participants</div>
          <div className="kpi-value">{(analytics?.participatingDonors || 0) + (analytics?.participatingNgos || 0)}</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
            {analytics?.participatingDonors || 0} Donors · {analytics?.participatingNgos || 0} NGOs · {analytics?.registeredVolunteers || 0} Volunteers
          </div>
        </div>
        <div className="card">
          <div className="kpi-label">Released &amp; Reallocated</div>
          <div className="kpi-value" style={{ color: 'var(--amber)' }}>{analytics?.releasedQty || 0}</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>{analytics?.expiredOrCancelledReservations || 0} cancelled/expired</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title"><ShieldCheck size={18} /> Batch Ledger Integrity Verification (TC-14)</h3>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Batch Code</th>
                <th>Food</th>
                <th>Listed</th>
                <th>Avail</th>
                <th>Res</th>
                <th>Transit</th>
                <th>Recv</th>
                <th>Closed/Lost</th>
                <th>Ledger Check</th>
              </tr>
            </thead>
            <tbody>
              {listings.map((l) => {
                const v = verifyResults[l.batch_id];
                return (
                  <tr key={l.batch_id}>
                    <td className="mono">
                      <button className="btn btn-secondary btn-sm" onClick={() => onOpenTrace(l.batch_id)}>{l.batch_code}</button>
                    </td>
                    <td>{l.food_name}</td>
                    <td>{l.listed_qty}</td>
                    <td>{l.available_qty}</td>
                    <td>{l.reserved_qty}</td>
                    <td>{l.in_transit_qty}</td>
                    <td>{l.received_qty}</td>
                    <td>{l.closed_qty + l.lost_rejected_qty}</td>
                    <td>
                      {v ? (
                        v.consistent ? (
                          <span className="pill pill-green"><CheckCircle2 size={13} /> Verified ({v.ledgerCount})</span>
                        ) : (
                          <span className="pill pill-red"><AlertTriangle size={13} /> Mismatch</span>
                        )
                      ) : (
                        <button className="btn btn-primary btn-sm" onClick={() => verifyBatch(l.batch_id)}>Rebuild &amp; Verify</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title"><BarChart3 size={18} /> Recent Append-Only Ledger Events</h3>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>#</th><th>Batch</th><th>Event</th><th>Qty</th><th>Reason</th></tr>
              </thead>
              <tbody>
                {(adminOverview?.ledger || []).slice(0, 15).map((e) => (
                  <tr key={e.id}>
                    <td className="mono">{e.id}</td>
                    <td className="mono">{e.batch_code}</td>
                    <td><span className="pill pill-gray">{e.event_type}</span></td>
                    <td>{e.qty}</td>
                    <td style={{ fontSize: '0.78rem' }}>{e.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title"><Users size={18} /> Registered Accounts</h3>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Name</th><th>Role</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody>
                {(adminOverview?.users || []).map((u) => (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.full_name}</strong>
                      <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>{u.email}</div>
                    </td>
                    <td><span className="pill pill-blue">{u.role}</span></td>
                    <td><span className={`pill ${u.status === 'active' ? 'pill-green' : 'pill-red'}`}>{u.status}</span></td>
                    <td>
                      {u.role !== 'admin' && (
                        <button className="btn btn-secondary btn-sm" onClick={() => toggleUserStatus(u)}>
                          {u.status === 'active' ? 'Suspend' : 'Activate'}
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
    </div>
  );
}
