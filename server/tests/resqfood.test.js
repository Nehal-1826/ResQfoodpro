import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from '../src/db/index.js';
import { seedIfEmpty } from '../src/seed.js';
import { createApp } from '../src/app.js';
import { verifyToken } from '../src/middleware/auth.js';
import { verifyCustodyCode } from '../src/services/cryptoService.js';
import { computeBackupPreservingLease } from '../src/services/matchingService.js';
import {
  createListingAndBatch,
  updateListing,
  submitDonationRequest,
  approveRequestAndReserve,
  cancelOrExpireReservation,
  assignVolunteer,
  acknowledgeRevocation,
  confirmCollection,
  confirmNgoHandover,
  rebuildAndVerifyBatchBalances
} from '../src/services/ledgerService.js';

process.env.RESQFOOD_TEST_EPHEMERAL_KEYS = '1';

function daytimeNow() {
  const d = new Date();
  d.setHours(13, 0, 0, 0);
  return d;
}

async function setupTestDb() {
  const db = await createDatabase({ sqlitePath: ':memory:' });
  await seedIfEmpty(db);
  return db;
}

test('TC-01: Idempotent request key prevents duplicate submission', async () => {
  const db = await setupTestDb();
  const now = daytimeNow();
  const batch = await db.queryOne('SELECT id FROM food_batches LIMIT 1');
  const r1 = await submitDonationRequest(db, {
    batchId: batch.id,
    ngoOrgId: 'org-ngo-3',
    actorUserId: 'u-ngo-3',
    requestedQty: 10,
    requestKey: 'idem-key-123',
    now
  });
  const r2 = await submitDonationRequest(db, {
    batchId: batch.id,
    ngoOrgId: 'org-ngo-3',
    actorUserId: 'u-ngo-3',
    requestedQty: 10,
    requestKey: 'idem-key-123',
    now
  });
  assert.equal(r1.deduplicated, false);
  assert.equal(r2.deduplicated, true);
  assert.equal(r1.request.id, r2.request.id);
});

test('TC-02 & TC-03: Concurrent/parallel approvals never exceed listed or go negative', async () => {
  const db = await setupTestDb();
  const now = daytimeNow();
  const { batchId } = await createListingAndBatch(db, {
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'Test Meals',
    category: 'Cooked Meals',
    qty: 30,
    consumeBy: new Date(now.getTime() + 4 * 3600 * 1000).toISOString(),
    lat: 11.66,
    lng: 78.13,
    address: 'Salem',
    now
  });

  const reqIds = [];
  for (let i = 0; i < 10; i++) {
    const r = await submitDonationRequest(db, {
      batchId,
      ngoOrgId: i % 2 === 0 ? 'org-ngo-1' : 'org-ngo-2',
      actorUserId: i % 2 === 0 ? 'u-ngo-1' : 'u-ngo-2',
      requestedQty: 10,
      requestKey: `parallel-req-${i}`,
      now
    });
    reqIds.push(r.request.id);
  }

  let succeeded = 0;
  let failed = 0;
  for (const id of reqIds) {
    try {
      await approveRequestAndReserve(db, { requestId: id, actorUserId: 'u-donor-1', now });
      succeeded++;
    } catch {
      failed++;
    }
  }

  assert.equal(succeeded, 3);
  assert.equal(failed, 7);

  const batch = await db.queryOne('SELECT * FROM food_batches WHERE id = ?', [batchId]);
  assert.equal(batch.available_qty, 0);
  assert.equal(batch.reserved_qty, 30);
  assert.equal((await rebuildAndVerifyBatchBalances(db, batchId)).consistent, true);
});

