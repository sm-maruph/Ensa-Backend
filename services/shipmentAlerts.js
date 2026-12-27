import { pool, one } from '../config/db.js';
import { definition } from '../config/modules.js';
import { check } from '../helpers/error.js';

// Keep only open HTTP requests here. The revision history stays in PostgreSQL.
const waiting = new Set();
export function shipmentChanged(key) {
  for (const watcher of waiting) {
    if (watcher.keys.includes(key)) watcher.finish(true);
  }
}

export async function watchShipments(req, res) {
  const { user } = req;
  check(['Management', 'Executive Director'].includes(user.role), 403, 'FORBIDDEN');
  const keys = ['orders', 'enquiries'].filter(key => {
    const def = definition(user, key);
    return def && !def.masked && ['view', 'comment', 'edit'].includes(def.level);
  });
  check(keys.length, 403, 'FORBIDDEN');
  const count = Number(req.query.count);
  check(Number.isSafeInteger(count) && count >= 0, 400, 'INVALID_COUNT');

  function cleanup() {
    clearTimeout(timer);
    waiting.delete(watcher);
  }
  function finish(changed) {
    cleanup();
    if (!res.destroyed && !res.headersSent) res.json({ data: { changed }, requestId: req.id });
  }
  const watcher = { keys, finish };
  const timer = setTimeout(() => finish(false), 15000);
  waiting.add(watcher);
  res.once('close', cleanup);
  try {
    // Catch changes made while disconnected or served by another API instance.
    const row = await one(pool,
      'SELECT coalesce(sum(jsonb_array_length(revisions)),0) AS count FROM records WHERE NOT archived AND module=ANY($1::text[])',
      [keys],
    );
    if (Number(row.count) !== count) finish(true);
  } catch (error) {
    cleanup();
    if (!res.headersSent) throw error;
  }
}
