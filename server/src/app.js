import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import QRCode from 'qrcode';
import { hashPassword, verifyPassword, signToken, requireAuth, requireRole } from './middleware/auth.js';
import { getCustodyKeys, verifyCustodyCode } from './services/cryptoService.js';
import { scoreNgoMatch } from './services/matchingService.js';
import {
  DomainError,
  assertBefore8PmDeliveryCutoff,
  createListingAndBatch,
  submitDonationRequest,
  approveRequestAndReserve,
  rejectOrWithdrawRequest,
  assignVolunteer,
  acknowledgeRevocation,
  cancelOrExpireReservation,
  confirmCollection,
  confirmNgoHandover,
  closeBatch,
  rebuildAndVerifyBatchBalances
} from './services/ledgerService.js';

export function createApp({ db, io = null }) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  const emitEvent = (event, payload) => {
    const activeIo = io || app.get('io');
    if (activeIo) activeIo.emit(event, payload);
  };

  // Health & Public Key for offline verification
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', service: 'ResQFood API', timestamp: new Date().toISOString() });
  });

  app.get('/api/crypto/public-key', (req, res) => {
    const { publicKeyPem, publicKeyDerBase64 } = getCustodyKeys();
    res.json({ algorithm: 'Ed25519', publicKeyPem, publicKeyDerBase64 });
  });

  // Auth
  app.post('/api/auth/register', (req, res, next) => {
    try {
      const {
        email, password, fullName, role, phone = '',
        donorType = 'restaurant',
        orgName, address = 'Salem, TN', city = 'Salem', lat = 11.6643, lng = 78.1460,
        capacityMeals = 100, acceptedCategories = ['Cooked Meals', 'Bakery', 'Produce', 'Packaged', 'Dairy'],
        vehicleType = 'Two-Wheeler'
      } = req.body || {};

      const cleanEmail = (email || '').trim().toLowerCase();
      if (!cleanEmail || !password || !fullName || !['donor', 'ngo', 'volunteer'].includes(role)) {
        return res.status(400).json({ error: 'email, password, fullName, and valid role (donor|ngo|volunteer) are required' });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters' });
      }

      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
      if (existing) {
        return res.status(409).json({ error: 'Email already registered' });
      }

      const userId = crypto.randomUUID();
      const ts = new Date().toISOString();
      const passHash = hashPassword(password);

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          INSERT INTO users (id, email, password_hash, full_name, role, phone, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
        `).run(userId, cleanEmail, passHash, fullName.trim(), role, phone, ts);

        if (role === 'donor' || role === 'ngo') {
          const resolvedDonorType = role === 'donor' && donorType === 'public' ? 'public' : 'restaurant';
          db.prepare(`
            INSERT INTO organisations (
              id, user_id, org_type, donor_type, name, address, city, lat, lng, capacity_meals,
              accepted_categories, contact_person, contact_phone, verified, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
          `).run(
            crypto.randomUUID(), userId, role, resolvedDonorType, (orgName || fullName).trim(), address, city,
            Number(lat), Number(lng), Number(capacityMeals),
            JSON.stringify(acceptedCategories), fullName.trim(), phone, ts
          );
        } else if (role === 'volunteer') {
          db.prepare(`
            INSERT INTO volunteers (id, user_id, vehicle_type, capacity_meals, city, lat, lng, availability, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'available', ?)
          `).run(crypto.randomUUID(), userId, vehicleType, Number(capacityMeals), city, Number(lat), Number(lng), ts);
        }
        db.exec('COMMIT;');
      } catch (err) {
        try { db.exec('ROLLBACK;'); } catch {}
        throw err;
      }

      const user = db.prepare('SELECT id, email, full_name, role, phone, status FROM users WHERE id = ?').get(userId);
      const org = db.prepare('SELECT * FROM organisations WHERE user_id = ?').get(userId) || null;
      const volunteer = db.prepare('SELECT * FROM volunteers WHERE user_id = ?').get(userId) || null;
      const token = signToken(user);
      res.status(201).json({
        token,
        user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role, phone: user.phone },
        organisation: org,
        volunteer
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: `Account is ${user.status}` });
    }

    const org = db.prepare('SELECT * FROM organisations WHERE user_id = ?').get(user.id) || null;
    const volunteer = db.prepare('SELECT * FROM volunteers WHERE user_id = ?').get(user.id) || null;
    const token = signToken(user);

    res.json({
      token,
      user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role, phone: user.phone },
      organisation: org,
      volunteer
    });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const user = db.prepare('SELECT id, email, full_name, role, phone, status, created_at FROM users WHERE id = ?').get(req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const org = db.prepare('SELECT * FROM organisations WHERE user_id = ?').get(user.id) || null;
    const volunteer = db.prepare('SELECT * FROM volunteers WHERE user_id = ?').get(user.id) || null;
    res.json({
      user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role, phone: user.phone, status: user.status },
      organisation: org,
      volunteer
    });
  });

  app.patch('/api/profile', requireAuth, (req, res) => {
    const { fullName, phone, address, orgName } = req.body || {};
    if (fullName) {
      db.prepare('UPDATE users SET full_name = ?, phone = COALESCE(?, phone) WHERE id = ?')
        .run(fullName.trim(), phone ?? null, req.user.id);
    } else if (phone != null) {
      db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(phone, req.user.id);
    }
    if (req.user.role === 'donor' || req.user.role === 'ngo') {
      db.prepare(`
        UPDATE organisations
        SET name = COALESCE(?, name),
            address = COALESCE(?, address),
            contact_phone = COALESCE(?, contact_phone),
            contact_person = COALESCE(?, contact_person)
        WHERE user_id = ?
      `).run(orgName || fullName || null, address || null, phone ?? null, fullName || null, req.user.id);
    }
    const user = db.prepare('SELECT id, email, full_name, role, phone, status FROM users WHERE id = ?').get(req.user.id);
    const org = db.prepare('SELECT * FROM organisations WHERE user_id = ?').get(req.user.id) || null;
    res.json({
      user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role, phone: user.phone, status: user.status },
      organisation: org
    });
  });

  // Listings & Batches
  app.get('/api/listings', requireAuth, (req, res) => {
    const { category, city, minQty, search, mine } = req.query;
    let sql = `
      SELECT l.*, b.id AS batch_id, b.batch_code, b.listed_qty, b.available_qty, b.reserved_qty,
             b.in_transit_qty, b.received_qty, b.lost_rejected_qty, b.closed_qty, b.status AS batch_status,
             o.name AS donor_name, o.donor_type, o.fssai_reg AS donor_fssai, o.contact_phone AS donor_phone,
             (SELECT url_or_data FROM food_evidence fe WHERE fe.batch_id = b.id AND fe.evidence_type = 'photo' LIMIT 1) AS photo_url
      FROM food_listings l
      JOIN food_batches b ON b.listing_id = l.id
      JOIN organisations o ON o.id = l.donor_org_id
      WHERE 1=1
    `;
    const params = [];
    if (category && category !== 'All') {
      sql += ' AND l.category = ?';
      params.push(category);
    }
    if (city) {
      sql += ' AND LOWER(l.city) = LOWER(?)';
      params.push(city);
    }
    if (minQty) {
      sql += ' AND b.available_qty >= ?';
      params.push(Number(minQty));
    }
    if (search) {
      sql += ' AND (LOWER(l.food_name) LIKE LOWER(?) OR LOWER(o.name) LIKE LOWER(?))';
      params.push(`%${search}%`, `%${search}%`);
    }
    if (req.user.role === 'donor') {
      const org = db.prepare('SELECT id FROM organisations WHERE user_id = ?').get(req.user.id);
      if (org) {
        sql += ' AND l.donor_org_id = ?';
        params.push(org.id);
      }
    }
    sql += ' ORDER BY l.created_at DESC';
    const rows = db.prepare(sql).all(...params);
    res.json({ listings: rows });
  });

  app.post('/api/listings', requireAuth, requireRole('donor', 'admin'), (req, res, next) => {
    try {
      const org = db.prepare('SELECT * FROM organisations WHERE user_id = ?').get(req.user.id);
      const donorOrgId = req.body.donorOrgId || org?.id;
      if (!donorOrgId) throw new DomainError('Donor organisation profile not found', 400);

      const donorOrg = db.prepare('SELECT * FROM organisations WHERE id = ?').get(donorOrgId);
      const result = createListingAndBatch(db, {
        donorOrgId,
        actorUserId: req.user.id,
        actorRole: req.user.role,
        foodName: req.body.foodName,
        category: req.body.category || 'Cooked Meals',
        qty: req.body.qty,
        unit: req.body.unit || 'meals',
        isFree: req.body.isFree !== false,
        originalPrice: req.body.originalPrice || 0,
        discountedPrice: req.body.discountedPrice || 0,
        description: req.body.description || '',
        allergens: req.body.allergens || 'None declared',
        storageNotes: req.body.storageNotes || 'Keep covered at safe temperature',
        transportNotes: req.body.transportNotes || 'Insulated container recommended',
        preparedAt: req.body.preparedAt,
        consumeBy: req.body.consumeBy,
        pickupStart: req.body.pickupStart,
        pickupEnd: req.body.pickupEnd,
        city: req.body.city || donorOrg.city,
        lat: req.body.lat ?? donorOrg.lat,
        lng: req.body.lng ?? donorOrg.lng,
        address: req.body.address || donorOrg.address,
        evidence: req.body.evidence || []
      });

      emitEvent('listing:created', result);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/batches/:batchId/close', requireAuth, requireRole('donor', 'admin'), (req, res, next) => {
    try {
      const batch = closeBatch(db, {
        batchId: req.params.batchId,
        actorUserId: req.user.id,
        actorRole: req.user.role,
        reason: req.body?.reason || 'Closed by donor/admin'
      });
      emitEvent('batch:updated', batch);
      res.json({ batch });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/batches/:batchId/trace', requireAuth, async (req, res, next) => {
    try {
      const batch = db.prepare('SELECT * FROM food_batches WHERE id = ?').get(req.params.batchId);
      if (!batch) throw new DomainError('Batch not found', 404);
      const listing = db.prepare(`
        SELECT l.*, o.name AS donor_name, o.address AS donor_address, o.fssai_reg
        FROM food_listings l JOIN organisations o ON o.id = l.donor_org_id
        WHERE l.id = ?
      `).get(batch.listing_id);
      const evidence = db.prepare('SELECT * FROM food_evidence WHERE batch_id = ?').all(batch.id);
      const ledger = db.prepare('SELECT * FROM reservation_ledger WHERE batch_id = ? ORDER BY id ASC').all(batch.id);
      const qrRows = db.prepare('SELECT * FROM qr_codes WHERE batch_id = ?').all(batch.id);
      const qrWithImages = await Promise.all(
        qrRows.map(async (q) => ({
          ...q,
          dataUrl: await QRCode.toDataURL(q.qr_payload, { width: 180, margin: 1 })
        }))
      );
      const reservations = db.prepare(`
        SELECT r.*, o.name AS ngo_name
        FROM reservations r JOIN organisations o ON o.id = r.ngo_org_id
        WHERE r.batch_id = ? ORDER BY r.created_at DESC
      `).all(batch.id);

      res.json({ batch, listing, evidence, ledger, qrCodes: qrWithImages, reservations });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/batches/:batchId/match', requireAuth, (req, res, next) => {
    try {
      const batch = db.prepare('SELECT * FROM food_batches WHERE id = ?').get(req.params.batchId);
      if (!batch) throw new DomainError('Batch not found', 404);
      const listing = db.prepare('SELECT * FROM food_listings WHERE id = ?').get(batch.listing_id);
      const ngos = db.prepare("SELECT * FROM organisations WHERE org_type = 'ngo'").all();
      const availVols = db.prepare("SELECT COUNT(*) AS cnt FROM volunteers WHERE availability = 'available'").get().cnt;

      const ranked = ngos
        .map((ngo) => ({
          ngoId: ngo.id,
          ngoName: ngo.name,
          city: ngo.city,
          capacityMeals: ngo.capacity_meals,
          ...scoreNgoMatch({ listing, batch, ngo, availableVolunteersCount: availVols })
        }))
        .sort((a, b) => b.score - a.score);

      res.json({ batchId: batch.id, matches: ranked });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/batches/:batchId/verify-ledger', requireAuth, (req, res, next) => {
    try {
      const result = rebuildAndVerifyBatchBalances(db, req.params.batchId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Requests & Reservations
  app.get('/api/requests', requireAuth, (req, res) => {
    let sql = `
      SELECT r.*, b.batch_code, b.available_qty, l.food_name, l.category, l.unit, l.consume_by,
             ngo.name AS ngo_name, donor.name AS donor_name, donor.id AS donor_org_id
      FROM donation_requests r
      JOIN food_batches b ON b.id = r.batch_id
      JOIN food_listings l ON l.id = r.listing_id
      JOIN organisations ngo ON ngo.id = r.ngo_org_id
      JOIN organisations donor ON donor.id = l.donor_org_id
      WHERE 1=1
    `;
    const params = [];
    if (req.user.role === 'ngo') {
      const org = db.prepare('SELECT id FROM organisations WHERE user_id = ?').get(req.user.id);
      if (org) {
        sql += ' AND r.ngo_org_id = ?';
        params.push(org.id);
      }
    } else if (req.user.role === 'donor') {
      const org = db.prepare('SELECT id FROM organisations WHERE user_id = ?').get(req.user.id);
      if (org) {
        sql += ' AND l.donor_org_id = ?';
        params.push(org.id);
      }
    }
    sql += ' ORDER BY r.created_at DESC';
    res.json({ requests: db.prepare(sql).all(...params) });
  });

  app.post('/api/requests', requireAuth, requireRole('ngo', 'admin'), (req, res, next) => {
    try {
      const org = db.prepare('SELECT * FROM organisations WHERE user_id = ?').get(req.user.id);
      const ngoOrgId = req.body.ngoOrgId || org?.id;
      if (!ngoOrgId) throw new DomainError('NGO organisation profile not found', 400);

      const result = submitDonationRequest(db, {
        batchId: req.body.batchId,
        ngoOrgId,
        actorUserId: req.user.id,
        requestedQty: req.body.requestedQty,
        requestKey: req.body.requestKey,
        notes: req.body.notes || ''
      });
      emitEvent('request:created', result.request);
      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/requests/:id/approve', requireAuth, requireRole('donor', 'admin'), (req, res, next) => {
    try {
      const result = approveRequestAndReserve(db, {
        requestId: req.params.id,
        approvedQty: req.body?.approvedQty,
        actorUserId: req.user.id,
        actorRole: req.user.role
      });
      emitEvent('reservation:approved', result);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/requests/:id/reject', requireAuth, requireRole('donor', 'admin'), (req, res, next) => {
    try {
      const updated = rejectOrWithdrawRequest(db, {
        requestId: req.params.id,
        action: 'reject',
        actorUserId: req.user.id,
        actorRole: req.user.role
      });
      emitEvent('request:updated', updated);
      res.json({ request: updated });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/requests/:id/withdraw', requireAuth, requireRole('ngo', 'admin'), (req, res, next) => {
    try {
      const updated = rejectOrWithdrawRequest(db, {
        requestId: req.params.id,
        action: 'withdraw',
        actorUserId: req.user.id,
        actorRole: req.user.role
      });
      emitEvent('request:updated', updated);
      res.json({ request: updated });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/reservations', requireAuth, (req, res) => {
    let sql = `
      SELECT res.*, b.batch_code, l.food_name, l.unit, l.consume_by,
             ngo.name AS ngo_name, donor.name AS donor_name,
             a.id AS allocation_id, a.received_qty, a.shortfall_qty, a.shortfall_reason
      FROM reservations res
      JOIN food_batches b ON b.id = res.batch_id
      JOIN food_listings l ON l.id = b.listing_id
      JOIN organisations ngo ON ngo.id = res.ngo_org_id
      JOIN organisations donor ON donor.id = res.donor_org_id
      LEFT JOIN food_allocations a ON a.reservation_id = res.id
      WHERE 1=1
    `;
    const params = [];
    if (req.user.role === 'ngo') {
      const org = db.prepare('SELECT id FROM organisations WHERE user_id = ?').get(req.user.id);
      if (org) { sql += ' AND res.ngo_org_id = ?'; params.push(org.id); }
    } else if (req.user.role === 'donor') {
      const org = db.prepare('SELECT id FROM organisations WHERE user_id = ?').get(req.user.id);
      if (org) { sql += ' AND res.donor_org_id = ?'; params.push(org.id); }
    }
    sql += ' ORDER BY res.created_at DESC';
    res.json({ reservations: db.prepare(sql).all(...params) });
  });

  app.post('/api/reservations/:id/cancel', requireAuth, (req, res, next) => {
    try {
      const result = cancelOrExpireReservation(db, {
        reservationId: req.params.id,
        mode: 'CANCELLED',
        actorUserId: req.user.id,
        actorRole: req.user.role,
        reason: req.body?.reason
      });
      emitEvent('reservation:cancelled', result);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Deliveries, Volunteers & Custody Leases
  app.get('/api/volunteers', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT v.*, u.full_name, u.phone, u.email
      FROM volunteers v JOIN users u ON u.id = v.user_id
      ORDER BY v.availability ASC, u.full_name ASC
    `).all();
    res.json({ volunteers: rows });
  });

  app.patch('/api/volunteers/availability', requireAuth, requireRole('volunteer', 'admin'), (req, res) => {
    const { availability } = req.body || {};
    if (!['available', 'on_task', 'offline'].includes(availability)) {
      return res.status(400).json({ error: 'availability must be available, on_task, or offline' });
    }
    db.prepare('UPDATE volunteers SET availability = ? WHERE user_id = ?').run(availability, req.user.id);
    const updated = db.prepare('SELECT * FROM volunteers WHERE user_id = ?').get(req.user.id);
    res.json({ volunteer: updated });
  });

  app.get('/api/deliveries', requireAuth, async (req, res) => {
    let sql = `
      SELECT dt.*, b.batch_code, l.food_name, l.category, l.unit, l.address AS pickup_address,
             l.lat AS pickup_lat, l.lng AS pickup_lng, l.consume_by,
             donor.name AS donor_name, donor.contact_phone AS donor_phone,
             ngo.name AS ngo_name, ngo.address AS drop_address, ngo.lat AS drop_lat, ngo.lng AS drop_lng,
             ngo.contact_phone AS ngo_phone,
             a.allocated_qty, a.received_qty, a.shortfall_qty, a.shortfall_reason,
             vu.full_name AS volunteer_name, vu.phone AS volunteer_phone, v.vehicle_type,
             cl.id AS lease_id, cl.version AS lease_version, cl.lease_expires_at, cl.custody_token, cl.status AS lease_status
      FROM delivery_tasks dt
      JOIN food_allocations a ON a.id = dt.allocation_id
      JOIN food_batches b ON b.id = dt.batch_id
      JOIN food_listings l ON l.id = b.listing_id
      JOIN organisations donor ON donor.id = dt.donor_org_id
      JOIN organisations ngo ON ngo.id = dt.ngo_org_id
      LEFT JOIN volunteers v ON v.id = dt.volunteer_id
      LEFT JOIN users vu ON vu.id = v.user_id
      LEFT JOIN custody_leases cl ON cl.id = (
        SELECT id FROM custody_leases WHERE allocation_id = dt.allocation_id ORDER BY version DESC LIMIT 1
      )
      WHERE 1=1
    `;
    const params = [];
    if (req.user.role === 'volunteer') {
      const vol = db.prepare('SELECT id FROM volunteers WHERE user_id = ?').get(req.user.id);
      if (vol) { sql += ' AND dt.volunteer_id = ?'; params.push(vol.id); }
    } else if (req.user.role === 'donor') {
      const org = db.prepare('SELECT id FROM organisations WHERE user_id = ?').get(req.user.id);
      if (org) { sql += ' AND dt.donor_org_id = ?'; params.push(org.id); }
    } else if (req.user.role === 'ngo') {
      const org = db.prepare('SELECT id FROM organisations WHERE user_id = ?').get(req.user.id);
      if (org) { sql += ' AND dt.ngo_org_id = ?'; params.push(org.id); }
    }
    sql += ' ORDER BY dt.created_at DESC';
    const rows = db.prepare(sql).all(...params);
    const enriched = await Promise.all(
      rows.map(async (r) => ({
        ...r,
        custodyQrDataUrl: r.custody_token ? await QRCode.toDataURL(r.custody_token, { width: 180, margin: 1 }) : null
      }))
    );
    res.json({ deliveries: enriched });
  });

  app.post('/api/deliveries/:id/assign', requireAuth, requireRole('donor', 'admin'), (req, res, next) => {
    try {
      const result = assignVolunteer(db, {
        deliveryTaskId: req.params.id,
        volunteerId: req.body.volunteerId,
        actorUserId: req.user.id,
        actorRole: req.user.role
      });
      emitEvent('delivery:assigned', result);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/deliveries/:id/status', requireAuth, requireRole('volunteer', 'admin'), (req, res, next) => {
    try {
      assertBefore8PmDeliveryCutoff();
      const { status, delayReason } = req.body || {};
      const allowed = ['ACCEPTED', 'IN_TRANSIT', 'ARRIVED', 'DELAYED', 'FAILED'];
      if (!allowed.includes(status)) {
        throw new DomainError(`Invalid status. Allowed: ${allowed.join(', ')}`);
      }
      const task = db.prepare('SELECT * FROM delivery_tasks WHERE id = ?').get(req.params.id);
      if (!task) throw new DomainError('Delivery task not found', 404);

      db.prepare('UPDATE delivery_tasks SET status = ?, delay_reason = COALESCE(?, delay_reason) WHERE id = ?')
        .run(status, delayReason || null, task.id);

      const updated = db.prepare('SELECT * FROM delivery_tasks WHERE id = ?').get(task.id);
      emitEvent('delivery:status', updated);
      res.json({ deliveryTask: updated });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/deliveries/:id/location', requireAuth, requireRole('volunteer', 'admin'), (req, res, next) => {
    try {
      const { lat, lng } = req.body || {};
      if (lat == null || lng == null) throw new DomainError('lat and lng are required');
      const task = db.prepare('SELECT * FROM delivery_tasks WHERE id = ?').get(req.params.id);
      if (!task) throw new DomainError('Delivery task not found', 404);
      if (!['ASSIGNED', 'ACCEPTED', 'COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'DELAYED'].includes(task.status)) {
        throw new DomainError('Location sharing is only permitted during an active delivery', 409);
      }
      const volId = task.volunteer_id;
      const ts = new Date().toISOString();
      db.prepare('INSERT INTO location_events (id, delivery_task_id, volunteer_id, lat, lng, recorded_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(crypto.randomUUID(), task.id, volId, Number(lat), Number(lng), ts);
      db.prepare('UPDATE volunteers SET lat = ?, lng = ? WHERE id = ?').run(Number(lat), Number(lng), volId);

      const payload = { deliveryTaskId: task.id, volunteerId: volId, lat: Number(lat), lng: Number(lng), recordedAt: ts };
      emitEvent('delivery:location', payload);
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  // NFR-6 / TC-13: Privacy-enforced volunteer location access
  app.get('/api/deliveries/:id/location', requireAuth, (req, res, next) => {
    try {
      const task = db.prepare('SELECT * FROM delivery_tasks WHERE id = ?').get(req.params.id);
      if (!task) throw new DomainError('Delivery task not found', 404);

      if (['HANDED_OVER', 'CANCELLED', 'FAILED'].includes(task.status)) {
        throw new DomainError('Location sharing ended after task completion', 403, 'LOCATION_NOT_ACTIVE');
      }

      let authorized = req.user.role === 'admin';
      if (req.user.role === 'donor' || req.user.role === 'ngo') {
        const org = db.prepare('SELECT id FROM organisations WHERE user_id = ?').get(req.user.id);
        if (org && (org.id === task.donor_org_id || org.id === task.ngo_org_id)) authorized = true;
      } else if (req.user.role === 'volunteer') {
        const vol = db.prepare('SELECT id FROM volunteers WHERE user_id = ?').get(req.user.id);
        if (vol && vol.id === task.volunteer_id) authorized = true;
      }

      if (!authorized) {
        return res.status(403).json({ error: 'Access denied: volunteer location is restricted to authorised task participants' });
      }

      const events = db.prepare('SELECT * FROM location_events WHERE delivery_task_id = ? ORDER BY recorded_at DESC LIMIT 20').all(task.id);
      res.json({ deliveryTaskId: task.id, status: task.status, locations: events });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/deliveries/:id/collect', requireAuth, requireRole('donor', 'volunteer', 'admin'), (req, res, next) => {
    try {
      const result = confirmCollection(db, {
        deliveryTaskId: req.params.id,
        custodyToken: req.body?.custodyToken,
        verifiedOffline: Boolean(req.body?.verifiedOffline),
        occurredAt: req.body?.occurredAt,
        actorUserId: req.user.id,
        actorRole: req.user.role
      });
      emitEvent('delivery:collected', result);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/deliveries/:id/handover', requireAuth, requireRole('ngo', 'admin'), (req, res, next) => {
    try {
      const result = confirmNgoHandover(db, {
        deliveryTaskId: req.params.id,
        receivedQty: req.body.receivedQty,
        shortfallReason: req.body.shortfallReason || '',
        actorUserId: req.user.id,
        actorRole: req.user.role
      });
      emitEvent('delivery:handed_over', result);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/custody-leases/:id/ack-revocation', requireAuth, requireRole('volunteer', 'admin'), (req, res, next) => {
    try {
      const vol = db.prepare('SELECT id FROM volunteers WHERE user_id = ?').get(req.user.id);
      const lease = acknowledgeRevocation(db, {
        leaseId: req.params.id,
        volunteerId: req.user.role === 'admin' ? null : vol?.id
      });
      emitEvent('custody:revoked', lease);
      res.json({ custodyLease: lease });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/custody/verify', requireAuth, (req, res) => {
    const { custodyToken, minValidVersion = 1 } = req.body || {};
    const check = verifyCustodyCode(custodyToken, { minValidVersion });
    res.json(check);
  });

  // FR-Q2 & Annex A.5: Role-limited QR scan view
  app.get('/api/qr/scan', async (req, res) => {
    const { batchId, allocationId } = req.query;
    let role = 'public';
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) {
      try {
        role = require('./middleware/auth.js').verifyToken ? role : role;
      } catch {
        // fallback handled below
      }
    }
    // Lightweight token decode if present
    let user = null;
    if (header.startsWith('Bearer ')) {
      try {
        const jwtMod = req.app.get('verifyTokenFn');
        if (jwtMod) user = jwtMod(header.slice(7));
        if (user) role = user.role;
      } catch {
        role = 'public';
      }
    }

    const batch = db.prepare('SELECT * FROM food_batches WHERE id = ?').get(batchId);
    if (!batch) return res.status(404).json({ error: 'Batch QR not found' });
    const listing = db.prepare(`
      SELECT l.*, o.name AS donor_name
      FROM food_listings l
      JOIN organisations o ON o.id = l.donor_org_id
      WHERE l.id = ?
    `).get(batch.listing_id);
    const photo = db.prepare("SELECT url_or_data FROM food_evidence WHERE batch_id = ? AND evidence_type = 'photo' LIMIT 1").get(batch.id);
    const qrRow = db.prepare("SELECT qr_payload FROM qr_codes WHERE batch_id = ? AND code_type = 'BATCH' LIMIT 1").get(batch.id);
    const qrDataUrl = qrRow ? await QRCode.toDataURL(qrRow.qr_payload, { width: 200, margin: 1 }) : null;

    const baseInfo = {
      batchId: batch.id,
      batchCode: batch.batch_code,
      foodName: listing.food_name,
      category: listing.category,
      description: listing.description,
      unit: listing.unit,
      listedQty: batch.listed_qty,
      availableQty: batch.available_qty,
      reservedQty: batch.reserved_qty,
      inTransitQty: batch.in_transit_qty,
      receivedQty: batch.received_qty,
      allergens: listing.allergens,
      storageNotes: listing.storage_notes,
      transportNotes: listing.transport_notes,
      preparedAt: listing.prepared_at,
      consumeBy: listing.consume_by,
      pickupStart: listing.pickup_start,
      pickupEnd: listing.pickup_end,
      donorName: listing.donor_name,
      address: listing.address,
      city: listing.city,
      photoUrl: photo?.url_or_data || null,
      qrDataUrl,
      status: batch.status,
      scannedAsRole: role
    };

    if (role === 'public') {
      return res.json(baseInfo);
    }

    if (allocationId) {
      const alloc = db.prepare(`
        SELECT a.*, ngo.name AS ngo_name, ngo.address AS ngo_address, donor.name AS donor_name, donor.address AS donor_address
        FROM food_allocations a
        JOIN organisations ngo ON ngo.id = a.ngo_org_id
        JOIN food_listings l ON l.id = (SELECT listing_id FROM food_batches WHERE id = a.batch_id)
        JOIN organisations donor ON donor.id = l.donor_org_id
        WHERE a.id = ?
      `).get(allocationId);
      baseInfo.allocation = alloc;
    }

    if (role === 'admin') {
      baseInfo.ledger = db.prepare('SELECT * FROM reservation_ledger WHERE batch_id = ? ORDER BY id ASC').all(batch.id);
    }

    res.json(baseInfo);
  });

  // Analytics (Section 8.7)
  app.get('/api/analytics', requireAuth, (req, res) => {
    const totals = db.prepare(`
      SELECT
        COUNT(*) AS total_batches,
        COALESCE(SUM(listed_qty), 0) AS total_listed,
        COALESCE(SUM(available_qty), 0) AS total_available,
        COALESCE(SUM(reserved_qty), 0) AS total_reserved,
        COALESCE(SUM(in_transit_qty), 0) AS total_in_transit,
        COALESCE(SUM(received_qty), 0) AS total_received,
        COALESCE(SUM(lost_rejected_qty), 0) AS total_lost_rejected,
        COALESCE(SUM(closed_qty), 0) AS total_closed
      FROM food_batches
    `).get();

    const completedDonations = db.prepare("SELECT COUNT(*) AS cnt FROM food_batches WHERE status = 'COMPLETED'").get().cnt;
    const donorsCount = db.prepare("SELECT COUNT(*) AS cnt FROM organisations WHERE org_type = 'donor'").get().cnt;
    const ngosCount = db.prepare("SELECT COUNT(*) AS cnt FROM organisations WHERE org_type = 'ngo'").get().cnt;
    const volunteersCount = db.prepare('SELECT COUNT(*) AS cnt FROM volunteers').get().cnt;
    const expiredOrCancelled = db.prepare("SELECT COUNT(*) AS cnt FROM reservations WHERE status IN ('CANCELLED', 'EXPIRED')").get().cnt;
    const releasedQty = db.prepare("SELECT COALESCE(SUM(qty), 0) AS qty FROM reservation_ledger WHERE event_type IN ('RESERVATION_CANCELLED', 'RESERVATION_EXPIRED')").get().qty;

    res.json({
      totals,
      completedDonations,
      participatingDonors: donorsCount,
      participatingNgos: ngosCount,
      registeredVolunteers: volunteersCount,
      expiredOrCancelledReservations: expiredOrCancelled,
      releasedQty
    });
  });

  // Admin Overview
  app.get('/api/admin/overview', requireAuth, requireRole('admin'), (req, res) => {
    const users = db.prepare('SELECT id, email, full_name, role, phone, status, created_at FROM users ORDER BY created_at DESC').all();
    const ledger = db.prepare(`
      SELECT rl.*, b.batch_code
      FROM reservation_ledger rl
      JOIN food_batches b ON b.id = rl.batch_id
      ORDER BY rl.id DESC LIMIT 100
    `).all();
    const shortfalls = db.prepare(`
      SELECT a.*, b.batch_code, ngo.name AS ngo_name
      FROM food_allocations a
      JOIN food_batches b ON b.id = a.batch_id
      JOIN organisations ngo ON ngo.id = a.ngo_org_id
      WHERE a.shortfall_qty > 0
    `).all();
    res.json({ users, ledger, shortfalls });
  });

  app.patch('/api/admin/users/:id/status', requireAuth, requireRole('admin'), (req, res) => {
    const { status } = req.body || {};
    if (!['active', 'suspended'].includes(status)) {
      return res.status(400).json({ error: 'Status must be active or suspended' });
    }
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, req.params.id);
    res.json({ updated: true });
  });

  // Notifications
  app.get('/api/notifications', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT * FROM notifications
      WHERE user_id = ? OR role = ?
      ORDER BY created_at DESC LIMIT 30
    `).all(req.user.id, req.user.role);
    res.json({ notifications: rows });
  });

  app.post('/api/notifications/read-all', requireAuth, (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? OR role = ?').run(req.user.id, req.user.role);
    res.json({ ok: true });
  });

  // Error handler
  app.use((err, req, res, next) => {
    if (err instanceof DomainError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error(err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return app;
}
