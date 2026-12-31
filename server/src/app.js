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
  updateListing,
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
  const allowedOrigins = (process.env.RESQFOOD_CLIENT_URL || 'https://resqfoodpro.vercel.app')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (process.env.NODE_ENV !== 'production') {
    allowedOrigins.push('http://localhost:5173', 'http://127.0.0.1:5173');
  }
  app.use(cors({
    origin(origin, cb) {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error('CORS: Origin not allowed'));
    },
    credentials: true
  }));
  app.use(express.json({ limit: '2mb' }));

  const emitEvent = (event, payload) => {
    const activeIo = io || app.get('io');
    if (activeIo) activeIo.emit(event, payload);
  };

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', service: 'ResQFood API', dialect: db.dialect, timestamp: new Date().toISOString() });
  });

  app.get('/api/crypto/public-key', (req, res) => {
    const { publicKeyPem, publicKeyDerBase64 } = getCustodyKeys();
    res.json({ algorithm: 'Ed25519', publicKeyPem, publicKeyDerBase64 });
  });

  // Auth
  app.post('/api/auth/register', async (req, res, next) => {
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
      if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password) || !/[!@#$%^&*]/.test(password)) {
        return res.status(400).json({
          error: 'Password must be 8+ characters with 1 uppercase, 1 lowercase, 1 number, and 1 special character (!@#$%^&*)'
        });
      }

      const existing = await db.queryOne('SELECT id FROM users WHERE email = ?', [cleanEmail]);
      if (existing) {
        return res.status(409).json({ error: 'Email already registered' });
      }

      const userId = crypto.randomUUID();
      const ts = new Date().toISOString();
      const passHash = hashPassword(password);

      await db.withTx(async (tx) => {
        await tx.execute(`
          INSERT INTO users (id, email, password_hash, full_name, role, phone, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
        `, [userId, cleanEmail, passHash, fullName.trim(), role, phone, ts]);

        if (role === 'donor' || role === 'ngo') {
          const resolvedDonorType = role === 'donor' && donorType === 'public' ? 'public' : 'restaurant';
          await tx.execute(`
            INSERT INTO organisations (
              id, user_id, org_type, donor_type, name, address, city, lat, lng, capacity_meals,
              accepted_categories, contact_person, contact_phone, verified, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
          `, [
            crypto.randomUUID(), userId, role, resolvedDonorType, (orgName || fullName).trim(), address, city,
            Number(lat), Number(lng), Number(capacityMeals),
            JSON.stringify(acceptedCategories), fullName.trim(), phone, ts
          ]);
        } else if (role === 'volunteer') {
          await tx.execute(`
            INSERT INTO volunteers (id, user_id, vehicle_type, capacity_meals, city, lat, lng, availability, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'available', ?)
          `, [crypto.randomUUID(), userId, vehicleType, Number(capacityMeals), city, Number(lat), Number(lng), ts]);
        }
      });

      const user = await db.queryOne('SELECT id, email, full_name, role, phone, status FROM users WHERE id = ?', [userId]);
      const org = (await db.queryOne('SELECT * FROM organisations WHERE user_id = ?', [userId])) || null;
      const volunteer = (await db.queryOne('SELECT * FROM volunteers WHERE user_id = ?', [userId])) || null;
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

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const { email, password } = req.body || {};
      if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

      const user = await db.queryOne('SELECT * FROM users WHERE email = ?', [email.trim().toLowerCase()]);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }
      if (user.status !== 'active') {
        return res.status(403).json({ error: `Account is ${user.status}` });
      }

      const org = (await db.queryOne('SELECT * FROM organisations WHERE user_id = ?', [user.id])) || null;
      const volunteer = (await db.queryOne('SELECT * FROM volunteers WHERE user_id = ?', [user.id])) || null;
      const token = signToken(user);

      res.json({
        token,
        user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role, phone: user.phone },
        organisation: org,
        volunteer
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, async (req, res, next) => {
    try {
      const user = await db.queryOne('SELECT id, email, full_name, role, phone, status, created_at FROM users WHERE id = ?', [req.user.id]);
      if (!user) return res.status(404).json({ error: 'User not found' });
      const org = (await db.queryOne('SELECT * FROM organisations WHERE user_id = ?', [user.id])) || null;
      const volunteer = (await db.queryOne('SELECT * FROM volunteers WHERE user_id = ?', [user.id])) || null;
      res.json({
        user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role, phone: user.phone, status: user.status },
        organisation: org,
        volunteer
      });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/profile', requireAuth, async (req, res, next) => {
    try {
      const { fullName, phone, address, orgName } = req.body || {};
      if (fullName) {
        await db.execute('UPDATE users SET full_name = ?, phone = COALESCE(?, phone) WHERE id = ?', [fullName.trim(), phone ?? null, req.user.id]);
      } else if (phone != null) {
        await db.execute('UPDATE users SET phone = ? WHERE id = ?', [phone, req.user.id]);
      }
      if (req.user.role === 'donor' || req.user.role === 'ngo') {
        await db.execute(`
          UPDATE organisations
          SET name = COALESCE(?, name),
              address = COALESCE(?, address),
              contact_phone = COALESCE(?, contact_phone),
              contact_person = COALESCE(?, contact_person)
          WHERE user_id = ?
        `, [orgName || fullName || null, address || null, phone ?? null, fullName || null, req.user.id]);
      }
      const user = await db.queryOne('SELECT id, email, full_name, role, phone, status FROM users WHERE id = ?', [req.user.id]);
      const org = (await db.queryOne('SELECT * FROM organisations WHERE user_id = ?', [req.user.id])) || null;
      res.json({
        user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role, phone: user.phone, status: user.status },
        organisation: org
      });
    } catch (err) {
      next(err);
    }
  });

  // Listings & Batches
  app.get('/api/listings', requireAuth, async (req, res, next) => {
    try {
      const { category, city, minQty, search } = req.query;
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
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [req.user.id]);
        if (org) {
          sql += ' AND l.donor_org_id = ?';
          params.push(org.id);
        }
      }
      sql += ' ORDER BY l.created_at DESC';
      const rows = await db.queryAll(sql, params);
      res.json({ listings: rows });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/listings', requireAuth, requireRole('donor', 'admin'), async (req, res, next) => {
    try {
      const org = await db.queryOne('SELECT * FROM organisations WHERE user_id = ?', [req.user.id]);
      const donorOrgId = req.body.donorOrgId || org?.id;
      if (!donorOrgId) throw new DomainError('Donor organisation profile not found', 400);

      const donorOrg = await db.queryOne('SELECT * FROM organisations WHERE id = ?', [donorOrgId]);
      const result = await createListingAndBatch(db, {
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

  app.patch('/api/listings/:id', requireAuth, requireRole('donor', 'admin'), async (req, res, next) => {
    try {
      const org = await db.queryOne('SELECT * FROM organisations WHERE user_id = ?', [req.user.id]);
      const result = await updateListing(db, {
        listingId: req.params.id,
        donorOrgId: org?.id,
        actorUserId: req.user.id,
        actorRole: req.user.role,
        foodName: req.body.foodName,
        category: req.body.category,
        qty: req.body.qty,
        isFree: req.body.isFree,
        originalPrice: req.body.originalPrice,
        discountedPrice: req.body.discountedPrice,
        description: req.body.description,
        allergens: req.body.allergens,
        storageNotes: req.body.storageNotes,
        transportNotes: req.body.transportNotes,
        consumeBy: req.body.consumeBy,
        pickupEnd: req.body.pickupEnd
      });
      emitEvent('batch:updated', result.batch);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/batches/:batchId/close', requireAuth, requireRole('donor', 'admin'), async (req, res, next) => {
    try {
      const batch = await closeBatch(db, {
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
      const batch = await db.queryOne('SELECT * FROM food_batches WHERE id = ?', [req.params.batchId]);
      if (!batch) throw new DomainError('Batch not found', 404);
      const listing = await db.queryOne(`
        SELECT l.*, o.name AS donor_name, o.address AS donor_address, o.fssai_reg
        FROM food_listings l JOIN organisations o ON o.id = l.donor_org_id
        WHERE l.id = ?
      `, [batch.listing_id]);
      const evidence = await db.queryAll('SELECT * FROM food_evidence WHERE batch_id = ?', [batch.id]);
      const ledger = await db.queryAll('SELECT * FROM reservation_ledger WHERE batch_id = ? ORDER BY id ASC', [batch.id]);
      const qrRows = await db.queryAll('SELECT * FROM qr_codes WHERE batch_id = ?', [batch.id]);
      const qrWithImages = await Promise.all(
        qrRows.map(async (q) => ({
          ...q,
          dataUrl: await QRCode.toDataURL(q.qr_payload, { width: 180, margin: 1 })
        }))
      );
      const reservations = await db.queryAll(`
        SELECT r.*, o.name AS ngo_name
        FROM reservations r JOIN organisations o ON o.id = r.ngo_org_id
        WHERE r.batch_id = ? ORDER BY r.created_at DESC
      `, [batch.id]);

      res.json({ batch, listing, evidence, ledger, qrCodes: qrWithImages, reservations });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/batches/:batchId/match', requireAuth, async (req, res, next) => {
    try {
      const batch = await db.queryOne('SELECT * FROM food_batches WHERE id = ?', [req.params.batchId]);
      if (!batch) throw new DomainError('Batch not found', 404);
      const listing = await db.queryOne('SELECT * FROM food_listings WHERE id = ?', [batch.listing_id]);
      const ngos = await db.queryAll("SELECT * FROM organisations WHERE org_type = 'ngo'");
      const availRow = await db.queryOne("SELECT COUNT(*) AS cnt FROM volunteers WHERE availability = 'available'");
      const availVols = Number(availRow?.cnt || 0);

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

  app.get('/api/batches/:batchId/verify-ledger', requireAuth, async (req, res, next) => {
    try {
      const result = await rebuildAndVerifyBatchBalances(db, req.params.batchId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Requests & Reservations
  app.get('/api/requests', requireAuth, async (req, res, next) => {
    try {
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
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [req.user.id]);
        if (org) {
          sql += ' AND r.ngo_org_id = ?';
          params.push(org.id);
        }
      } else if (req.user.role === 'donor') {
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [req.user.id]);
        if (org) {
          sql += ' AND l.donor_org_id = ?';
          params.push(org.id);
        }
      }
      sql += ' ORDER BY r.created_at DESC';
      res.json({ requests: await db.queryAll(sql, params) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/requests', requireAuth, requireRole('ngo', 'admin'), async (req, res, next) => {
    try {
      const org = await db.queryOne('SELECT * FROM organisations WHERE user_id = ?', [req.user.id]);
      const ngoOrgId = req.body.ngoOrgId || org?.id;
      if (!ngoOrgId) throw new DomainError('NGO organisation profile not found', 400);

      const result = await submitDonationRequest(db, {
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

  app.post('/api/requests/:id/approve', requireAuth, requireRole('donor', 'admin'), async (req, res, next) => {
    try {
      const result = await approveRequestAndReserve(db, {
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

  app.post('/api/requests/:id/reject', requireAuth, requireRole('donor', 'admin'), async (req, res, next) => {
    try {
      const updated = await rejectOrWithdrawRequest(db, {
        requestId: req.params.id,
        action: 'reject'
      });
      emitEvent('request:updated', updated);
      res.json({ request: updated });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/requests/:id/withdraw', requireAuth, requireRole('ngo', 'admin'), async (req, res, next) => {
    try {
      const updated = await rejectOrWithdrawRequest(db, {
        requestId: req.params.id,
        action: 'withdraw'
      });
      emitEvent('request:updated', updated);
      res.json({ request: updated });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/reservations', requireAuth, async (req, res, next) => {
    try {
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
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [req.user.id]);
        if (org) { sql += ' AND res.ngo_org_id = ?'; params.push(org.id); }
      } else if (req.user.role === 'donor') {
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [req.user.id]);
        if (org) { sql += ' AND res.donor_org_id = ?'; params.push(org.id); }
      }
      sql += ' ORDER BY res.created_at DESC';
      res.json({ reservations: await db.queryAll(sql, params) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/reservations/:id/cancel', requireAuth, async (req, res, next) => {
    try {
      const result = await cancelOrExpireReservation(db, {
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
  app.get('/api/volunteers', requireAuth, async (req, res, next) => {
    try {
      const rows = await db.queryAll(`
        SELECT v.*, u.full_name, u.phone, u.email
        FROM volunteers v JOIN users u ON u.id = v.user_id
        ORDER BY v.availability ASC, u.full_name ASC
      `);
      res.json({ volunteers: rows });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/volunteers/availability', requireAuth, requireRole('volunteer', 'admin'), async (req, res, next) => {
    try {
      const { availability } = req.body || {};
      if (!['available', 'on_task', 'offline'].includes(availability)) {
        return res.status(400).json({ error: 'availability must be available, on_task, or offline' });
      }
      await db.execute('UPDATE volunteers SET availability = ? WHERE user_id = ?', [availability, req.user.id]);
      const updated = await db.queryOne('SELECT * FROM volunteers WHERE user_id = ?', [req.user.id]);
      res.json({ volunteer: updated });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/deliveries', requireAuth, async (req, res, next) => {
    try {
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
        const vol = await db.queryOne('SELECT id FROM volunteers WHERE user_id = ?', [req.user.id]);
        if (vol) { sql += ' AND dt.volunteer_id = ?'; params.push(vol.id); }
      } else if (req.user.role === 'donor') {
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [req.user.id]);
        if (org) { sql += ' AND dt.donor_org_id = ?'; params.push(org.id); }
      } else if (req.user.role === 'ngo') {
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [req.user.id]);
        if (org) { sql += ' AND dt.ngo_org_id = ?'; params.push(org.id); }
      }
      sql += ' ORDER BY dt.created_at DESC';
      const rows = await db.queryAll(sql, params);
      const enriched = await Promise.all(
        rows.map(async (r) => ({
          ...r,
          custodyQrDataUrl: r.custody_token ? await QRCode.toDataURL(r.custody_token, { width: 180, margin: 1 }) : null
        }))
      );
      res.json({ deliveries: enriched });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/deliveries/:id/assign', requireAuth, requireRole('donor', 'admin'), async (req, res, next) => {
    try {
      const result = await assignVolunteer(db, {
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

  app.post('/api/deliveries/:id/status', requireAuth, requireRole('volunteer', 'admin'), async (req, res, next) => {
    try {
      assertBefore8PmDeliveryCutoff();
      const { status, delayReason } = req.body || {};
      const allowed = ['ACCEPTED', 'IN_TRANSIT', 'ARRIVED', 'DELAYED', 'FAILED'];
      if (!allowed.includes(status)) {
        throw new DomainError(`Invalid status. Allowed: ${allowed.join(', ')}`);
      }
      const task = await db.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [req.params.id]);
      if (!task) throw new DomainError('Delivery task not found', 404);

      await db.execute('UPDATE delivery_tasks SET status = ?, delay_reason = COALESCE(?, delay_reason) WHERE id = ?', [status, delayReason || null, task.id]);
      const updated = await db.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [task.id]);
      emitEvent('delivery:status', updated);
      res.json({ deliveryTask: updated });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/deliveries/:id/location', requireAuth, requireRole('volunteer', 'admin'), async (req, res, next) => {
    try {
      assertBefore8PmDeliveryCutoff();
      const { lat, lng } = req.body || {};
      if (lat == null || lng == null) throw new DomainError('lat and lng are required');
      const task = await db.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [req.params.id]);
      if (!task) throw new DomainError('Delivery task not found', 404);
      if (!['ASSIGNED', 'ACCEPTED', 'COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'DELAYED'].includes(task.status)) {
        throw new DomainError('Location sharing is only permitted during an active delivery', 409);
      }
      const volId = task.volunteer_id;
      const ts = new Date().toISOString();
      await db.execute('INSERT INTO location_events (id, delivery_task_id, volunteer_id, lat, lng, recorded_at) VALUES (?, ?, ?, ?, ?, ?)', [
        crypto.randomUUID(), task.id, volId, Number(lat), Number(lng), ts
      ]);
      await db.execute('UPDATE volunteers SET lat = ?, lng = ? WHERE id = ?', [Number(lat), Number(lng), volId]);

      const payload = { deliveryTaskId: task.id, volunteerId: volId, lat: Number(lat), lng: Number(lng), recordedAt: ts };
      const activeIo = io || app.get('io');
      if (activeIo) {
        activeIo
          .to(`org:${task.donor_org_id}`)
          .to(`org:${task.ngo_org_id}`)
          .to(`vol:${task.volunteer_id}`)
          .to('role:admin')
          .emit('delivery:location', payload);
      }
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/deliveries/:id/location', requireAuth, async (req, res, next) => {
    try {
      const task = await db.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [req.params.id]);
      if (!task) throw new DomainError('Delivery task not found', 404);

      if (['HANDED_OVER', 'CANCELLED', 'FAILED'].includes(task.status)) {
        throw new DomainError('Location sharing ended after task completion', 403, 'LOCATION_NOT_ACTIVE');
      }

      let authorized = req.user.role === 'admin';
      if (req.user.role === 'donor' || req.user.role === 'ngo') {
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [req.user.id]);
        if (org && (org.id === task.donor_org_id || org.id === task.ngo_org_id)) authorized = true;
      } else if (req.user.role === 'volunteer') {
        const vol = await db.queryOne('SELECT id FROM volunteers WHERE user_id = ?', [req.user.id]);
        if (vol && vol.id === task.volunteer_id) authorized = true;
      }

      if (!authorized) {
        return res.status(403).json({ error: 'Access denied: volunteer location is restricted to authorised task participants' });
      }

      const events = await db.queryAll('SELECT * FROM location_events WHERE delivery_task_id = ? ORDER BY recorded_at DESC LIMIT 20', [task.id]);
      res.json({ deliveryTaskId: task.id, status: task.status, locations: events });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/deliveries/:id/collect', requireAuth, requireRole('donor', 'volunteer', 'admin'), async (req, res, next) => {
    try {
      const result = await confirmCollection(db, {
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

  app.post('/api/deliveries/:id/handover', requireAuth, requireRole('ngo', 'admin'), async (req, res, next) => {
    try {
      const result = await confirmNgoHandover(db, {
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

  app.post('/api/custody-leases/:id/ack-revocation', requireAuth, requireRole('volunteer', 'admin'), async (req, res, next) => {
    try {
      const vol = await db.queryOne('SELECT id FROM volunteers WHERE user_id = ?', [req.user.id]);
      const lease = await acknowledgeRevocation(db, {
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
  app.get('/api/qr/scan', async (req, res, next) => {
    try {
      const { batchId, allocationId } = req.query;
      let role = 'public';
      const header = req.headers.authorization || '';
      if (header.startsWith('Bearer ')) {
        try {
          const verifyTokenFn = req.app.get('verifyTokenFn');
          if (verifyTokenFn) {
            const user = verifyTokenFn(header.slice(7));
            if (user) role = user.role;
          }
        } catch {
          role = 'public';
        }
      }

      const batch = await db.queryOne('SELECT * FROM food_batches WHERE id = ?', [batchId]);
      if (!batch) return res.status(404).json({ error: 'Batch QR not found' });
      const listing = await db.queryOne(`
        SELECT l.*, o.name AS donor_name
        FROM food_listings l
        JOIN organisations o ON o.id = l.donor_org_id
        WHERE l.id = ?
      `, [batch.listing_id]);
      const photo = await db.queryOne("SELECT url_or_data FROM food_evidence WHERE batch_id = ? AND evidence_type = 'photo' LIMIT 1", [batch.id]);
      const qrRow = await db.queryOne("SELECT qr_payload FROM qr_codes WHERE batch_id = ? AND code_type = 'BATCH' LIMIT 1", [batch.id]);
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
        const alloc = await db.queryOne(`
          SELECT a.*, ngo.name AS ngo_name, ngo.address AS ngo_address, donor.name AS donor_name, donor.address AS donor_address
          FROM food_allocations a
          JOIN organisations ngo ON ngo.id = a.ngo_org_id
          JOIN food_batches fb ON fb.id = a.batch_id
          JOIN food_listings l ON l.id = fb.listing_id
          JOIN organisations donor ON donor.id = l.donor_org_id
          WHERE a.id = ?
        `, [allocationId]);
        baseInfo.allocation = alloc;
      }

      if (role === 'admin') {
        baseInfo.ledger = await db.queryAll('SELECT * FROM reservation_ledger WHERE batch_id = ? ORDER BY id ASC', [batch.id]);
      }

      res.json(baseInfo);
    } catch (err) {
      next(err);
    }
  });

  // Analytics
  app.get('/api/analytics', requireAuth, async (req, res, next) => {
    try {
      const totals = await db.queryOne(`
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
      `);

      const completedDonations = Number((await db.queryOne("SELECT COUNT(*) AS cnt FROM food_batches WHERE status = 'COMPLETED'"))?.cnt || 0);
      const participatingDonors = Number((await db.queryOne("SELECT COUNT(*) AS cnt FROM organisations WHERE org_type = 'donor'"))?.cnt || 0);
      const participatingNgos = Number((await db.queryOne("SELECT COUNT(*) AS cnt FROM organisations WHERE org_type = 'ngo'"))?.cnt || 0);
      const registeredVolunteers = Number((await db.queryOne('SELECT COUNT(*) AS cnt FROM volunteers'))?.cnt || 0);
      const expiredOrCancelledReservations = Number((await db.queryOne("SELECT COUNT(*) AS cnt FROM reservations WHERE status IN ('CANCELLED', 'EXPIRED')"))?.cnt || 0);
      const releasedQty = Number((await db.queryOne("SELECT COALESCE(SUM(qty), 0) AS qty FROM reservation_ledger WHERE event_type IN ('RESERVATION_CANCELLED', 'RESERVATION_EXPIRED')"))?.qty || 0);

      res.json({
        totals,
        completedDonations,
        participatingDonors,
        participatingNgos,
        registeredVolunteers,
        expiredOrCancelledReservations,
        releasedQty
      });
    } catch (err) {
      next(err);
    }
  });

  // Admin Overview
  app.get('/api/admin/overview', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const users = await db.queryAll('SELECT id, email, full_name, role, phone, status, created_at FROM users ORDER BY created_at DESC');
      const ledger = await db.queryAll(`
        SELECT rl.*, b.batch_code
        FROM reservation_ledger rl
        JOIN food_batches b ON b.id = rl.batch_id
        ORDER BY rl.id DESC LIMIT 100
      `);
      const shortfalls = await db.queryAll(`
        SELECT a.*, b.batch_code, ngo.name AS ngo_name
        FROM food_allocations a
        JOIN food_batches b ON b.id = a.batch_id
        JOIN organisations ngo ON ngo.id = a.ngo_org_id
        WHERE a.shortfall_qty > 0
      `);
      res.json({ users, ledger, shortfalls });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/admin/users/:id/status', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const { status } = req.body || {};
      if (!['active', 'suspended'].includes(status)) {
        return res.status(400).json({ error: 'Status must be active or suspended' });
      }
      await db.execute('UPDATE users SET status = ? WHERE id = ?', [status, req.params.id]);
      res.json({ updated: true });
    } catch (err) {
      next(err);
    }
  });

  // Notifications
  app.get('/api/notifications', requireAuth, async (req, res, next) => {
    try {
      const rows = await db.queryAll(`
        SELECT * FROM notifications
        WHERE user_id = ? OR role = ?
        ORDER BY created_at DESC LIMIT 30
      `, [req.user.id, req.user.role]);
      res.json({ notifications: rows });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/notifications/read-all', requireAuth, async (req, res, next) => {
    try {
      await db.execute('UPDATE notifications SET is_read = 1 WHERE user_id = ? OR role = ?', [req.user.id, req.user.role]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.use((err, req, res, next) => {
    if (err instanceof DomainError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error(err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return app;
}
