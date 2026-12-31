import 'dotenv/config';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPostgresAdapter } from './postgres.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../data');
const DB_PATH = process.env.RESQFOOD_DB_PATH || path.join(DATA_DIR, 'resqfood.sqlite');

export async function createDatabase(options = {}) {
  const forceSqlitePath = typeof options === 'string' ? options : options.sqlitePath;
  const connStr = forceSqlitePath ? null : process.env.DATABASE_URL;

  if (connStr) {
    const pgDb = await createPostgresAdapter(connStr);
    console.log('ResQFood connected to PostgreSQL database');
    return pgDb;
  }

  const dbPath = forceSqlitePath || DB_PATH;
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  initSqliteSchema(sqlite);

  if (dbPath !== ':memory:') {
    console.log(`DATABASE_URL not set; using local SQLite fallback at ${dbPath}`);
  }

  let txChain = Promise.resolve();

  const runner = {
    dialect: 'sqlite',
    async queryOne(sql, params = []) {
      return sqlite.prepare(sql).get(...params);
    },
    async queryAll(sql, params = []) {
      return sqlite.prepare(sql).all(...params);
    },
    async execute(sql, params = []) {
      const res = sqlite.prepare(sql).run(...params);
      return { changes: res.changes };
    },
    async withTx(fn) {
      const run = async () => {
        sqlite.exec('BEGIN IMMEDIATE;');
        try {
          const result = await fn(runner);
          sqlite.exec('COMMIT;');
          return result;
        } catch (err) {
          try {
            sqlite.exec('ROLLBACK;');
          } catch {
            // ignore
          }
          throw err;
        }
      };
      const p = txChain.then(run, run);
      txChain = p.catch(() => {});
      return p;
    },
    async close() {
      sqlite.close();
    }
  };

  return runner;
}

