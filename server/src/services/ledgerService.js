import crypto from 'node:crypto';
import { signCustodyCode, verifyCustodyCode } from './cryptoService.js';
import { computeBackupPreservingLease, scoreNgoMatch } from './matchingService.js';

export class DomainError extends Error {
  constructor(message, status = 400, code = 'DOMAIN_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function withTx(db, fn) {
  return db.withTx(fn);
}

function nowIso(now = new Date()) {
  return (now instanceof Date ? now : new Date(now)).toISOString();
}

export function assertBefore8PmDeliveryCutoff(dateInput = new Date()) {
  if (process.env.RESQFOOD_ENFORCE_8PM === '0') return;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (d.getHours() >= 20) {
    throw new DomainError('No food deliveries or pickups are allowed after 8:00 PM.', 400, 'DELIVERY_AFTER_8PM');
  }
}

function computeBatchStatus(batch) {
  if (batch.available_qty === 0 && batch.reserved_qty === 0 && batch.in_transit_qty === 0) {
    return batch.received_qty > 0 ? 'COMPLETED' : 'CLOSED';
  }
  if (batch.available_qty === 0) {
    return 'FULLY_ALLOCATED';
  }
  if (batch.available_qty < batch.listed_qty) {
    return 'PARTIALLY_ALLOCATED';
  }
  return 'ACTIVE';
}

async function insertLedgerEntry(tx, {
  batchId,
  reservationId = null,
  donorOrgId,
  ngoOrgId = null,
  eventType,
  qty,
  batchAfter,
  actorUserId,
  actorRole,
  reason,
  deliveryTaskId = null,
  createdAt
}) {
  await tx.execute(`
    INSERT INTO reservation_ledger (
      batch_id, reservation_id, donor_org_id, ngo_org_id, event_type, qty,
      available_after, reserved_after, in_transit_after, received_after, lost_rejected_after, closed_after,
      actor_user_id, actor_role, reason, delivery_task_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    batchId, reservationId, donorOrgId, ngoOrgId, eventType, qty,
    batchAfter.available_qty, batchAfter.reserved_qty, batchAfter.in_transit_qty,
    batchAfter.received_qty, batchAfter.lost_rejected_qty, batchAfter.closed_qty,
    actorUserId, actorRole, reason, deliveryTaskId, createdAt
  ]);
}

async function notify(tx, { userId = null, role = null, title, message, type = 'info', relatedId = null, createdAt }) {
  await tx.execute(`
    INSERT INTO notifications (id, user_id, role, title, message, type, related_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `, [crypto.randomUUID(), userId, role, title, message, type, relatedId, createdAt]);
}

export async function createListingAndBatch(db, {
  donorOrgId,
  actorUserId,
  actorRole = 'donor',
  foodName,
  category,
  qty,
  unit = 'meals',
  isFree = true,
  originalPrice = 0,
  discountedPrice = 0,
  description = '',
  allergens = 'None declared',
  storageNotes = 'Keep covered at safe temperature',
  transportNotes = 'Insulated container recommended',
  preparedAt,
  consumeBy,
  pickupStart,
  pickupEnd,
  city = 'Salem',
  lat,
  lng,
  address,
  evidence = [],
  now = new Date()
}) {
  const quantity = Number(qty);
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new DomainError('Quantity must be a positive integer');
  }
  const ts = nowIso(now);
  const consumeDate = new Date(consumeBy);
  if (Number.isNaN(consumeDate.getTime()) || consumeDate <= now) {
    throw new DomainError('Consume-by deadline must be in the future');
  }

  const freeFlag = isFree ? 1 : 0;
  const origP = Number(originalPrice) || 0;
  const discP = freeFlag ? 0 : (Number(discountedPrice) || 0);
  if (!freeFlag) {
    if (origP <= 0) {
      throw new DomainError('Original price must be greater than 0 for discounted meals');
    }
    if (discP < 0 || discP > origP * 0.5) {
      throw new DomainError('Discounted price must be 50% or less of the original price (at least 50% off)', 400, 'PRICE_EXCEEDS_50_PERCENT');
    }
  }

  const pickupEndDate = pickupEnd ? new Date(pickupEnd) : consumeDate;
  if (pickupEndDate.getHours() > 20 || (pickupEndDate.getHours() === 20 && pickupEndDate.getMinutes() > 0)) {
    throw new DomainError('Pickup window cannot extend past 8:00 PM (no deliveries allowed after 8:00 PM)', 400, 'DELIVERY_AFTER_8PM');
  }

  return withTx(db, async (tx) => {
    const listingId = crypto.randomUUID();
    const batchId = crypto.randomUUID();
    const batchCode = `RQ-${new Date(ts).toISOString().slice(2, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    await tx.execute(`
      INSERT INTO food_listings (
        id, donor_org_id, created_by, food_name, category, unit, is_free, original_price, discounted_price,
        description, allergens, storage_notes, transport_notes, prepared_at, consume_by,
        pickup_start, pickup_end, city, lat, lng, address, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
    `, [
      listingId, donorOrgId, actorUserId, foodName, category, unit, freeFlag, origP, discP,
      description, allergens, storageNotes, transportNotes, preparedAt || ts, consumeDate.toISOString(),
      pickupStart || ts, pickupEndDate.toISOString(), city, lat, lng, address, ts
    ]);

    await tx.execute(`
      INSERT INTO food_batches (
        id, listing_id, batch_code, listed_qty, available_qty, reserved_qty,
        in_transit_qty, received_qty, lost_rejected_qty, closed_qty, status, consume_by, created_at
      ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 'ACTIVE', ?, ?)
    `, [batchId, listingId, batchCode, quantity, quantity, consumeDate.toISOString(), ts]);

    const batch = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [batchId]);

    await insertLedgerEntry(tx, {
      batchId,
      donorOrgId,
      eventType: 'LISTING_CREATED',
      qty: quantity,
      batchAfter: batch,
      actorUserId,
      actorRole,
      reason: `Batch ${batchCode} listed with ${quantity} ${unit} of ${foodName}`,
      createdAt: ts
    });

    const donorOrg = await tx.queryOne('SELECT name FROM organisations WHERE id = ?', [donorOrgId]);
    const clientOrigin = process.env.RESQFOOD_CLIENT_URL || 'http://localhost:5173';
    const scanUrl = `${clientOrigin}/?qrBatch=${batchId}`;

    const qrPayload = JSON.stringify({
      type: 'RESQFOOD_BATCH',
      batchId,
      batchCode,
      listingId,
      foodName,
      category,
      qty: quantity,
      unit,
      description,
      allergens,
      storageNotes,
      transportNotes,
      preparedAt: preparedAt || ts,
      consumeBy: consumeDate.toISOString(),
      pickupStart: pickupStart || ts,
      pickupEnd: pickupEndDate.toISOString(),
      donorName: donorOrg?.name || 'Verified Donor',
      address,
      city,
      scanUrl
    });

    await tx.execute(`
      INSERT INTO qr_codes (id, code_type, batch_id, allocation_id, qr_payload, created_at)
      VALUES (?, 'BATCH', ?, NULL, ?, ?)
    `, [crypto.randomUUID(), batchId, qrPayload, ts]);

    const evList = Array.isArray(evidence) ? evidence : [];
    for (const ev of evList) {
      await tx.execute(`
        INSERT INTO food_evidence (id, listing_id, batch_id, evidence_type, label, url_or_data, source_classification, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        crypto.randomUUID(),
        listingId,
        batchId,
        ev.evidenceType || 'donor_declaration',
        ev.label || 'Donor food safety declaration',
        ev.urlOrData || '',
        ev.sourceClassification || 'donor-declared',
        actorUserId,
        ts
      ]);
    }

    return { listingId, batchId, batchCode, batch };
  });
}

export async function submitDonationRequest(db, {
  batchId,
  ngoOrgId,
  actorUserId,
  requestedQty,
  requestKey,
  notes = '',
  now = new Date()
}) {
  const qty = Number(requestedQty);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new DomainError('Requested quantity must be a positive integer');
  }
  const key = requestKey || crypto.randomUUID();
  const ts = nowIso(now);

  try {
    return await withTx(db, async (tx) => {
      const existing = await tx.queryOne('SELECT * FROM donation_requests WHERE request_key = ?', [key]);
      if (existing) {
        return { request: existing, deduplicated: true };
      }

      const batch = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [batchId]);
      if (!batch) throw new DomainError('Food batch not found', 404);
      const listing = await tx.queryOne('SELECT * FROM food_listings WHERE id = ?', [batch.listing_id]);
      if (!listing) throw new DomainError('Food listing not found', 404);

      if (new Date(batch.consume_by) <= now) {
        throw new DomainError('Cannot request food after its consume-by deadline', 400, 'PAST_DEADLINE');
      }
      if (batch.status === 'CLOSED' || batch.status === 'COMPLETED') {
        throw new DomainError('This batch is no longer active', 400, 'BATCH_CLOSED');
      }
      if (qty > batch.available_qty) {
        throw new DomainError(`Requested ${qty}, but only ${batch.available_qty} available`, 409, 'EXCEEDS_AVAILABLE');
      }

      const ngo = await tx.queryOne('SELECT * FROM organisations WHERE id = ? AND org_type = ?', [ngoOrgId, 'ngo']);
      if (!ngo) throw new DomainError('NGO organisation not found', 404);

      const availRow = await tx.queryOne("SELECT COUNT(*) AS cnt FROM volunteers WHERE availability = 'available'");
      const availVols = Number(availRow?.cnt || 0);
      const match = scoreNgoMatch({ listing, batch, ngo, requestedQty: qty, availableVolunteersCount: availVols, now });

      const reqId = crypto.randomUUID();
      await tx.execute(`
        INSERT INTO donation_requests (
          id, batch_id, listing_id, ngo_org_id, requested_by, requested_qty,
          request_key, notes, match_score, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
      `, [reqId, batchId, listing.id, ngoOrgId, actorUserId, qty, key, notes, match.score || 0, ts, ts]);

      const donorOrg = await tx.queryOne('SELECT user_id FROM organisations WHERE id = ?', [listing.donor_org_id]);
      if (donorOrg) {
        await notify(tx, {
          userId: donorOrg.user_id,
          role: 'donor',
          title: 'New NGO Donation Request',
          message: `${ngo.name} requested ${qty} ${listing.unit} of ${listing.food_name}`,
          type: 'request',
          relatedId: reqId,
          createdAt: ts
        });
      }

      const request = await tx.queryOne('SELECT * FROM donation_requests WHERE id = ?', [reqId]);
      return { request, deduplicated: false };
    });
  } catch (err) {
    // Handle concurrent READ COMMITTED unique constraint collision on request_key
    if (err?.code === '23505' || /UNIQUE constraint failed/i.test(err?.message || '')) {
      const existing = await db.queryOne('SELECT * FROM donation_requests WHERE request_key = ?', [key]);
      if (existing) {
        return { request: existing, deduplicated: true };
      }
    }
    throw err;
  }
}

export async function updateListing(db, {
  listingId,
  donorOrgId,
  actorUserId,
  actorRole = 'donor',
  foodName,
  category,
  qty,
  isFree,
  originalPrice,
  discountedPrice,
  description,
  allergens,
  storageNotes,
  transportNotes,
  consumeBy,
  pickupEnd,
  now = new Date()
}) {
  const ts = nowIso(now);
  return withTx(db, async (tx) => {
    const listing = await tx.queryOne('SELECT * FROM food_listings WHERE id = ?', [listingId]);
    if (!listing) throw new DomainError('Food listing not found', 404);
    if (actorRole !== 'admin' && listing.donor_org_id !== donorOrgId) {
      throw new DomainError('You can only edit your own food listings', 403);
    }

    const batch = await tx.queryOne('SELECT * FROM food_batches WHERE listing_id = ?', [listingId]);
    if (!batch) throw new DomainError('Food batch not found', 404);
    if (['CLOSED', 'COMPLETED'].includes(batch.status)) {
      throw new DomainError(`Cannot edit a ${batch.status} batch`, 409);
    }

    const nextConsumeBy = consumeBy ? new Date(consumeBy) : new Date(listing.consume_by);
    if (Number.isNaN(nextConsumeBy.getTime()) || nextConsumeBy <= now) {
      throw new DomainError('Consume-by deadline must be in the future');
    }

    const nextPickupEnd = pickupEnd ? new Date(pickupEnd) : new Date(listing.pickup_end);
    if (nextPickupEnd.getHours() > 20 || (nextPickupEnd.getHours() === 20 && nextPickupEnd.getMinutes() > 0)) {
      throw new DomainError('Pickup window cannot extend past 8:00 PM (no deliveries allowed after 8:00 PM)', 400, 'DELIVERY_AFTER_8PM');
    }

    const nextFree = isFree != null ? (isFree ? 1 : 0) : listing.is_free;
    const nextOrig = originalPrice != null ? Number(originalPrice) : Number(listing.original_price);
    const nextDisc = nextFree ? 0 : (discountedPrice != null ? Number(discountedPrice) : Number(listing.discounted_price));
    if (!nextFree) {
      if (nextOrig <= 0) throw new DomainError('Original price must be greater than 0');
      if (nextDisc < 0 || nextDisc > nextOrig * 0.5) {
        throw new DomainError('Discounted price must be 50% or less of the original price (at least 50% off)', 400, 'PRICE_EXCEEDS_50_PERCENT');
      }
    }

    let delta = 0;
    if (qty != null) {
      const newListed = Number(qty);
      if (!Number.isInteger(newListed) || newListed <= 0) {
        throw new DomainError('Quantity must be a positive integer');
      }
      const committed = Number(batch.listed_qty) - Number(batch.available_qty);
      if (newListed < committed) {
        throw new DomainError(`Cannot reduce quantity below ${committed} already reserved/in-transit/received`, 409);
      }
      delta = newListed - Number(batch.listed_qty);
      if (delta !== 0) {
        await tx.execute(`
          UPDATE food_batches
          SET listed_qty = listed_qty + ?,
              available_qty = available_qty + ?
          WHERE id = ?
        `, [delta, delta, batch.id]);
      }
    }

    await tx.execute(`
      UPDATE food_listings
      SET food_name = COALESCE(?, food_name),
          category = COALESCE(?, category),
          is_free = ?,
          original_price = ?,
          discounted_price = ?,
          description = COALESCE(?, description),
          allergens = COALESCE(?, allergens),
          storage_notes = COALESCE(?, storage_notes),
          transport_notes = COALESCE(?, transport_notes),
          consume_by = ?,
          pickup_end = ?
      WHERE id = ?
    `, [
      foodName || null, category || null, nextFree, nextOrig, nextDisc,
      description ?? null, allergens ?? null, storageNotes ?? null, transportNotes ?? null,
      nextConsumeBy.toISOString(), nextPickupEnd.toISOString(), listingId
    ]);

    await tx.execute('UPDATE food_batches SET consume_by = ? WHERE id = ?', [nextConsumeBy.toISOString(), batch.id]);
    const batchAfter = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [batch.id]);
    const newStatus = computeBatchStatus(batchAfter);
    await tx.execute('UPDATE food_batches SET status = ? WHERE id = ?', [newStatus, batch.id]);
    batchAfter.status = newStatus;

    if (delta !== 0) {
      await insertLedgerEntry(tx, {
        batchId: batch.id,
        donorOrgId: listing.donor_org_id,
        eventType: 'LISTING_UPDATED',
        qty: Math.abs(delta),
        batchAfter,
        actorUserId,
        actorRole,
        reason: `Donor updated listing quantity by ${delta > 0 ? '+' : ''}${delta}`,
        createdAt: ts
      });
    }

    return {
      listing: await tx.queryOne('SELECT * FROM food_listings WHERE id = ?', [listingId]),
      batch: batchAfter
    };
  });
}

export async function approveRequestAndReserve(db, {
  requestId,
  approvedQty = null,
  actorUserId,
  actorRole = 'donor',
  now = new Date()
}) {
  const ts = nowIso(now);

  return withTx(db, async (tx) => {
    const req = await tx.queryOne('SELECT * FROM donation_requests WHERE id = ?', [requestId]);
    if (!req) throw new DomainError('Donation request not found', 404);
    if (req.status !== 'PENDING') {
      throw new DomainError(`Request is already ${req.status}`, 409, 'INVALID_REQUEST_STATE');
    }

    const qty = approvedQty != null ? Number(approvedQty) : req.requested_qty;
    if (!Number.isInteger(qty) || qty <= 0 || qty > req.requested_qty) {
      throw new DomainError('Approved quantity must be between 1 and requested quantity');
    }

    const batchBefore = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [req.batch_id]);
    if (!batchBefore) throw new DomainError('Batch not found', 404);
    const listing = await tx.queryOne('SELECT * FROM food_listings WHERE id = ?', [batchBefore.listing_id]);

    const upd = await tx.execute(`
      UPDATE food_batches
      SET available_qty = available_qty - ?,
          reserved_qty = reserved_qty + ?
      WHERE id = ?
        AND available_qty >= ?
        AND status IN ('ACTIVE', 'PARTIALLY_ALLOCATED')
        AND consume_by > ?
    `, [qty, qty, req.batch_id, qty, ts]);

    if (upd.changes !== 1) {
      const latest = await tx.queryOne('SELECT available_qty, status, consume_by FROM food_batches WHERE id = ?', [req.batch_id]);
      if (latest && new Date(latest.consume_by) <= now) {
        throw new DomainError('Consume-by deadline has passed', 409, 'PAST_DEADLINE');
      }
      throw new DomainError(
        `Insufficient available stock. Only ${latest ? latest.available_qty : 0} remaining`,
        409,
        'INSUFFICIENT_STOCK'
      );
    }

    const batchAfter = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [req.batch_id]);
    const newStatus = computeBatchStatus(batchAfter);
    await tx.execute('UPDATE food_batches SET status = ? WHERE id = ?', [newStatus, req.batch_id]);
    batchAfter.status = newStatus;

    await tx.execute("UPDATE donation_requests SET status = 'APPROVED', updated_at = ? WHERE id = ?", [ts, req.id]);

    const leaseExpiresAt = computeBackupPreservingLease({ now, consumeBy: batchBefore.consume_by });
    const reservationId = crypto.randomUUID();
    const allocationId = crypto.randomUUID();
    const deliveryTaskId = crypto.randomUUID();

    await tx.execute(`
      INSERT INTO reservations (id, request_id, batch_id, ngo_org_id, donor_org_id, approved_qty, status, lease_expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'RESERVED', ?, ?, ?)
    `, [reservationId, req.id, req.batch_id, req.ngo_org_id, listing.donor_org_id, qty, leaseExpiresAt, ts, ts]);

    await tx.execute(`
      INSERT INTO food_allocations (id, reservation_id, batch_id, ngo_org_id, allocated_qty, received_qty, shortfall_qty, status, created_at)
      VALUES (?, ?, ?, ?, ?, 0, 0, 'ALLOCATED', ?)
    `, [allocationId, reservationId, req.batch_id, req.ngo_org_id, qty, ts]);

    await tx.execute(`
      INSERT INTO delivery_tasks (id, allocation_id, reservation_id, batch_id, donor_org_id, ngo_org_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'UNASSIGNED', ?)
    `, [deliveryTaskId, allocationId, reservationId, req.batch_id, listing.donor_org_id, req.ngo_org_id, ts]);

    const clientOrigin = process.env.RESQFOOD_CLIENT_URL || 'http://localhost:5173';
    const allocQrPayload = JSON.stringify({
      type: 'RESQFOOD_ALLOCATION',
      allocationId,
      reservationId,
      batchId: req.batch_id,
      batchCode: batchAfter.batch_code,
      ngoOrgId: req.ngo_org_id,
      foodName: listing.food_name,
      category: listing.category,
      qty,
      unit: listing.unit,
      allergens: listing.allergens,
      storageNotes: listing.storage_notes,
      transportNotes: listing.transport_notes,
      consumeBy: listing.consume_by,
      address: listing.address,
      scanUrl: `${clientOrigin}/?qrBatch=${req.batch_id}&allocationId=${allocationId}`
    });
    await tx.execute(`
      INSERT INTO qr_codes (id, code_type, batch_id, allocation_id, qr_payload, created_at)
      VALUES (?, 'ALLOCATION', ?, ?, ?, ?)
    `, [crypto.randomUUID(), req.batch_id, allocationId, allocQrPayload, ts]);

    await insertLedgerEntry(tx, {
      batchId: req.batch_id,
      reservationId,
      donorOrgId: listing.donor_org_id,
      ngoOrgId: req.ngo_org_id,
      eventType: 'RESERVATION_APPROVED',
      qty,
      batchAfter,
      actorUserId,
      actorRole,
      reason: `Approved ${qty} ${listing.unit} for NGO allocation`,
      deliveryTaskId,
      createdAt: ts
    });

    const ngoOrg = await tx.queryOne('SELECT user_id, name FROM organisations WHERE id = ?', [req.ngo_org_id]);
    if (ngoOrg) {
      await notify(tx, {
        userId: ngoOrg.user_id,
        role: 'ngo',
        title: 'Reservation Approved',
        message: `Your request for ${qty} ${listing.unit} of ${listing.food_name} was approved`,
        type: 'reservation',
        relatedId: reservationId,
        createdAt: ts
      });
    }

    return {
      reservation: await tx.queryOne('SELECT * FROM reservations WHERE id = ?', [reservationId]),
      allocation: await tx.queryOne('SELECT * FROM food_allocations WHERE id = ?', [allocationId]),
      deliveryTask: await tx.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [deliveryTaskId]),
      batch: batchAfter
    };
  });
}

export async function rejectOrWithdrawRequest(db, { requestId, action, now = new Date() }) {
  const ts = nowIso(now);
  const targetStatus = action === 'withdraw' ? 'WITHDRAWN' : 'REJECTED';
  return withTx(db, async (tx) => {
    const req = await tx.queryOne('SELECT * FROM donation_requests WHERE id = ?', [requestId]);
    if (!req) throw new DomainError('Request not found', 404);
    if (req.status !== 'PENDING') {
      throw new DomainError(`Cannot ${action} a request that is ${req.status}`, 409);
    }
    await tx.execute('UPDATE donation_requests SET status = ?, updated_at = ? WHERE id = ?', [targetStatus, ts, requestId]);
    return tx.queryOne('SELECT * FROM donation_requests WHERE id = ?', [requestId]);
  });
}

export async function assignVolunteer(db, {
  deliveryTaskId,
  volunteerId,
  now = new Date()
}) {
  assertBefore8PmDeliveryCutoff(now);
  const ts = nowIso(now);
  return withTx(db, async (tx) => {
    const task = await tx.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [deliveryTaskId]);
    if (!task) throw new DomainError('Delivery task not found', 404);
    if (['COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'HANDED_OVER', 'CANCELLED'].includes(task.status)) {
      throw new DomainError(`Cannot assign volunteer when task is ${task.status}`, 409);
    }

    const volunteer = await tx.queryOne('SELECT * FROM volunteers WHERE id = ?', [volunteerId]);
    if (!volunteer) throw new DomainError('Volunteer not found', 404);

    const reservation = await tx.queryOne('SELECT * FROM reservations WHERE id = ?', [task.reservation_id]);
    if (!reservation || !['RESERVED', 'CONFIRMED'].includes(reservation.status)) {
      throw new DomainError('Reservation is not active for assignment', 409);
    }

    const latestLease = await tx.queryOne(`
      SELECT * FROM custody_leases
      WHERE allocation_id = ?
      ORDER BY version DESC LIMIT 1
    `, [task.allocation_id]);

    let nextVersion = 1;
    if (latestLease) {
      nextVersion = latestLease.version + 1;
      const isExpired = new Date(latestLease.lease_expires_at) <= now;
      const isRevocationAcked = Boolean(latestLease.revocation_acked_at);

      if (latestLease.status === 'ACTIVE' && !isExpired && !isRevocationAcked) {
        await tx.execute("UPDATE custody_leases SET status = 'REVOCATION_PENDING' WHERE id = ?", [latestLease.id]);
        throw new DomainError(
          'Cannot reassign while previous custody code is still active. Wait for lease expiry or volunteer revocation acknowledgment.',
          409,
          'CUSTODY_CODE_ACTIVE'
        );
      }

      if (latestLease.status === 'REVOCATION_PENDING' && !isExpired && !isRevocationAcked) {
        throw new DomainError(
          'Previous custody code revocation is pending acknowledgment from volunteer device.',
          409,
          'REVOCATION_PENDING'
        );
      }

      await tx.execute("UPDATE custody_leases SET status = 'SUPERSEDED' WHERE id = ? AND status IN ('ACTIVE', 'REVOCATION_PENDING')", [latestLease.id]);
    }

    const batch = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [task.batch_id]);
    const leaseExpiresAt = computeBackupPreservingLease({ now, consumeBy: batch.consume_by });

    const { custodyToken, signature } = signCustodyCode({
      allocationId: task.allocation_id,
      batchId: task.batch_id,
      volunteerId,
      qty: reservation.approved_qty,
      version: nextVersion,
      leaseExpiresAt
    });

    const leaseId = crypto.randomUUID();
    await tx.execute(`
      INSERT INTO custody_leases (
        id, allocation_id, reservation_id, batch_id, volunteer_id, version, qty,
        lease_expires_at, custody_token, signature, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
    `, [
      leaseId, task.allocation_id, task.reservation_id, task.batch_id, volunteerId,
      nextVersion, reservation.approved_qty, leaseExpiresAt, custodyToken, signature, ts
    ]);

    await tx.execute(`
      UPDATE delivery_tasks
      SET volunteer_id = ?, status = 'ASSIGNED', assigned_at = ?
      WHERE id = ?
    `, [volunteerId, ts, deliveryTaskId]);

    await tx.execute(`
      UPDATE reservations SET status = 'CONFIRMED', lease_expires_at = ?, updated_at = ?
      WHERE id = ?
    `, [leaseExpiresAt, ts, task.reservation_id]);

    await tx.execute("UPDATE volunteers SET availability = 'on_task' WHERE id = ?", [volunteerId]);

    await notify(tx, {
      userId: volunteer.user_id,
      role: 'volunteer',
      title: 'New Delivery Task Assigned',
      message: `Pickup custody code v${nextVersion} issued for ${reservation.approved_qty} meals`,
      type: 'delivery',
      relatedId: deliveryTaskId,
      createdAt: ts
    });

    return {
      deliveryTask: await tx.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [deliveryTaskId]),
      custodyLease: await tx.queryOne('SELECT * FROM custody_leases WHERE id = ?', [leaseId])
    };
  });
}

export async function acknowledgeRevocation(db, { leaseId, volunteerId, now = new Date() }) {
  const ts = nowIso(now);
  return withTx(db, async (tx) => {
    const lease = await tx.queryOne('SELECT * FROM custody_leases WHERE id = ?', [leaseId]);
    if (!lease) throw new DomainError('Custody lease not found', 404);
    if (volunteerId && lease.volunteer_id !== volunteerId) {
      throw new DomainError('Unauthorized volunteer for this lease', 403);
    }
    await tx.execute(`
      UPDATE custody_leases
      SET status = 'REVOKED', revocation_acked_at = ?
      WHERE id = ?
    `, [ts, leaseId]);
    return tx.queryOne('SELECT * FROM custody_leases WHERE id = ?', [leaseId]);
  });
}

export async function cancelOrExpireReservation(db, {
  reservationId,
  mode = 'CANCELLED',
  actorUserId = 'system',
  actorRole = 'system',
  reason = null,
  now = new Date()
}) {
  const ts = nowIso(now);
  return withTx(db, async (tx) => {
    const res = await tx.queryOne('SELECT * FROM reservations WHERE id = ?', [reservationId]);
    if (!res) throw new DomainError('Reservation not found', 404);
    if (!['RESERVED', 'CONFIRMED'].includes(res.status)) {
      throw new DomainError(`Cannot ${mode.toLowerCase()} reservation in status ${res.status}`, 409, 'INVALID_RESERVATION_STATE');
    }

    const activeLease = await tx.queryOne(`
      SELECT * FROM custody_leases
      WHERE reservation_id = ? AND status IN ('ACTIVE', 'REVOCATION_PENDING')
      ORDER BY version DESC LIMIT 1
    `, [reservationId]);

    if (activeLease) {
      const leaseExpired = new Date(activeLease.lease_expires_at) <= now;
      const revocationAcked = Boolean(activeLease.revocation_acked_at);
      if (!leaseExpired && !revocationAcked) {
        await tx.execute("UPDATE custody_leases SET status = 'REVOCATION_PENDING' WHERE id = ?", [activeLease.id]);
        throw new DomainError(
          'Pickup code is still active; quantity cannot be released until code expires or volunteer acknowledges revocation',
          409,
          'CUSTODY_CODE_ACTIVE'
        );
      }
      await tx.execute('UPDATE custody_leases SET status = ? WHERE id = ?', [leaseExpired ? 'EXPIRED' : 'REVOKED', activeLease.id]);
    }

    const batchBefore = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [res.batch_id]);
    const isPastConsumeBy = new Date(batchBefore.consume_by) <= now;

    if (isPastConsumeBy) {
      await tx.execute(`
        UPDATE food_batches
        SET reserved_qty = reserved_qty - ?,
            closed_qty = closed_qty + ?
        WHERE id = ? AND reserved_qty >= ?
      `, [res.approved_qty, res.approved_qty, res.batch_id, res.approved_qty]);
    } else {
      await tx.execute(`
        UPDATE food_batches
        SET reserved_qty = reserved_qty - ?,
            available_qty = available_qty + ?
        WHERE id = ? AND reserved_qty >= ?
      `, [res.approved_qty, res.approved_qty, res.batch_id, res.approved_qty]);
    }

    const batchAfter = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [res.batch_id]);
    const newBatchStatus = computeBatchStatus(batchAfter);
    await tx.execute('UPDATE food_batches SET status = ? WHERE id = ?', [newBatchStatus, res.batch_id]);
    batchAfter.status = newBatchStatus;

    await tx.execute('UPDATE reservations SET status = ?, updated_at = ? WHERE id = ?', [mode, ts, reservationId]);
    await tx.execute('UPDATE food_allocations SET status = ? WHERE reservation_id = ?', [mode, reservationId]);
    await tx.execute("UPDATE delivery_tasks SET status = 'CANCELLED' WHERE reservation_id = ? AND status NOT IN ('COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'HANDED_OVER')", [reservationId]);

    await insertLedgerEntry(tx, {
      batchId: res.batch_id,
      reservationId,
      donorOrgId: res.donor_org_id,
      ngoOrgId: res.ngo_org_id,
      eventType: mode === 'EXPIRED' ? 'RESERVATION_EXPIRED' : 'RESERVATION_CANCELLED',
      qty: res.approved_qty,
      batchAfter,
      actorUserId,
      actorRole,
      reason: reason || (isPastConsumeBy ? 'Released to closed (past consume-by)' : `Reservation ${mode.toLowerCase()}, quantity released to available`),
      createdAt: ts
    });

    return {
      reservation: await tx.queryOne('SELECT * FROM reservations WHERE id = ?', [reservationId]),
      batch: batchAfter
    };
  });
}

export async function confirmCollection(db, {
  deliveryTaskId,
  custodyToken,
  verifiedOffline = false,
  actorUserId,
  actorRole,
  occurredAt = null,
  now = new Date()
}) {
  assertBefore8PmDeliveryCutoff(now);
  const ts = nowIso(now);
  const eventTime = occurredAt ? new Date(occurredAt) : now;

  return withTx(db, async (tx) => {
    const task = await tx.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [deliveryTaskId]);
    if (!task) throw new DomainError('Delivery task not found', 404);

    const reservation = await tx.queryOne('SELECT * FROM reservations WHERE id = ?', [task.reservation_id]);
    if (!reservation || !['RESERVED', 'CONFIRMED'].includes(reservation.status)) {
      throw new DomainError(`Reservation cannot be collected in status ${reservation?.status}`, 409, 'INVALID_RESERVATION_STATE');
    }

    const latestLease = await tx.queryOne(`
      SELECT * FROM custody_leases
      WHERE allocation_id = ?
      ORDER BY version DESC LIMIT 1
    `, [task.allocation_id]);

    if (custodyToken) {
      const check = verifyCustodyCode(custodyToken, {
        now: eventTime,
        minValidVersion: latestLease ? latestLease.version : 1
      });
      if (!check.valid) {
        throw new DomainError(check.reason, 400, 'INVALID_CUSTODY_CODE');
      }
      if (check.payload.allocationId !== task.allocation_id) {
        throw new DomainError('Custody code does not match this allocation', 400, 'ALLOCATION_MISMATCH');
      }
      if (latestLease && (latestLease.status === 'REVOKED' || latestLease.status === 'SUPERSEDED')) {
        throw new DomainError(`Custody code is ${latestLease.status}`, 409, 'CUSTODY_CODE_REVOKED');
      }
    }

    const upd = await tx.execute(`
      UPDATE food_batches
      SET reserved_qty = reserved_qty - ?,
          in_transit_qty = in_transit_qty + ?
      WHERE id = ? AND reserved_qty >= ?
    `, [reservation.approved_qty, reservation.approved_qty, task.batch_id, reservation.approved_qty]);

    if (upd.changes !== 1) {
      throw new DomainError('Failed to move reserved stock to in-transit', 409);
    }

    const batchAfter = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [task.batch_id]);
    await tx.execute("UPDATE reservations SET status = 'COLLECTED', updated_at = ? WHERE id = ?", [ts, reservation.id]);
    await tx.execute("UPDATE delivery_tasks SET status = 'COLLECTED', collected_at = ? WHERE id = ?", [eventTime.toISOString(), deliveryTaskId]);
    if (latestLease) {
      await tx.execute("UPDATE custody_leases SET status = 'USED' WHERE id = ?", [latestLease.id]);
    }

    await tx.execute(`
      INSERT INTO handover_events (
        id, delivery_task_id, allocation_id, batch_id, custody_lease_id, event_type,
        verified_offline, qty, shortfall_qty, signed_proof, recorded_by, occurred_at, synced_at
      ) VALUES (?, ?, ?, ?, ?, 'COLLECTION', ?, ?, 0, ?, ?, ?, ?)
    `, [
      crypto.randomUUID(), deliveryTaskId, task.allocation_id, task.batch_id,
      latestLease ? latestLease.id : null, verifiedOffline ? 1 : 0, reservation.approved_qty,
      custodyToken || 'ONLINE_CONFIRM', actorUserId, eventTime.toISOString(), ts
    ]);

    await insertLedgerEntry(tx, {
      batchId: task.batch_id,
      reservationId: reservation.id,
      donorOrgId: task.donor_org_id,
      ngoOrgId: task.ngo_org_id,
      eventType: 'COLLECTION_CONFIRMED',
      qty: reservation.approved_qty,
      batchAfter,
      actorUserId,
      actorRole,
      reason: verifiedOffline ? 'Collected with offline-verified signed custody code' : 'Collected and verified online',
      deliveryTaskId,
      createdAt: ts
    });

    return {
      deliveryTask: await tx.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [deliveryTaskId]),
      reservation: await tx.queryOne('SELECT * FROM reservations WHERE id = ?', [reservation.id]),
      batch: batchAfter
    };
  });
}

export async function confirmNgoHandover(db, {
  deliveryTaskId,
  receivedQty,
  shortfallReason = '',
  actorUserId,
  actorRole,
  now = new Date()
}) {
  assertBefore8PmDeliveryCutoff(now);
  const ts = nowIso(now);
  const recQty = Number(receivedQty);

  return withTx(db, async (tx) => {
    const task = await tx.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [deliveryTaskId]);
    if (!task) throw new DomainError('Delivery task not found', 404);
    if (!['COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'DELAYED'].includes(task.status)) {
      throw new DomainError(`Cannot confirm handover when task is ${task.status}`, 409);
    }

    const allocation = await tx.queryOne('SELECT * FROM food_allocations WHERE id = ?', [task.allocation_id]);
    if (!Number.isInteger(recQty) || recQty < 0 || recQty > allocation.allocated_qty) {
      throw new DomainError(`Received quantity must be between 0 and ${allocation.allocated_qty}`);
    }

    const shortfallQty = allocation.allocated_qty - recQty;
    if (shortfallQty > 0 && !shortfallReason.trim()) {
      throw new DomainError('A reason is required when received quantity is less than allocated quantity');
    }

    await tx.execute(`
      UPDATE food_batches
      SET in_transit_qty = in_transit_qty - ?,
          received_qty = received_qty + ?,
          lost_rejected_qty = lost_rejected_qty + ?
      WHERE id = ? AND in_transit_qty >= ?
    `, [allocation.allocated_qty, recQty, shortfallQty, task.batch_id, allocation.allocated_qty]);

    const batchAfter = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [task.batch_id]);
    const newStatus = computeBatchStatus(batchAfter);
    await tx.execute('UPDATE food_batches SET status = ? WHERE id = ?', [newStatus, task.batch_id]);
    batchAfter.status = newStatus;

    await tx.execute(`
      UPDATE food_allocations
      SET received_qty = ?, shortfall_qty = ?, shortfall_reason = ?, status = 'FULFILLED'
      WHERE id = ?
    `, [recQty, shortfallQty, shortfallReason || null, allocation.id]);

    await tx.execute("UPDATE reservations SET status = 'FULFILLED', updated_at = ? WHERE id = ?", [ts, task.reservation_id]);
    await tx.execute("UPDATE delivery_tasks SET status = 'HANDED_OVER', delivered_at = ? WHERE id = ?", [ts, deliveryTaskId]);
    if (task.volunteer_id) {
      await tx.execute("UPDATE volunteers SET availability = 'available' WHERE id = ?", [task.volunteer_id]);
    }

    await tx.execute(`
      INSERT INTO handover_events (
        id, delivery_task_id, allocation_id, batch_id, custody_lease_id, event_type,
        verified_offline, qty, shortfall_qty, shortfall_reason, signed_proof, recorded_by, occurred_at, synced_at
      ) VALUES (?, ?, ?, ?, NULL, 'NGO_RECEIPT', 0, ?, ?, ?, 'NGO_CONFIRMED', ?, ?, ?)
    `, [
      crypto.randomUUID(), deliveryTaskId, allocation.id, task.batch_id,
      recQty, shortfallQty, shortfallReason || null, actorUserId, ts, ts
    ]);

    await insertLedgerEntry(tx, {
      batchId: task.batch_id,
      reservationId: task.reservation_id,
      donorOrgId: task.donor_org_id,
      ngoOrgId: task.ngo_org_id,
      eventType: shortfallQty > 0 ? 'HANDOVER_WITH_SHORTFALL' : 'HANDOVER_CONFIRMED',
      qty: allocation.allocated_qty,
      batchAfter,
      actorUserId,
      actorRole,
      reason: shortfallQty > 0
        ? `NGO received ${recQty}, shortfall ${shortfallQty} (${shortfallReason})`
        : `NGO confirmed receipt of ${recQty}`,
      deliveryTaskId,
      createdAt: ts
    });

    return {
      allocation: await tx.queryOne('SELECT * FROM food_allocations WHERE id = ?', [allocation.id]),
      deliveryTask: await tx.queryOne('SELECT * FROM delivery_tasks WHERE id = ?', [deliveryTaskId]),
      batch: batchAfter
    };
  });
}

export async function closeBatch(db, { batchId, actorUserId, actorRole, reason = 'Batch closed', now = new Date() }) {
  const ts = nowIso(now);
  return withTx(db, async (tx) => {
    const batchBefore = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [batchId]);
    if (!batchBefore) throw new DomainError('Batch not found', 404);

    const uncollected = await tx.queryAll("SELECT * FROM reservations WHERE batch_id = ? AND status IN ('RESERVED', 'CONFIRMED')", [batchId]);
    let closedFromReserved = 0;
    for (const res of uncollected) {
      await tx.execute("UPDATE reservations SET status = 'CANCELLED', updated_at = ? WHERE id = ?", [ts, res.id]);
      await tx.execute("UPDATE food_allocations SET status = 'CANCELLED' WHERE reservation_id = ?", [res.id]);
      await tx.execute("UPDATE delivery_tasks SET status = 'CANCELLED' WHERE reservation_id = ?", [res.id]);
      await tx.execute("UPDATE custody_leases SET status = 'REVOKED', revocation_acked_at = ? WHERE reservation_id = ? AND status IN ('ACTIVE', 'REVOCATION_PENDING')", [ts, res.id]);
      closedFromReserved += res.approved_qty;
    }

    const totalClosing = batchBefore.available_qty + closedFromReserved;
    await tx.execute(`
      UPDATE food_batches
      SET available_qty = 0,
          reserved_qty = 0,
          closed_qty = closed_qty + ?,
          status = 'CLOSED'
      WHERE id = ?
    `, [totalClosing, batchId]);

    await tx.execute("UPDATE food_listings SET status = 'CLOSED' WHERE id = ?", [batchBefore.listing_id]);

    const batchAfter = await tx.queryOne('SELECT * FROM food_batches WHERE id = ?', [batchId]);
    if (totalClosing > 0) {
      const listing = await tx.queryOne('SELECT donor_org_id FROM food_listings WHERE id = ?', [batchBefore.listing_id]);
      await insertLedgerEntry(tx, {
        batchId,
        donorOrgId: listing.donor_org_id,
        eventType: 'BATCH_CLOSED',
        qty: totalClosing,
        batchAfter,
        actorUserId,
        actorRole,
        reason,
        createdAt: ts
      });
    }

    return batchAfter;
  });
}

export async function rebuildAndVerifyBatchBalances(db, batchId) {
  const batch = await db.queryOne('SELECT * FROM food_batches WHERE id = ?', [batchId]);
  if (!batch) throw new DomainError('Batch not found', 404);

  const entries = await db.queryAll('SELECT * FROM reservation_ledger WHERE batch_id = ? ORDER BY id ASC', [batchId]);
  if (entries.length === 0) {
    throw new DomainError('No ledger entries found for batch', 404);
  }

  let rebuilt = {
    listed_qty: 0,
    available_qty: 0,
    reserved_qty: 0,
    in_transit_qty: 0,
    received_qty: 0,
    lost_rejected_qty: 0,
    closed_qty: 0
  };

  for (const e of entries) {
    if (e.event_type === 'LISTING_CREATED') {
      rebuilt.listed_qty += Number(e.qty);
    } else if (e.event_type === 'LISTING_UPDATED') {
      rebuilt.listed_qty += Number(e.available_after) - rebuilt.available_qty;
    }
    const stepSum =
      Number(e.available_after) +
      Number(e.reserved_after) +
      Number(e.in_transit_after) +
      Number(e.received_after) +
      Number(e.lost_rejected_after) +
      Number(e.closed_after);
    if (stepSum !== rebuilt.listed_qty) {
      return {
        consistent: false,
        reason: `Conservation violated at ledger entry #${e.id} (${e.event_type}): sum=${stepSum} != listed=${rebuilt.listed_qty}`,
        batch,
        rebuilt
      };
    }
    rebuilt.available_qty = Number(e.available_after);
    rebuilt.reserved_qty = Number(e.reserved_after);
    rebuilt.in_transit_qty = Number(e.in_transit_after);
    rebuilt.received_qty = Number(e.received_after);
    rebuilt.lost_rejected_qty = Number(e.lost_rejected_after);
    rebuilt.closed_qty = Number(e.closed_after);
  }

  const matchesStored =
    rebuilt.listed_qty === Number(batch.listed_qty) &&
    rebuilt.available_qty === Number(batch.available_qty) &&
    rebuilt.reserved_qty === Number(batch.reserved_qty) &&
    rebuilt.in_transit_qty === Number(batch.in_transit_qty) &&
    rebuilt.received_qty === Number(batch.received_qty) &&
    rebuilt.lost_rejected_qty === Number(batch.lost_rejected_qty) &&
    rebuilt.closed_qty === Number(batch.closed_qty);

  const totalAccounted =
    Number(batch.available_qty) +
    Number(batch.reserved_qty) +
    Number(batch.in_transit_qty) +
    Number(batch.received_qty) +
    Number(batch.lost_rejected_qty) +
    Number(batch.closed_qty);

  return {
    consistent: matchesStored && totalAccounted === Number(batch.listed_qty),
    matchesStored,
    conservationHolds: totalAccounted === Number(batch.listed_qty),
    batch,
    rebuilt,
    ledgerCount: entries.length
  };
}