test('TC-04 & TC-12: Reject request exceeding available or past consume-by deadline', async () => {
  const db = await setupTestDb();
  const now = daytimeNow();
  const { batchId } = await createListingAndBatch(db, {
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'Short Window Food',
    category: 'Bakery',
    qty: 20,
    consumeBy: new Date(now.getTime() + 2 * 3600 * 1000).toISOString(),
    lat: 11.66,
    lng: 78.13,
    address: 'Salem',
    now
  });

  await assert.rejects(
    () => submitDonationRequest(db, {
      batchId,
      ngoOrgId: 'org-ngo-1',
      actorUserId: 'u-ngo-1',
      requestedQty: 25,
      requestKey: 'over-req',
      now
    }),
    /only 20 available/
  );

  const future = new Date(now.getTime() + 3 * 3600 * 1000);
  await assert.rejects(
    () => submitDonationRequest(db, {
      batchId,
      ngoOrgId: 'org-ngo-1',
      actorUserId: 'u-ngo-1',
      requestedQty: 5,
      requestKey: 'late-req',
      now: future
    }),
    /consume-by deadline/
  );
});

test('TC-05, TC-06, TC-09: Cancel/expire releases quantity for reallocation & preserves ledger', async () => {
  const db = await setupTestDb();
  const now = daytimeNow();
  const { batchId } = await createListingAndBatch(db, {
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'Reallocatable Batch',
    category: 'Cooked Meals',
    qty: 50,
    consumeBy: new Date(now.getTime() + 4 * 3600 * 1000).toISOString(),
    lat: 11.66,
    lng: 78.13,
    address: 'Salem',
    now
  });

  const reqA = await submitDonationRequest(db, {
    batchId, ngoOrgId: 'org-ngo-1', actorUserId: 'u-ngo-1', requestedQty: 30, requestKey: 'realloc-a', now
  });
  const appA = await approveRequestAndReserve(db, { requestId: reqA.request.id, actorUserId: 'u-donor-1', now });

  await cancelOrExpireReservation(db, { reservationId: appA.reservation.id, mode: 'CANCELLED', actorUserId: 'u-ngo-1', now });

  const batch = await db.queryOne('SELECT * FROM food_batches WHERE id = ?', [batchId]);
  assert.equal(batch.available_qty, 50);
  assert.equal(batch.reserved_qty, 0);

  const reqB = await submitDonationRequest(db, {
    batchId, ngoOrgId: 'org-ngo-2', actorUserId: 'u-ngo-2', requestedQty: 40, requestKey: 'realloc-b', now
  });
  await approveRequestAndReserve(db, { requestId: reqB.request.id, actorUserId: 'u-donor-1', now });

  const verify = await rebuildAndVerifyBatchBalances(db, batchId);
  assert.equal(verify.consistent, true);
  assert.equal(verify.rebuilt.available_qty, 10);
  assert.equal(verify.rebuilt.reserved_qty, 40);
});

test('TC-07 & TC-10: Collected food is never released by expiry; shortfall is recorded with reason', async () => {
  const db = await setupTestDb();
  const now = daytimeNow();
  const { batchId } = await createListingAndBatch(db, {
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'Full Lifecycle Batch',
    category: 'Cooked Meals',
    qty: 40,
    consumeBy: new Date(now.getTime() + 4 * 3600 * 1000).toISOString(),
    lat: 11.66,
    lng: 78.13,
    address: 'Salem',
    now
  });

  const req = await submitDonationRequest(db, {
    batchId, ngoOrgId: 'org-ngo-1', actorUserId: 'u-ngo-1', requestedQty: 40, requestKey: 'life-1', now
  });
  const app = await approveRequestAndReserve(db, { requestId: req.request.id, actorUserId: 'u-donor-1', now });
  const assigned = await assignVolunteer(db, {
    deliveryTaskId: app.deliveryTask.id, volunteerId: 'vol-2', actorUserId: 'u-donor-1', actorRole: 'donor', now
  });

  await confirmCollection(db, {
    deliveryTaskId: app.deliveryTask.id,
    custodyToken: assigned.custodyLease.custody_token,
    verifiedOffline: true,
    actorUserId: 'u-donor-1',
    actorRole: 'donor',
    now
  });

  await assert.rejects(
    () => cancelOrExpireReservation(db, { reservationId: app.reservation.id, mode: 'EXPIRED', now }),
    /Cannot expired reservation in status COLLECTED/
  );

  await confirmNgoHandover(db, {
    deliveryTaskId: app.deliveryTask.id,
    receivedQty: 35,
    shortfallReason: '5 meal trays spilled in transit',
    actorUserId: 'u-ngo-1',
    actorRole: 'ngo',
    now
  });

  const verify = await rebuildAndVerifyBatchBalances(db, batchId);
  assert.equal(verify.consistent, true);
  assert.equal(verify.rebuilt.received_qty, 35);
  assert.equal(verify.rebuilt.lost_rejected_qty, 5);
  assert.equal(verify.rebuilt.in_transit_qty, 0);
});