export function initSqliteSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('donor', 'ngo', 'volunteer', 'admin')),
      phone TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'pending')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS organisations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      org_type TEXT NOT NULL CHECK (org_type IN ('donor', 'ngo')),
      donor_type TEXT DEFAULT 'restaurant' CHECK (donor_type IN ('restaurant', 'public')),
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT 'Salem',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      capacity_meals INTEGER NOT NULL DEFAULT 100,
      accepted_categories TEXT NOT NULL DEFAULT '["Cooked Meals","Bakery","Produce","Packaged","Dairy"]',
      contact_person TEXT,
      contact_phone TEXT,
      fssai_reg TEXT,
      verified INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volunteers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      vehicle_type TEXT NOT NULL DEFAULT 'Two-Wheeler',
      capacity_meals INTEGER NOT NULL DEFAULT 80,
      city TEXT NOT NULL DEFAULT 'Salem',
      lat REAL NOT NULL DEFAULT 11.6643,
      lng REAL NOT NULL DEFAULT 78.1460,
      availability TEXT NOT NULL DEFAULT 'available' CHECK (availability IN ('available', 'on_task', 'offline')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS food_listings (
      id TEXT PRIMARY KEY,
      donor_org_id TEXT NOT NULL REFERENCES organisations(id),
      created_by TEXT NOT NULL REFERENCES users(id),
      food_name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'meals',
      is_free INTEGER NOT NULL DEFAULT 1,
      original_price REAL NOT NULL DEFAULT 0,
      discounted_price REAL NOT NULL DEFAULT 0,
      description TEXT,
      allergens TEXT DEFAULT 'None declared',
      storage_notes TEXT DEFAULT 'Keep covered at ambient/chilled temp',
      transport_notes TEXT DEFAULT 'Insulated container recommended',
      prepared_at TEXT NOT NULL,
      consume_by TEXT NOT NULL,
      pickup_start TEXT NOT NULL,
      pickup_end TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT 'Salem',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS food_batches (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL REFERENCES food_listings(id),
      batch_code TEXT UNIQUE NOT NULL,
      listed_qty INTEGER NOT NULL CHECK (listed_qty > 0),
      available_qty INTEGER NOT NULL CHECK (available_qty >= 0),
      reserved_qty INTEGER NOT NULL CHECK (reserved_qty >= 0),
      in_transit_qty INTEGER NOT NULL CHECK (in_transit_qty >= 0),
      received_qty INTEGER NOT NULL CHECK (received_qty >= 0),
      lost_rejected_qty INTEGER NOT NULL CHECK (lost_rejected_qty >= 0),
      closed_qty INTEGER NOT NULL CHECK (closed_qty >= 0),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PARTIALLY_ALLOCATED', 'FULLY_ALLOCATED', 'COMPLETED', 'CLOSED')),
      consume_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS food_evidence (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL REFERENCES food_listings(id),
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      evidence_type TEXT NOT NULL,
      label TEXT NOT NULL,
      url_or_data TEXT,
      source_classification TEXT NOT NULL DEFAULT 'donor-declared',
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS donation_requests (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      listing_id TEXT NOT NULL REFERENCES food_listings(id),
      ngo_org_id TEXT NOT NULL REFERENCES organisations(id),
      requested_by TEXT NOT NULL REFERENCES users(id),
      requested_qty INTEGER NOT NULL CHECK (requested_qty > 0),
      request_key TEXT UNIQUE NOT NULL,
      notes TEXT,
      match_score REAL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reservations (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES donation_requests(id),
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      ngo_org_id TEXT NOT NULL REFERENCES organisations(id),
      donor_org_id TEXT NOT NULL REFERENCES organisations(id),
      approved_qty INTEGER NOT NULL CHECK (approved_qty > 0),
      status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED', 'CONFIRMED', 'COLLECTED', 'FULFILLED', 'CANCELLED', 'EXPIRED')),
      lease_expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS food_allocations (
      id TEXT PRIMARY KEY,
      reservation_id TEXT NOT NULL REFERENCES reservations(id),
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      ngo_org_id TEXT NOT NULL REFERENCES organisations(id),
      allocated_qty INTEGER NOT NULL CHECK (allocated_qty > 0),
      received_qty INTEGER NOT NULL DEFAULT 0,
      shortfall_qty INTEGER NOT NULL DEFAULT 0,
      shortfall_reason TEXT,
      status TEXT NOT NULL DEFAULT 'ALLOCATED',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reservation_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      reservation_id TEXT,
      donor_org_id TEXT NOT NULL,
      ngo_org_id TEXT,
      event_type TEXT NOT NULL,
      qty INTEGER NOT NULL,
      available_after INTEGER NOT NULL,
      reserved_after INTEGER NOT NULL,
      in_transit_after INTEGER NOT NULL,
      received_after INTEGER NOT NULL,
      lost_rejected_after INTEGER NOT NULL,
      closed_after INTEGER NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      reason TEXT NOT NULL,
      delivery_task_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_tasks (
      id TEXT PRIMARY KEY,
      allocation_id TEXT NOT NULL REFERENCES food_allocations(id),
      reservation_id TEXT NOT NULL REFERENCES reservations(id),
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      donor_org_id TEXT NOT NULL REFERENCES organisations(id),
      ngo_org_id TEXT NOT NULL REFERENCES organisations(id),
      volunteer_id TEXT REFERENCES volunteers(id),
      status TEXT NOT NULL DEFAULT 'UNASSIGNED' CHECK (status IN ('UNASSIGNED', 'ASSIGNED', 'ACCEPTED', 'COLLECTED', 'IN_TRANSIT', 'ARRIVED', 'HANDED_OVER', 'DELAYED', 'FAILED', 'CANCELLED')),
      delay_reason TEXT,
      assigned_at TEXT,
      collected_at TEXT,
      delivered_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS location_events (
      id TEXT PRIMARY KEY,
      delivery_task_id TEXT NOT NULL REFERENCES delivery_tasks(id),
      volunteer_id TEXT NOT NULL REFERENCES volunteers(id),
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qr_codes (
      id TEXT PRIMARY KEY,
      code_type TEXT NOT NULL CHECK (code_type IN ('BATCH', 'ALLOCATION')),
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      allocation_id TEXT REFERENCES food_allocations(id),
      qr_payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custody_leases (
      id TEXT PRIMARY KEY,
      allocation_id TEXT NOT NULL REFERENCES food_allocations(id),
      reservation_id TEXT NOT NULL REFERENCES reservations(id),
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      volunteer_id TEXT NOT NULL REFERENCES volunteers(id),
      version INTEGER NOT NULL DEFAULT 1,
      qty INTEGER NOT NULL,
      lease_expires_at TEXT NOT NULL,
      custody_token TEXT NOT NULL,
      signature TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'USED', 'EXPIRED', 'REVOCATION_PENDING', 'REVOKED', 'SUPERSEDED')),
      revocation_acked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS handover_events (
      id TEXT PRIMARY KEY,
      delivery_task_id TEXT NOT NULL REFERENCES delivery_tasks(id),
      allocation_id TEXT NOT NULL REFERENCES food_allocations(id),
      batch_id TEXT NOT NULL REFERENCES food_batches(id),
      custody_lease_id TEXT REFERENCES custody_leases(id),
      event_type TEXT NOT NULL CHECK (event_type IN ('COLLECTION', 'NGO_RECEIPT')),
      verified_offline INTEGER NOT NULL DEFAULT 0,
      qty INTEGER NOT NULL,
      shortfall_qty INTEGER NOT NULL DEFAULT 0,
      shortfall_reason TEXT,
      signed_proof TEXT,
      recorded_by TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      role TEXT,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      related_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL
    );
  `);

  const orgCols = db.prepare('PRAGMA table_info(organisations)').all().map((c) => c.name);
  if (!orgCols.includes('donor_type')) {
    db.exec("ALTER TABLE organisations ADD COLUMN donor_type TEXT DEFAULT 'restaurant'");
  }
  const listCols = db.prepare('PRAGMA table_info(food_listings)').all().map((c) => c.name);
  if (!listCols.includes('is_free')) {
    db.exec('ALTER TABLE food_listings ADD COLUMN is_free INTEGER NOT NULL DEFAULT 1');
  }
  if (!listCols.includes('original_price')) {
    db.exec('ALTER TABLE food_listings ADD COLUMN original_price REAL NOT NULL DEFAULT 0');
  }
  if (!listCols.includes('discounted_price')) {
    db.exec('ALTER TABLE food_listings ADD COLUMN discounted_price REAL NOT NULL DEFAULT 0');
  }
}

let defaultDbPromise = null;
export async function getDb() {
  if (!defaultDbPromise) {
    defaultDbPromise = createDatabase();
  }
  return defaultDbPromise;
}
