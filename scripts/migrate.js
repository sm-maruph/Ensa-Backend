import pg from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
if (!process.env.MIGRATION_DATABASE_URL) throw Error('Missing MIGRATION_DATABASE_URL');
if (new URL(process.env.MIGRATION_DATABASE_URL).username !== 'ensa_migration')
  throw Error('Migrations require ensa_migration');
const c = new pg.Client({
  connectionString: process.env.MIGRATION_DATABASE_URL,
  connectionTimeoutMillis: 5000,
});
await c.connect();
try {
  await c.query(
    "BEGIN; SET LOCAL lock_timeout='10s'; SELECT pg_advisory_xact_lock(1726345); CREATE TABLE IF NOT EXISTS ensa.migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now()); REVOKE ALL ON ensa.migrations FROM ensa_backend",
  );
  for (const name of (await readdir('db')).filter((n) => /^\d+\.sql$/.test(n)).sort()) {
    const sql = await readFile('db/' + name, 'utf8'),
      hash = createHash('sha256').update(sql).digest('hex');
    const {
      rows: [old],
    } = await c.query('SELECT checksum FROM ensa.migrations WHERE name=$1', [name]);
    if (old && old.checksum !== hash) throw Error('Applied migration changed: ' + name);
    if (old) continue;
    await c.query(sql);
    await c.query('INSERT INTO ensa.migrations(name,checksum) VALUES($1,$2)', [name, hash]);
    console.log('Applied', name);
  }
  await c.query('COMMIT');
} finally {
  await c.end();
}