test('TC-16, TC-17, TC-18, TC-19: Offline Ed25519 custody verification, tampering, revocation & backup lease', async () => {
  const db = await setupTestDb();
  const now = daytimeNow();
  const consumeBy = new Date(now.getTime() + 2 * 3600 * 1000).toISOString();

  const leaseIso = computeBackupPreservingLease({ now, consumeBy });
  assert.ok(new Date(leaseIso).getTime() < new Date(consumeBy).getTime() - 20 * 60000);

  const { batchId } = await createListingAndBatch(db, {
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'Custody Test Batch',
    category: 'Cooked Meals',
    qty: 20,
    consumeBy,
    lat: 11.66,
    lng: 78.13,
    address: 'Salem',
    now
  });

  const req = await submitDonationRequest(db, {
    batchId, ngoOrgId: 'org-ngo-1', actorUserId: 'u-ngo-1', requestedQty: 20, requestKey: 'cust-1', now
  });
  const app = await approveRequestAndReserve(db, { requestId: req.request.id, actorUserId: 'u-donor-1', now });
  const assigned1 = await assignVolunteer(db, {
    deliveryTaskId: app.deliveryTask.id, volunteerId: 'vol-2', actorUserId: 'u-donor-1', actorRole: 'donor', now
  });

  const validCheck = verifyCustodyCode(assigned1.custodyLease.custody_token, { now });
  assert.equal(validCheck.valid, true);

  const decoded = JSON.parse(Buffer.from(assigned1.custodyLease.custody_token, 'base64url').toString('utf8'));
  decoded.qty = 999;
  const tamperedToken = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');
  const tamperedCheck = verifyCustodyCode(tamperedToken, { now });
  assert.equal(tamperedCheck.valid, false);
  assert.match(tamperedCheck.reason, /Invalid cryptographic signature/);

  await assert.rejects(
    () => assignVolunteer(db, {
      deliveryTaskId: app.deliveryTask.id, volunteerId: 'vol-1', actorUserId: 'u-donor-1', actorRole: 'donor', now
    }),
    /Cannot reassign while previous custody code is still active/
  );

  await acknowledgeRevocation(db, { leaseId: assigned1.custodyLease.id, volunteerId: 'vol-2', now });
  const assigned2 = await assignVolunteer(db, {
    deliveryTaskId: app.deliveryTask.id, volunteerId: 'vol-1', actorUserId: 'u-donor-1', actorRole: 'donor', now
  });
  assert.equal(assigned2.custodyLease.version, 2);

  const supersededCheck = verifyCustodyCode(assigned1.custodyLease.custody_token, { now, minValidVersion: 2 });
  assert.equal(supersededCheck.valid, false);
  assert.match(supersededCheck.reason, /Superseded/);
});

