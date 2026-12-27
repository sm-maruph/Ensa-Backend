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
  const files = (await readdir('db')).filter(n => /^\d+\.sql$/.test(n))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  if (!files.length) throw Error('No numbered SQL migrations found');
  const { rows } = await c.query('SELECT name, checksum FROM ensa.migrations');
  const applied = new Map(rows.map(row => [row.name, row.checksum]));
  for (const name of applied.keys()) {
    if (!files.includes(name)) throw Error('Missing applied migration: ' + name);
  }
  const pending = [];
  for (const [index, name] of files.entries()) {
    const expected = String(index + 1).padStart(3, '0') + '.sql';
    if (name !== expected) throw Error('Expected ' + expected + ', found ' + name);
    const sql = await readFile('db/' + name, 'utf8'),
      hash = createHash('sha256').update(sql).digest('hex');
    if (!sql.trim()) throw Error('Empty migration: ' + name);
    if (applied.has(name)) {
      if (pending.length) throw Error('Missing migration in database history before ' + name);
      if (applied.get(name) !== hash) throw Error('Applied migration changed: ' + name);
      continue;
    }
    pending.push({ name, sql, hash });
  }
  for (const { name, sql, hash } of pending) {
    await c.query(sql);
    await c.query('INSERT INTO ensa.migrations(name,checksum) VALUES($1,$2)', [name, hash]);
  }
  await c.query('COMMIT');
  for (const { name } of pending) console.log('Applied', name);
  if (!pending.length) console.log('Database is up to date. No pending migrations.');
} catch (error) {
  await c.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await c.end();
}
