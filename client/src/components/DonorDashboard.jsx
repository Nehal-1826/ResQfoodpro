import React, { useState } from 'react';
import {
  Clock, CheckCircle2, ShoppingBag, PlusCircle, Check, X, Truck, QrCode, WifiOff, ShieldCheck, Ban, MapPin, Pencil
} from 'lucide-react';
import { apiFetch, verifyCustodyTokenOffline } from '../api';

export default function DonorDashboard({
  data, session, setSession, activeTab, setActiveTab, onRefresh, onOpenTrace, onOpenMap
}) {
  const { listings, requests, deliveries, volunteers } = data;
  const [foodName, setFoodName] = useState('');
  const [category, setCategory] = useState('Cooked Meals');
  const [qty, setQty] = useState(40);
  const [unit, setUnit] = useState('meals');
  const [allergens, setAllergens] = useState('');
  const [description, setDescription] = useState('');
  const [consumeHours, setConsumeHours] = useState(4);
  const [pickupWindowHours, setPickupWindowHours] = useState(2);
  const [isFree, setIsFree] = useState(true);
  const [originalPrice, setOriginalPrice] = useState(100);
  const [discountedPrice, setDiscountedPrice] = useState(40);
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const isPublicDonor = session.organisation?.donor_type === 'public';

  const [assignVol, setAssignVol] = useState({});
  const [offlineMode, setOfflineMode] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState(() => {
    try { return JSON.parse(localStorage.getItem('resqfood_offline_handovers') || '[]'); } catch { return []; }
  });
  const [custodyInput, setCustodyInput] = useState('');
  const [verifyTargetTask, setVerifyTargetTask] = useState('');
  const [editingListing, setEditingListing] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // Profile Settings State (Slide 11)
  const [profName, setProfName] = useState(session.organisation?.name || session.user.fullName || '');
  const [profPhone, setProfPhone] = useState(session.organisation?.contact_phone || session.user.phone || '');
  const [profAddress, setProfAddress] = useState(session.organisation?.address || '');
  const [profHours, setProfHours] = useState('10:00 AM - 11:00 PM IST');

  function handlePhotoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPhotoDataUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
  }

  async function handleCreateListing(e) {
    e.preventDefault();
    setFeedback(null);
    try {
      const now = new Date();
      const consumeBy = new Date(now.getTime() + Number(consumeHours) * 3600 * 1000).toISOString();
      const pickupEnd = new Date(now.getTime() + Math.min(Number(pickupWindowHours), Number(consumeHours)) * 3600 * 1000).toISOString();
      const evidence = [
        { evidenceType: 'donor_declaration', label: 'Prepared fresh & packed hygienically', sourceClassification: 'donor-declared' }
      ];
      if (photoDataUrl) {
        evidence.push({
          evidenceType: 'photo',
          label: `${foodName} photo`,
          urlOrData: photoDataUrl,
          sourceClassification: 'donor-declared'
        });
      }

      if (!isFree) {
        const orig = Number(originalPrice);
        const disc = Number(discountedPrice);
        if (orig <= 0 || disc < 0 || disc > orig * 0.5) {
          setFeedback({ type: 'error', text: 'Selling price must be 50% or less of the original price (at least 50% off).' });
          return;
        }
      }

      await apiFetch('/listings', {
        method: 'POST',
        body: JSON.stringify({
          foodName,
          category,
          qty: Number(qty),
          unit,
          isFree,
          originalPrice: isFree ? 0 : Number(originalPrice),
          discountedPrice: isFree ? 0 : Number(discountedPrice),
          allergens: allergens || 'None declared',
          description,
          preparedAt: now.toISOString(),
          consumeBy,
          pickupStart: now.toISOString(),
          pickupEnd,
          evidence
        })
      });
      setFoodName('');
      setDescription('');
      setAllergens('');
      setPhotoDataUrl('');
      setFeedback({ type: 'success', text: 'Surplus food listing & Batch QR published!' });
      setActiveTab('listings');
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleApprove(reqId, requestedQty) {
    setFeedback(null);
    try {
      await apiFetch(`/requests/${reqId}/approve`, {
        method: 'POST',
        body: JSON.stringify({ approvedQty: requestedQty })
      });
      setFeedback({ type: 'success', text: 'Reservation approved and recorded in ledger.' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleReject(reqId) {
    try {
      await apiFetch(`/requests/${reqId}/reject`, { method: 'POST' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleAssignVolunteer(taskId) {
    const volunteerId = assignVol[taskId] || volunteers[0]?.id;
    if (!volunteerId) return;
    setFeedback(null);
    try {
      await apiFetch(`/deliveries/${taskId}/assign`, {
        method: 'POST',
        body: JSON.stringify({ volunteerId })
      });
      setFeedback({ type: 'success', text: 'Volunteer assigned and signed Ed25519 custody QR issued!' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleVerifyPickup(e) {
    e.preventDefault();
    setFeedback(null);
    const taskId = verifyTargetTask || deliveries.find((d) => ['ASSIGNED', 'ACCEPTED'].includes(d.status))?.id;
    if (!taskId) {
      setFeedback({ type: 'error', text: 'Select a delivery task awaiting collection.' });
      return;
    }

    if (offlineMode) {
      const check = await verifyCustodyTokenOffline(custodyInput);
      if (!check.valid) {
        setFeedback({ type: 'error', text: `OFFLINE REJECTED: ${check.reason}` });
        return;
      }
      const item = {
        deliveryTaskId: taskId,
        custodyToken: custodyInput.trim(),
        verifiedOffline: true,
        occurredAt: new Date().toISOString()
      };
      const next = [...offlineQueue, item];
      setOfflineQueue(next);
      localStorage.setItem('resqfood_offline_handovers', JSON.stringify(next));
      setCustodyInput('');
      setFeedback({ type: 'success', text: 'OFFLINE VERIFIED via cached Ed25519 public key! Queued for ledger sync on reconnect.' });
      return;
    }

    try {
      await apiFetch(`/deliveries/${taskId}/collect`, {
        method: 'POST',
        body: JSON.stringify({ custodyToken: custodyInput.trim(), verifiedOffline: false })
      });
      setCustodyInput('');
      setFeedback({ type: 'success', text: 'Custody code verified and collection recorded in ledger!' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function syncOfflineQueue() {
    setFeedback(null);
    const remaining = [];
    let synced = 0;
    for (const item of offlineQueue) {
      try {
        await apiFetch(`/deliveries/${item.deliveryTaskId}/collect`, {
          method: 'POST',
          body: JSON.stringify(item)
        });
        synced++;
      } catch (err) {
        setFeedback({ type: 'error', text: `Sync error: ${err.message}` });
        remaining.push(item);
      }
    }
    setOfflineQueue(remaining);
    localStorage.setItem('resqfood_offline_handovers', JSON.stringify(remaining));
    if (synced > 0) {
      setFeedback({ type: 'success', text: `Reconciled ${synced} offline handover(s) into the Reservation Ledger.` });
      onRefresh();
    }
  }

  async function handleCloseBatch(batchId) {
    try {
      await apiFetch(`/batches/${batchId}/close`, { method: 'POST', body: JSON.stringify({ reason: 'Closed by donor' }) });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleSaveEdit(e) {
    e.preventDefault();
    if (!editingListing) return;
    setFeedback(null);
    try {
      await apiFetch(`/listings/${editingListing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          foodName: editingListing.food_name,
          category: editingListing.category,
          qty: Number(editingListing.listed_qty),
          isFree: Boolean(editingListing.is_free),
          originalPrice: Number(editingListing.original_price) || 0,
          discountedPrice: Number(editingListing.discounted_price) || 0,
          description: editingListing.description,
          allergens: editingListing.allergens
        })
      });
      setEditingListing(null);
      setFeedback({ type: 'success', text: 'Donation listing updated!' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    setFeedback(null);
    try {
      const updated = await apiFetch('/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName: profName, orgName: profName, phone: profPhone, address: profAddress })
      });
      setSession((prev) => ({ ...prev, user: updated.user, organisation: updated.organisation }));
      setFeedback({ type: 'success', text: 'Profile settings saved!' });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  const activeListings = listings.filter((l) => ['ACTIVE', 'PARTIALLY_ALLOCATED'].includes(l.batch_status));
  const pendingRequests = requests.filter((r) => r.status === 'PENDING');
  const completedCount = listings.filter((l) => l.batch_status === 'COMPLETED').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {feedback && (
        <div className={`alert ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`}>
          {feedback.text}
        </div>
      )}

      {/* Slide 10: Overview */}
      {activeTab === 'overview' && (
        <>
          <div className="grid-3">
            <div className="card" style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
              <div style={{ width: 42, height: 42, borderRadius: 10, background: '#dcfce7', color: '#15803d', display: 'grid', placeItems: 'center' }}>
                <Clock size={20} />
              </div>
              <div>
                <div className="kpi-label">Active Listings</div>
                <div className="kpi-value">{activeListings.length}</div>
              </div>
            </div>
            <div className="card" style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
              <div style={{ width: 42, height: 42, borderRadius: 10, background: '#ffedd5', color: '#ea580c', display: 'grid', placeItems: 'center' }}>
                <CheckCircle2 size={20} />
              </div>
              <div>
                <div className="kpi-label">Pending Requests</div>
                <div className="kpi-value">{pendingRequests.length}</div>
              </div>
            </div>
            <div className="card" style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
              <div style={{ width: 42, height: 42, borderRadius: 10, background: '#ede9fe', color: '#7c3aed', display: 'grid', placeItems: 'center' }}>
                <ShoppingBag size={20} />
              </div>
              <div>
                <div className="kpi-label">Completed Donations</div>
                <div className="kpi-value">{completedCount}</div>
              </div>
            </div>
          </div>

          <div className="grid-2" style={{ gridTemplateColumns: '1.45fr 1fr' }}>
            <div className="card">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Recent Food Listings</h3>
                  <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Your latest posted surplus food</div>
                </div>
                <button className="btn btn-outline-green btn-sm" onClick={() => setActiveTab('listings')}>View All</button>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Food Item</th><th>Quantity</th><th>Dates (IST)</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {listings.slice(0, 5).map((l) => (
                      <tr key={l.batch_id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                            <div style={{ width: 32, height: 32, borderRadius: 8, background: '#f3f4f6', display: 'grid', placeItems: 'center', fontWeight: 700, color: '#4b5563' }}>
                              {l.food_name[0]?.toUpperCase()}
                            </div>
                            <div>
                              <strong>{l.food_name}</strong>
                              <div className="mono" style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{l.batch_code}</div>
                            </div>
                          </div>
                        </td>
                        <td>{l.available_qty} / {l.listed_qty} {l.unit}</td>
                        <td style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                          Exp: {new Date(l.consume_by).toLocaleString()}<br />
                          Pick: {new Date(l.pickup_end).toLocaleString()}
                        </td>
                        <td><span className="pill pill-green">{l.batch_status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Pending Requests</h3>
                  <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Needs your approval</div>
                </div>
              </div>
              {pendingRequests.length === 0 ? (
                <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--muted)', fontSize: '0.88rem' }}>
                  You are all caught up!
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  {pendingRequests.map((r) => (
                    <div key={r.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '0.7rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <strong>{r.ngo_name}</strong>
                        <span className="pill pill-blue">Score {r.match_score}</span>
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)', margin: '0.2rem 0' }}>
                        {r.requested_qty} {r.unit} of {r.food_name}
                      </div>
                      <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.4rem' }}>
                        <button className="btn btn-primary btn-sm" onClick={() => handleApprove(r.id, r.requested_qty)}>Approve</button>
                        <button className="btn btn-secondary btn-sm" onClick={() => handleReject(r.id)}>Reject</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Slide 10: Post Surplus Food Page */}
      {activeTab === 'post' && (
        <div style={{ maxWidth: 720, margin: '0 auto', width: '100%' }}>
          <form className="card" onSubmit={handleCreateListing}>
            <h3 className="card-title" style={{ marginBottom: '0.2rem' }}>
              {isPublicDonor ? 'Share Homemade / Event Surplus Food' : 'Post Restaurant Surplus Food'}
            </h3>
            <p style={{ margin: '0 0 1rem', fontSize: '0.82rem', color: 'var(--muted)' }}>
              Add simple details about the food available. Note: All pickups &amp; deliveries must finish before 8:00 PM.
            </p>

            <div className="field">
              <label>Food Title *</label>
              <input className="input" value={foodName} onChange={(e) => setFoodName(e.target.value)} placeholder="E.g., 2 Trays of Vegetable Biryani" required />
            </div>

            <div className="grid-3">
              <div className="field">
                <label>Approx. Quantity *</label>
                <input className="input" type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} required />
              </div>
              <div className="field">
                <label>Unit</label>
                <select className="select" value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="meals">meals / servings</option>
                  <option value="kg">kg</option>
                  <option value="packs">packs</option>
                </select>
              </div>
              <div className="field">
                <label>Category</label>
                <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option>Cooked Meals</option>
                  <option>Bakery</option>
                  <option>Produce</option>
                  <option>Packaged</option>
                  <option>Dairy</option>
                </select>
              </div>
            </div>

            {/* Pricing: Free or <= 50% of original price */}
            <div className="card" style={{ background: 'var(--surface-alt)', padding: '0.85rem', marginBottom: '0.85rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: isFree ? 0 : '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <strong style={{ fontSize: '0.86rem' }}>Pricing Option</strong>
                  <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Donate free or sell at 50% or less of original price</div>
                </div>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  <button type="button" className={`btn btn-sm ${isFree ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setIsFree(true)}>
                    Free Donation
                  </button>
                  <button type="button" className={`btn btn-sm ${!isFree ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setIsFree(false)}>
                    Discounted (≤ 50% Price)
                  </button>
                </div>
              </div>
              {!isFree && (
                <div className="grid-2">
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Original Price (₹) *</label>
                    <input className="input" type="number" min="1" value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} required />
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>
                      Selling Price (₹) * {originalPrice > 0 && `(Max ₹${(originalPrice * 0.5).toFixed(0)})`}
                    </label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      max={originalPrice > 0 ? originalPrice * 0.5 : undefined}
                      value={discountedPrice}
                      onChange={(e) => setDiscountedPrice(e.target.value)}
                      required
                    />
                    {originalPrice > 0 && discountedPrice <= originalPrice * 0.5 && (
                      <span style={{ fontSize: '0.73rem', color: '#15803d', fontWeight: 600 }}>
                        {Math.round((1 - discountedPrice / originalPrice) * 100)}% OFF (Valid ≤ 50%)
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Expiry Window (hours from now) *</label>
                <input className="input" type="number" min="1" max="72" value={consumeHours} onChange={(e) => setConsumeHours(e.target.value)} />
                <span style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>When the food will actually spoil.</span>
              </div>
              <div className="field">
                <label>Pickup Window (hours from now) *</label>
                <input className="input" type="number" min="1" max="12" value={pickupWindowHours} onChange={(e) => setPickupWindowHours(e.target.value)} />
                <span style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>No deliveries allowed after 8:00 PM.</span>
              </div>
            </div>

            <div className="field">
              <label>Description &amp; Allergen Info</label>
              <textarea
                className="textarea"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Include any details about ingredients, allergens, or packaging..."
              />
            </div>

            <div className="field">
              <label>Declared Allergens</label>
              <input className="input" value={allergens} onChange={(e) => setAllergens(e.target.value)} placeholder="e.g. Peanuts, Dairy, Gluten (or None)" />
            </div>

            <div className="field">
              <label>Food Image (Optional)</label>
              <input className="input" type="file" accept="image/*" onChange={handlePhotoUpload} />
            </div>

            {photoDataUrl && (
              <div style={{ marginBottom: '0.85rem' }}>
                <img src={photoDataUrl} alt="Preview" style={{ maxHeight: 110, borderRadius: 8, border: '1px solid var(--border)' }} />
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => { setFoodName(''); setDescription(''); setAllergens(''); setPhotoDataUrl(''); }}
              >
                Clear
              </button>
              <button type="submit" className="btn btn-primary">Post Food Listing</button>
            </div>
          </form>
        </div>
      )}

      {/* Slide 11: My Listings Page */}
      {activeTab === 'listings' && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">All Food Listings</h3>
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Manage all your surplus food donations</div>
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => setActiveTab('post')}>
              <PlusCircle size={14} /> + Add Listing
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Food Item</th>
                  <th>Quantity</th>
                  <th>Dates (IST)</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {listings.map((l) => (
                  <tr key={l.batch_id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        {l.photo_url ? (
                          <img src={l.photo_url} alt={l.food_name} style={{ width: 42, height: 42, borderRadius: 8, objectFit: 'cover' }} />
                        ) : (
                          <div style={{ width: 42, height: 42, borderRadius: 8, background: '#f3f4f6', display: 'grid', placeItems: 'center', fontWeight: 700 }}>
                            {l.food_name[0]?.toUpperCase()}
                          </div>
                        )}
                        <div>
                          <strong>{l.food_name}</strong>
                          <div className="mono" style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{l.batch_code}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div>Serves {l.available_qty} / {l.listed_qty} {l.unit}</div>
                      <span className={`pill ${l.is_free ? 'pill-green' : 'pill-amber'}`}>
                        {l.is_free ? 'FREE' : `₹${l.discounted_price} (Orig ₹${l.original_price})`}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                      Exp: {new Date(l.consume_by).toLocaleString()}<br />
                      Pick: {new Date(l.pickup_end).toLocaleString()}
                    </td>
                    <td><span className="pill pill-green">{l.batch_status}</span></td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem' }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => onOpenTrace(l.batch_id)}>
                          <QrCode size={13} /> Trace &amp; QR
                        </button>
                        {['ACTIVE', 'PARTIALLY_ALLOCATED'].includes(l.batch_status) && (
                          <>
                            <button className="btn btn-secondary btn-sm" onClick={() => setEditingListing({ ...l })}>
                              <Pencil size={13} /> Edit
                            </button>
                            <button className="btn btn-secondary btn-sm" style={{ color: 'var(--danger)' }} onClick={() => handleCloseBatch(l.batch_id)}>
                              <Ban size={13} /> Close
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Incoming Requests */}
      {activeTab === 'requests' && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Incoming NGO Requests ({requests.length})</h3>
          </div>
          {requests.length === 0 ? (
            <p style={{ color: 'var(--muted)' }}>No NGO requests yet.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {requests.map((r) => (
                <div key={r.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '0.85rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{r.ngo_name}</strong>
                    <div style={{ display: 'flex', gap: '0.4rem' }}>
                      <span className="pill pill-blue">Match Score: {r.match_score}</span>
                      <span className="pill pill-green">{r.status}</span>
                    </div>
                  </div>
                  <div style={{ fontSize: '0.83rem', color: 'var(--muted)', margin: '0.25rem 0' }}>
                    Requests <strong>{r.requested_qty} {r.unit}</strong> of {r.food_name} ({r.available_qty} available)
                  </div>
                  {r.status === 'PENDING' && (
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                      <button className="btn btn-primary btn-sm" onClick={() => handleApprove(r.id, r.requested_qty)}>
                        <Check size={14} /> Approve &amp; Reserve
                      </button>
                      <button className="btn btn-secondary btn-sm" onClick={() => handleReject(r.id)}>
                        <X size={14} /> Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Deliveries & Google Maps */}
      {activeTab === 'deliveries' && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title"><Truck size={18} /> Allocations, Volunteer Assignment &amp; Google Maps</h3>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Batch</th><th>NGO</th><th>Qty</th><th>Task Status</th><th>Volunteer</th><th>Action</th></tr>
              </thead>
              <tbody>
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{d.batch_code}</td>
                    <td>{d.ngo_name}</td>
                    <td>{d.allocated_qty} {d.unit}</td>
                    <td><span className="pill pill-blue">{d.status}</span></td>
                    <td>{d.volunteer_name || 'Unassigned'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        {['UNASSIGNED', 'ASSIGNED'].includes(d.status) && (
                          <>
                            <select
                              className="select"
                              style={{ width: 170, padding: '0.3rem' }}
                              value={assignVol[d.id] || volunteers[0]?.id || ''}
                              onChange={(e) => setAssignVol({ ...assignVol, [d.id]: e.target.value })}
                            >
                              {volunteers.map((v) => (
                                <option key={v.id} value={v.id}>{v.full_name} ({v.availability})</option>
                              ))}
                            </select>
                            <button className="btn btn-primary btn-sm" onClick={() => handleAssignVolunteer(d.id)}>
                              {d.volunteer_id ? 'Reassign' : 'Assign'}
                            </button>
                          </>
                        )}
                        {['ASSIGNED', 'ACCEPTED', 'COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'DELAYED'].includes(d.status) && (
                          <button className="btn btn-secondary btn-sm" onClick={() => onOpenMap(d)}>
                            <MapPin size={13} /> Google Maps
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Offline/Online Custody Verifier */}
      {activeTab === 'custody' && (
        <div style={{ maxWidth: 680, margin: '0 auto', width: '100%' }}>
          <div className="card">
            <div className="card-header">
              <h3 className="card-title"><ShieldCheck size={18} /> Donor Custody Code Verifier</h3>
              <button
                type="button"
                className={`btn btn-sm ${offlineMode ? 'btn-amber' : 'btn-secondary'}`}
                onClick={() => setOfflineMode((o) => !o)}
              >
                <WifiOff size={14} /> {offlineMode ? 'Offline Mode: ON' : 'Simulate Offline'}
              </button>
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: 0 }}>
              Verify the volunteer&apos;s signed Ed25519 pickup code. In Offline Mode, verification runs locally in your browser using the cached public key (FR-Q4) and syncs when reconnected.
            </p>
            <form onSubmit={handleVerifyPickup}>
              <div className="field">
                <label>Delivery Task</label>
                <select className="select" value={verifyTargetTask} onChange={(e) => setVerifyTargetTask(e.target.value)}>
                  <option value="">-- Select task awaiting collection --</option>
                  {deliveries.filter((d) => ['ASSIGNED', 'ACCEPTED'].includes(d.status)).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.batch_code} → {d.ngo_name} ({d.allocated_qty} {d.unit}) [v{d.lease_version || 1}]
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Paste Volunteer Custody Token</label>
                <textarea
                  className="textarea mono"
                  rows={3}
                  value={custodyInput}
                  onChange={(e) => setCustodyInput(e.target.value)}
                  placeholder="Paste signed custody token from Volunteer tab..."
                  required
                />
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button className="btn btn-primary btn-sm" type="submit">
                  {offlineMode ? 'Verify Offline & Queue' : 'Verify & Confirm Collection'}
                </button>
                {offlineQueue.length > 0 && !offlineMode && (
                  <button className="btn btn-amber btn-sm" type="button" onClick={syncOfflineQueue}>
                    Sync {offlineQueue.length} Offline Handover(s)
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Slide 11: Profile Settings Page */}
      {activeTab === 'profile' && (
        <div style={{ maxWidth: 680, margin: '0 auto', width: '100%' }}>
          <form className="card" onSubmit={handleSaveProfile}>
            <h3 className="card-title" style={{ marginBottom: '0.2rem' }}>Profile Settings</h3>
            <p style={{ margin: '0 0 1rem', fontSize: '0.82rem', color: 'var(--muted)' }}>Update your donor details</p>

            <div className="field">
              <label>Donor Name *</label>
              <input className="input" value={profName} onChange={(e) => setProfName(e.target.value)} required />
            </div>
            <div className="field">
              <label>Email Address</label>
              <input className="input" value={session.user.email} disabled style={{ background: '#f3f4f6' }} />
              <span style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>Email address cannot be changed.</span>
            </div>
            <div className="field">
              <label>Phone Number *</label>
              <input className="input" value={profPhone} onChange={(e) => setProfPhone(e.target.value)} />
            </div>
            <div className="field">
              <label>Full Address *</label>
              <textarea className="textarea" rows={2} value={profAddress} onChange={(e) => setProfAddress(e.target.value)} />
            </div>
            <div className="field">
              <label>Working Hours (IST)</label>
              <input className="input" value={profHours} onChange={(e) => setProfHours(e.target.value)} />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary">Save Changes</button>
            </div>
          </form>
        </div>
      )}

      {editingListing && (
        <div className="modal-backdrop" onClick={() => setEditingListing(null)}>
          <form className="modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()} onSubmit={handleSaveEdit}>
            <div className="card-header">
              <h3 className="card-title"><Pencil size={16} /> Edit Donation Listing</h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingListing(null)}><X size={14} /></button>
            </div>
            <div className="field">
              <label>Food Name *</label>
              <input className="input" value={editingListing.food_name} onChange={(e) => setEditingListing({ ...editingListing, food_name: e.target.value })} required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Category</label>
                <select className="select" value={editingListing.category} onChange={(e) => setEditingListing({ ...editingListing, category: e.target.value })}>
                  <option>Cooked Meals</option>
                  <option>Bakery</option>
                  <option>Produce</option>
                  <option>Packaged</option>
                  <option>Dairy</option>
                </select>
              </div>
              <div className="field">
                <label>Total Quantity ({editingListing.unit}) *</label>
                <input className="input" type="number" min="1" value={editingListing.listed_qty} onChange={(e) => setEditingListing({ ...editingListing, listed_qty: e.target.value })} required />
              </div>
            </div>
            <div className="field">
              <label>Allergens</label>
              <input className="input" value={editingListing.allergens || ''} onChange={(e) => setEditingListing({ ...editingListing, allergens: e.target.value })} />
            </div>
            <div className="field">
              <label>Description</label>
              <textarea className="textarea" rows={2} value={editingListing.description || ''} onChange={(e) => setEditingListing({ ...editingListing, description: e.target.value })} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEditingListing(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save Changes</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