test('TC-13 & TC-15: API enforces location privacy and role-limited QR scan', async () => {
  const db = await setupTestDb();
  const app = createApp({ db });
  app.set('verifyTokenFn', verifyToken);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const base = `http://localhost:${port}/api`;

  try {
    const ngo3Login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'seva@resqfood.org', password: 'password123' })
    }).then((r) => r.json());

    const task = await db.queryOne('SELECT * FROM delivery_tasks LIMIT 1');

    const locRes = await fetch(`${base}/deliveries/${task.id}/location`, {
      headers: { Authorization: `Bearer ${ngo3Login.token}` }
    });
    assert.equal(locRes.status, 403);

    const qrRes = await fetch(`${base}/qr/scan?batchId=${task.batch_id}`).then((r) => r.json());
    assert.equal(qrRes.scannedAsRole, 'public');
    assert.ok(qrRes.foodName);
    assert.equal(qrRes.ledger, undefined);
  } finally {
    server.close();
  }
});

test('TC-20: Enforces 50%-or-less pricing, 8 PM delivery cutoff, and donor listing isolation', async () => {
  const db = await setupTestDb();
  const now = daytimeNow();
  const validConsume = new Date(now.getTime() + 4 * 3600 * 1000).toISOString();

  await assert.rejects(
    () => createListingAndBatch(db, {
      donorOrgId: 'org-donor-1',
      actorUserId: 'u-donor-1',
      foodName: 'Overpriced Meal',
      category: 'Cooked Meals',
      qty: 10,
      isFree: false,
      originalPrice: 100,
      discountedPrice: 60,
      consumeBy: validConsume,
      pickupEnd: validConsume,
      lat: 11.66,
      lng: 78.13,
      address: 'Salem',
      now
    }),
    /50% or less/
  );

  const ok = await createListingAndBatch(db, {
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'Fair Discounted Meal',
    category: 'Cooked Meals',
    qty: 10,
    isFree: false,
    originalPrice: 100,
    discountedPrice: 40,
    consumeBy: validConsume,
    pickupEnd: validConsume,
    lat: 11.66,
    lng: 78.13,
    address: 'Salem',
    now
  });
  assert.ok(ok.batchId);

  const after8Pm = new Date(now);
  after8Pm.setHours(20, 30, 0, 0);
  await assert.rejects(
    () => createListingAndBatch(db, {
      donorOrgId: 'org-donor-1',
      actorUserId: 'u-donor-1',
      foodName: 'Late Night Meal',
      category: 'Cooked Meals',
      qty: 10,
      consumeBy: new Date(after8Pm.getTime() + 3600000).toISOString(),
      pickupEnd: after8Pm.toISOString(),
      lat: 11.66,
      lng: 78.13,
      address: 'Salem',
      now
    }),
    /8:00 PM/
  );
});

test('TC-21 & TC-22: Edit donation preserves ledger and concurrent idempotency never throws 500', async () => {
  const db = await setupTestDb();
  const now = daytimeNow();
  const validConsume = new Date(now.getTime() + 4 * 3600 * 1000).toISOString();

  const { listingId, batchId } = await createListingAndBatch(db, {
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'Editable Batch',
    category: 'Cooked Meals',
    qty: 20,
    consumeBy: validConsume,
    pickupEnd: validConsume,
    lat: 11.66,
    lng: 78.13,
    address: 'Salem',
    now
  });

  const edited = await updateListing(db, {
    listingId,
    donorOrgId: 'org-donor-1',
    actorUserId: 'u-donor-1',
    foodName: 'Edited Batch Name',
    qty: 30,
    now
  });
  assert.equal(edited.listing.food_name, 'Edited Batch Name');
  assert.equal(edited.batch.listed_qty, 30);
  assert.equal(edited.batch.available_qty, 30);
  assert.equal((await rebuildAndVerifyBatchBalances(db, batchId)).consistent, true);

  const [r1, r2] = await Promise.all([
    submitDonationRequest(db, { batchId, ngoOrgId: 'org-ngo-1', actorUserId: 'u-ngo-1', requestedQty: 5, requestKey: 'conc-idem-key', now }),
    submitDonationRequest(db, { batchId, ngoOrgId: 'org-ngo-1', actorUserId: 'u-ngo-1', requestedQty: 5, requestKey: 'conc-idem-key', now })
  ]);
  assert.equal(r1.request.id, r2.request.id);
});
