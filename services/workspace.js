import { pool, one } from '../config/db.js';
import { modules, metrics, access, entryPoints, optionFields } from '../config/modules.js';
import { get, scope, summary, project } from '../models/records.js';
import { check } from '../helpers/error.js';
const registers = (user) => modules(user).filter((d) => d.prefix && d.key !== 'users');
export function workspace(user) {
  const views = modules(user);
  return {
    user,
    access: user.permissions ?? access[user.role],
    metrics: metrics[user.role],
    catalog: Object.fromEntries(views.map((d) => [d.key, d])),
    actions: Object.fromEntries(
      views.filter((d) => d.level === 'edit').map((d) => [d.key, entryPoints[d.key] ?? []]),
    ),
    optionFields,
  };
}
export async function dashboard(user) {
  return summary(user, registers(user));
}
export async function alerts(user, { limit, offset }) {
  const defs = registers(user);
  if(!defs.length)return {items:[],hasMore:false};
  const args = [user.id];
  const sql = defs
    .map((def, i) => {
      const { where } = scope(user, def, {}, args);
      return (
        '(SELECT ' +
        i +
        ' AS idx,r.id,r.status,r.fields,r.due,r.version FROM records r WHERE ' +
        where +
        " AND r.due BETWEEN (now() AT TIME ZONE 'Asia/Dhaka')::date-30 AND (now() AT TIME ZONE 'Asia/Dhaka')::date+30 AND r.status NOT IN ('Completed','Cancelled','Paid','Delivered','Approved','Declined','Inactive','Checked out','Passed') ORDER BY due,id LIMIT " +
        (limit + offset + 1) +
        ')'
      );
    })
    .join(' UNION ALL ');
  const rows = (
    await pool.query(
      'SELECT t.idx,t.id,t.status,t.fields,t.due::text,t.version,(a.seen_at IS NOT NULL) AS seen FROM (' +
        sql +
        ') t LEFT JOIN alert_reads a ON a.account=$1 AND a.record=t.id AND a.version=t.version ORDER BY t.due,t.id LIMIT ' +
        (limit + 1) +
        ' OFFSET ' +
        offset,
      args,
    )
  ).rows;
  return {
    items: rows
      .slice(0, limit)
      .map((r) => ({ module: defs[r.idx].key, seen: r.seen, ...project(r, defs[r.idx]) })),
    hasMore: rows.length > limit,
  };
}
export async function markSeen(user, def, id) {
  const row = await get(pool, user, def, id);
  await pool.query(
    'INSERT INTO alert_reads(account,record,version) VALUES($1,$2,$3) ON CONFLICT(account,record) DO UPDATE SET version=greatest(alert_reads.version,excluded.version), seen_at=now()',
    [user.id, id, row.version],
  );
  return { id, seen: true };
}
export async function activity(user, { limit, offset }) {
  check((user.permissions ?? access[user.role]).activity, 403, 'FORBIDDEN');
  return (
    await pool.query(
      'SELECT e.seq,e.action,e.role,e.target,e.module,e.at AS date,a.name AS actor FROM events e JOIN accounts a ON a.id=e.actor WHERE e.module=ANY($1::text[]) ORDER BY seq DESC LIMIT $2 OFFSET $3',
      [modules(user).map((d) => d.module), limit, offset],
    )
  ).rows;
}
