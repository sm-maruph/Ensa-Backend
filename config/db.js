import pg from 'pg';
import { z } from 'zod';
const databaseUrl = z.url().parse(process.env.DATABASE_URL);
if (new URL(databaseUrl).username !== 'ensa_backend') throw Error('DATABASE_URL must use ensa_backend');
export const pool = new pg.Pool({
  connectionString: databaseUrl,
  max: 12,
  connectionTimeoutMillis: 4000,
  idleTimeoutMillis: 15000,
  statement_timeout: 8000,
  idle_in_transaction_session_timeout: 12000,
  options: '-c timezone=UTC -c search_path=ensa,pg_catalog',
});
pool.on('error', (err) => console.error('Database pool error', err.code));
export async function tx(work) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const result = await work(c);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
export async function one(db, sql, args) {
  return (await db.query(sql, args)).rows[0];
}
