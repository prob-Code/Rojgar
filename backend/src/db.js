'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({
  connectionString: config.databaseUrl,
  max: config.dbPoolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  statement_timeout: 15_000,
});

pool.on('error', (error) => {
  console.error('Postgres pool error', error.message);
});

async function query(text, params) {
  return pool.query(text, params);
}

// Read replicas: feed/catalog/list reads may use replicas; writes,
// transactions, auth, gig detail, and payments always use the primary
// (read-your-writes and money correctness). Falls back to primary.
const readPools = config.databaseReadUrls.map((connectionString) => {
  const readPool = new Pool({
    connectionString,
    max: config.dbPoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
  });
  readPool.on('error', (error) => console.error('Postgres read replica pool error', error.message));
  return readPool;
});
let readIndex = 0;

async function readQuery(text, params) {
  if (!readPools.length) return pool.query(text, params);
  const readPool = readPools[readIndex % readPools.length];
  readIndex += 1;
  try {
    return await readPool.query(text, params);
  } catch (error) {
    console.error('Read replica query failed, falling back to primary', error.message);
    return pool.query(text, params);
  }
}

async function closePools() {
  await Promise.allSettled([pool.end(), ...readPools.map((p) => p.end())]);
}

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function migrate() {
  // Two API copies start together behind the load balancer: serialize
  // migrations with a Postgres advisory lock so they cannot race.
  const lockClient = await pool.connect();
  try {
    await lockClient.query('SELECT pg_advisory_lock(727272)');
    await migrateLocked();
  } finally {
    await lockClient.query('SELECT pg_advisory_unlock(727272)').catch(() => {});
    lockClient.release();
  }
}

async function migrateLocked() {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  const dir = path.join(__dirname, '..', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const done = await pool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
    if (done.rowCount) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    await tx(async (client) => {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
    console.log(`Applied migration ${file}`);
  }
}

async function ping() {
  await pool.query('SELECT 1');
  return true;
}

module.exports = { pool, query, readQuery, tx, migrate, ping, closePools };
