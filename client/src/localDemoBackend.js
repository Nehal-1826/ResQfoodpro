/**
 * Static-host (Netlify) browser fallback engine when no backend server is reachable.
 * Persists demo state in localStorage so login, register, listings, requests,
 * reservations, deliveries, Google Maps tracking, and QR food cards work out-of-the-box.
 */

const STORE_KEY = 'resqfood_netlify_demo_db_v1';

function initStore() {
  const existing = localStorage.getItem(STORE_KEY);
  if (existing) return JSON.parse(existing);

  const now = new Date();
  const ts = now.toISOString();
  const in3h = new Date(now.getTime() + 3 * 3600 * 1000).toISOString();
  const in5h = new Date(now.getTime() + 5 * 3600 * 1000).toISOString();

  const db = {
    users: [
      { id: 'u-admin', email: 'admin@resqfood.org', password: 'password123', fullName: 'Sakti Krithic (Admin)', role: 'admin', phone: '+91-98420-10001', status: 'active' },
      { id: 'u-donor-1', email: 'donor@resqfood.org', password: 'password123', fullName: 'Anand Bhavan Kitchen', role: 'donor', phone: '+91-98420-20001', status: 'active' },
      { id: 'u-ngo-1', email: 'ngo@resqfood.org', password: 'password123', fullName: 'Hope Meals Trust', role: 'ngo', phone: '+91-98420-30001', status: 'active' },
      { id: 'u-ngo-2', email: 'care@resqfood.org', password: 'password123', fullName: 'Salem Care Shelter', role: 'ngo', phone: '+91-98420-30002', status: 'active' },
      { id: 'u-vol-1', email: 'volunteer@resqfood.org', password: 'password123', fullName: 'Kiran Raj (Volunteer)', role: 'volunteer', phone: '+91-98420-40001', status: 'active' }
    ],
    organisations: [
      { id: 'org-donor-1', user_id: 'u-donor-1', org_type: 'donor', donor_type: 'restaurant', name: 'Hotel Anand Bhavan (Junction)', address: '14 Omalur Main Rd, Salem 636005', city: 'Salem', lat: 11.6692, lng: 78.1342, capacity_meals: 300, contact_phone: '+91-98420-20001' },
      { id: 'org-ngo-1', user_id: 'u-ngo-1', org_type: 'ngo', name: 'Hope Meals Trust', address: '22 Sona Nagar, Salem 636005', city: 'Salem', lat: 11.6761, lng: 78.1274, capacity_meals: 120, contact_phone: '+91-98420-30001' },
      { id: 'org-ngo-2', user_id: 'u-ngo-2', org_type: 'ngo', name: 'Salem Care Shelter', address: '8 Cherry Road, Salem 636007', city: 'Salem', lat: 11.6645, lng: 78.1612, capacity_meals: 80, contact_phone: '+91-98420-30002' }
    ],
    volunteers: [
      { id: 'vol-1', user_id: 'u-vol-1', full_name: 'Kiran Raj (Volunteer)', phone: '+91-98420-40001', vehicle_type: 'Insulated Cargo Scooter', availability: 'available', lat: 11.668, lng: 78.138 }
    ],
    listings: [
      {
        id: 'l-1', batch_id: 'b-1', batch_code: 'RQ-DEMO-101', donor_org_id: 'org-donor-1', donor_name: 'Hotel Anand Bhavan (Junction)',
        donor_type: 'restaurant', food_name: 'South Indian Veg Meals & Sambar Rice', category: 'Cooked Meals', unit: 'meals',
        is_free: 1, original_price: 0, discounted_price: 0, listed_qty: 100, available_qty: 60, reserved_qty: 40,
        in_transit_qty: 0, received_qty: 0, lost_rejected_qty: 0, closed_qty: 0, batch_status: 'PARTIALLY_ALLOCATED',
        allergens: 'Mustard, Peanuts', description: 'Fresh afternoon buffet surplus in thermal trays.',
        storage_notes: 'Keep above 60°C', transport_notes: 'Thermal box', prepared_at: ts, consume_by: in3h,
        pickup_start: ts, pickup_end: in3h, city: 'Salem', lat: 11.6692, lng: 78.1342, address: '14 Omalur Main Rd, Salem'
      },
      {
        id: 'l-2', batch_id: 'b-2', batch_code: 'RQ-DEMO-102', donor_org_id: 'org-donor-1', donor_name: 'Hotel Anand Bhavan (Junction)',
        donor_type: 'restaurant', food_name: 'Artisan Bread & Croissants', category: 'Bakery', unit: 'packs',
        is_free: 0, original_price: 100, discounted_price: 40, listed_qty: 50, available_qty: 50, reserved_qty: 0,
        in_transit_qty: 0, received_qty: 0, lost_rejected_qty: 0, closed_qty: 0, batch_status: 'ACTIVE',
        allergens: 'Gluten, Dairy', description: 'Sealed breakfast bakery packs at 60% off.',
        storage_notes: 'Ambient dry', transport_notes: 'Covered crate', prepared_at: ts, consume_by: in5h,
        pickup_start: ts, pickup_end: in5h, city: 'Salem', lat: 11.6692, lng: 78.1342, address: '14 Omalur Main Rd, Salem'
      }
    ],
    requests: [
      { id: 'req-1', batch_id: 'b-1', batch_code: 'RQ-DEMO-101', food_name: 'South Indian Veg Meals & Sambar Rice', unit: 'meals', ngo_org_id: 'org-ngo-1', ngo_name: 'Hope Meals Trust', donor_org_id: 'org-donor-1', donor_name: 'Hotel Anand Bhavan (Junction)', requested_qty: 40, available_qty: 60, match_score: 92.4, status: 'APPROVED', created_at: ts }
    ],
    reservations: [
      { id: 'res-1', request_id: 'req-1', batch_id: 'b-1', batch_code: 'RQ-DEMO-101', food_name: 'South Indian Veg Meals & Sambar Rice', unit: 'meals', ngo_org_id: 'org-ngo-1', ngo_name: 'Hope Meals Trust', donor_org_id: 'org-donor-1', approved_qty: 40, status: 'CONFIRMED', lease_expires_at: in3h, created_at: ts }
    ],
    deliveries: [
      {
        id: 'del-1', allocation_id: 'alloc-1', reservation_id: 'res-1', batch_id: 'b-1', batch_code: 'RQ-DEMO-101',
        food_name: 'South Indian Veg Meals & Sambar Rice', unit: 'meals', allocated_qty: 40, donor_org_id: 'org-donor-1',
        donor_name: 'Hotel Anand Bhavan (Junction)', pickup_address: '14 Omalur Main Rd, Salem', pickup_lat: 11.6692, pickup_lng: 78.1342,
        ngo_org_id: 'org-ngo-1', ngo_name: 'Hope Meals Trust', drop_address: '22 Sona Nagar, Salem', drop_lat: 11.6761, drop_lng: 78.1274,
        volunteer_id: 'vol-1', volunteer_name: 'Kiran Raj (Volunteer)', volunteer_phone: '+91-98420-40001', vehicle_type: 'Insulated Cargo Scooter',
        status: 'ASSIGNED', lease_version: 1, lease_expires_at: in3h, lease_status: 'ACTIVE', custody_token: 'DEMO-SIGNED-TOKEN-V1',
        locations: [{ id: 'loc-1', lat: 11.671, lng: 78.132, recorded_at: ts }]
      }
    ],
    notifications: []
  };

  localStorage.setItem(STORE_KEY, JSON.stringify(db));
  return db;
}

