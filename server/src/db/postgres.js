import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL_PATH = path.resolve(__dirname, '../../schema.postgres.sql');

/**
 * Converts `?` SQLite-style placeholders to PostgreSQL `$1, $2, ...`
 * while ignoring `?` inside single-quoted string literals.
 */
export function convertPlaceholders(sql) {
  let idx = 0;
  let out = '';
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx++;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

export async function createPostgresAdapter(connectionString) {
  const useSsl =
    process.env.DATABASE_SSL === 'true' ||
    (connectionString && !connectionString.includes('localhost') && !connectionString.includes('127.0.0.1'));

  const pool = new Pool({
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: false } : false
  });

  const schemaSql = fs.readFileSync(SCHEMA_SQL_PATH, 'utf8');
  await pool.query(schemaSql);

  const makeRunner = (client) => ({
    dialect: 'postgres',
    async queryOne(sql, params = []) {
      const res = await client.query(convertPlaceholders(sql), params);
      return res.rows[0] || undefined;
    },
    async queryAll(sql, params = []) {
      const res = await client.query(convertPlaceholders(sql), params);
      return res.rows;
    },
    async execute(sql, params = []) {
      const res = await client.query(convertPlaceholders(sql), params);
      return { changes: res.rowCount || 0 };
    },
    async close() {
      await pool.end();
    }
  });

  const rootRunner = makeRunner(pool);
  rootRunner.withTx = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const txRunner = makeRunner(client);
      const result = await fn(txRunner);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback errors
      }
      throw err;
    } finally {
      client.release();
    }
  };

  return rootRunner;
}