function saveStore(db) {
  localStorage.setItem(STORE_KEY, JSON.stringify(db));
}

function currentSessionUser(db) {
  const token = localStorage.getItem('resqfood_token') || '';
  const userId = token.startsWith('demo-token:') ? token.slice('demo-token:'.length) : null;
  return db.users.find((u) => u.id === userId) || null;
}

export async function handleLocalFallback(path, options = {}) {
  const db = initStore();
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  const [cleanPath, queryStr] = path.split('?');
  const params = new URLSearchParams(queryStr || '');
  const user = currentSessionUser(db);

  if (cleanPath === '/crypto/public-key') {
    return { algorithm: 'Ed25519', publicKeyDerBase64: '' };
  }

  if (cleanPath === '/auth/login' && method === 'POST') {
    const found = db.users.find((u) => u.email === (body.email || '').trim().toLowerCase() && u.password === body.password);
    if (!found) throw new Error('Invalid email or password');
    const org = db.organisations.find((o) => o.user_id === found.id) || null;
    const volunteer = db.volunteers.find((v) => v.user_id === found.id) || null;
    return { token: `demo-token:${found.id}`, user: found, organisation: org, volunteer };
  }

  if (cleanPath === '/auth/register' && method === 'POST') {
    const email = (body.email || '').trim().toLowerCase();
    if (!email || !body.password || !body.fullName) throw new Error('Missing required fields');
    if (db.users.some((u) => u.email === email)) throw new Error('Email already registered');
    const id = `u-${Date.now()}`;
    const newUser = { id, email, password: body.password, fullName: body.fullName, role: body.role || 'donor', phone: body.phone || '', status: 'active' };
    db.users.push(newUser);
    let org = null;
    let volunteer = null;
    if (newUser.role === 'donor' || newUser.role === 'ngo') {
      org = {
        id: `org-${Date.now()}`, user_id: id, org_type: newUser.role, donor_type: body.donorType || 'restaurant',
        name: body.orgName || body.fullName, address: body.address || 'Salem, TN', city: body.city || 'Salem',
        lat: 11.6643, lng: 78.146, capacity_meals: 100, contact_phone: body.phone || ''
      };
      db.organisations.push(org);
    } else if (newUser.role === 'volunteer') {
      volunteer = { id: `vol-${Date.now()}`, user_id: id, full_name: body.fullName, phone: body.phone || '', vehicle_type: 'Two-Wheeler', availability: 'available', lat: 11.6643, lng: 78.146 };
      db.volunteers.push(volunteer);
    }
    saveStore(db);
    return { token: `demo-token:${id}`, user: newUser, organisation: org, volunteer };
  }

  if (cleanPath === '/auth/me') {
    if (!user) throw new Error('Authentication required');
    const org = db.organisations.find((o) => o.user_id === user.id) || null;
    const volunteer = db.volunteers.find((v) => v.user_id === user.id) || null;
    return { user, organisation: org, volunteer };
  }

  if (cleanPath === '/listings' && method === 'GET') {
    let list = db.listings;
    if (user?.role === 'donor') {
      const org = db.organisations.find((o) => o.user_id === user.id);
      if (org) list = list.filter((l) => l.donor_org_id === org.id);
    }
    return { listings: list };
  }

  if (cleanPath === '/listings' && method === 'POST') {
    const org = db.organisations.find((o) => o.user_id === user?.id);
    const isFree = body.isFree !== false;
    const orig = Number(body.originalPrice) || 0;
    const disc = isFree ? 0 : (Number(body.discountedPrice) || 0);
    if (!isFree && (orig <= 0 || disc > orig * 0.5)) {
      throw new Error('Discounted price must be 50% or less of the original price');
    }
    const now = new Date();
    const batchId = `b-${Date.now()}`;
    const item = {
      id: `l-${Date.now()}`, batch_id: batchId, batch_code: `RQ-${String(Date.now()).slice(-6)}`,
      donor_org_id: org?.id || 'org-donor-1', donor_name: org?.name || user?.fullName || 'Donor',
      donor_type: org?.donor_type || 'restaurant', food_name: body.foodName, category: body.category || 'Cooked Meals',
      unit: body.unit || 'meals', is_free: isFree ? 1 : 0, original_price: orig, discounted_price: disc,
      listed_qty: Number(body.qty), available_qty: Number(body.qty), reserved_qty: 0, in_transit_qty: 0,
      received_qty: 0, lost_rejected_qty: 0, closed_qty: 0, batch_status: 'ACTIVE',
      allergens: body.allergens || 'None declared', description: body.description || '',
      prepared_at: body.preparedAt || now.toISOString(), consume_by: body.consumeBy,
      pickup_start: body.pickupStart || now.toISOString(), pickup_end: body.pickupEnd || body.consumeBy,
      city: org?.city || 'Salem', lat: org?.lat || 11.6692, lng: org?.lng || 78.1342, address: org?.address || 'Salem',
      photo_url: body.evidence?.find((e) => e.evidenceType === 'photo')?.urlOrData || null
    };
    db.listings.unshift(item);
    saveStore(db);
    return { batchId, batchCode: item.batch_code, batch: item };
  }

  if (cleanPath === '/requests' && method === 'GET') {
    let reqs = db.requests;
    if (user?.role === 'donor') {
      const org = db.organisations.find((o) => o.user_id === user.id);
      if (org) reqs = reqs.filter((r) => r.donor_org_id === org.id);
    } else if (user?.role === 'ngo') {
      const org = db.organisations.find((o) => o.user_id === user.id);
      if (org) reqs = reqs.filter((r) => r.ngo_org_id === org.id);
    }
    return { requests: reqs };
  }

  if (cleanPath === '/requests' && method === 'POST') {
    const org = db.organisations.find((o) => o.user_id === user?.id);
    const listing = db.listings.find((l) => l.batch_id === body.batchId);
    if (!listing) throw new Error('Batch not found');
    const req = {
      id: `req-${Date.now()}`, batch_id: listing.batch_id, batch_code: listing.batch_code,
      food_name: listing.food_name, unit: listing.unit, ngo_org_id: org?.id || 'org-ngo-1',
      ngo_name: org?.name || user?.fullName || 'NGO', donor_org_id: listing.donor_org_id,
      donor_name: listing.donor_name, requested_qty: Number(body.requestedQty),
      available_qty: listing.available_qty, match_score: 90, status: 'PENDING', created_at: new Date().toISOString()
    };
    db.requests.unshift(req);
    saveStore(db);
    return { request: req };
  }

  if (cleanPath === '/reservations') return { reservations: db.reservations };
  if (cleanPath === '/deliveries') return { deliveries: db.deliveries };
  if (cleanPath === '/volunteers') return { volunteers: db.volunteers };
  if (cleanPath === '/notifications') return { notifications: db.notifications };

  if (cleanPath === '/qr/scan') {
    const batchId = params.get('batchId');
    const l = db.listings.find((x) => x.batch_id === batchId) || db.listings[0];
    return {
      batchId: l.batch_id, batchCode: l.batch_code, foodName: l.food_name, category: l.category,
      description: l.description, unit: l.unit, listedQty: l.listed_qty, availableQty: l.available_qty,
      reservedQty: l.reserved_qty, inTransitQty: l.in_transit_qty, receivedQty: l.received_qty,
      allergens: l.allergens, storageNotes: l.storage_notes || 'Keep covered', transportNotes: l.transport_notes || 'Insulated container',
      preparedAt: l.prepared_at, consumeBy: l.consume_by, pickupEnd: l.pickup_end,
      donorName: l.donor_name, address: l.address, city: l.city, photoUrl: l.photo_url || null,
      status: l.batch_status, scannedAsRole: user?.role || 'public'
    };
  }

  if (cleanPath.endsWith('/location') && method === 'GET') {
    const id = cleanPath.split('/')[2];
    const d = db.deliveries.find((x) => x.id === id);
    return { deliveryTaskId: id, status: d?.status || 'ASSIGNED', locations: d?.locations || [] };
  }

  if (cleanPath.endsWith('/location') && method === 'POST') {
    const id = cleanPath.split('/')[2];
    const d = db.deliveries.find((x) => x.id === id);
    if (d) {
      d.locations = [{ id: `loc-${Date.now()}`, lat: body.lat, lng: body.lng, recorded_at: new Date().toISOString() }, ...(d.locations || [])];
      saveStore(db);
    }
    return { deliveryTaskId: id, lat: body.lat, lng: body.lng, recordedAt: new Date().toISOString() };
  }

  if (cleanPath === '/analytics') {
    return {
      totals: {
        total_batches: db.listings.length,
        total_listed: db.listings.reduce((s, l) => s + l.listed_qty, 0),
        total_received: db.listings.reduce((s, l) => s + l.received_qty, 0),
        total_in_transit: db.listings.reduce((s, l) => s + l.in_transit_qty, 0),
        total_reserved: db.listings.reduce((s, l) => s + l.reserved_qty, 0)
      },
      participatingDonors: db.organisations.filter((o) => o.org_type === 'donor').length,
      participatingNgos: db.organisations.filter((o) => o.org_type === 'ngo').length,
      registeredVolunteers: db.volunteers.length,
      releasedQty: 0,
      expiredOrCancelledReservations: 0
    };
  }

  if (cleanPath === '/admin/overview') {
    return { users: db.users, ledger: [], shortfalls: [] };
  }

  return { ok: true };
}
