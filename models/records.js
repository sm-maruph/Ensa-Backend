import { pool, one } from '../config/db.js';
import { check } from '../helpers/error.js';
// Apply row visibility in SQL before counts, filtering or pagination.
export function scope(user, def, filter = {}, args = []) {
  function bind(value) {
    args.push(value);
    return '$' + args.length;
  }
  const clauses = ['NOT r.archived', 'r.module=' + bind(def.module)];
  if (user.role === 'Buyer') {
    const buyer = bind(user.buyer);
    clauses.push(
      "r.fields->>'Buyer'=" + buyer,
      "(r.parent IS NULL OR EXISTS (SELECT 1 FROM records p WHERE p.id=r.parent AND NOT p.archived AND p.fields->>'Buyer'=" +
        buyer +
        '))',
    );
  }
  if (user.role === 'QC' && def.module === 'qcPlans')
    clauses.push("r.fields->>'inspector'=" + bind(user.id));
  else if (user.role === 'QC' && ['factoryVisits', 'punches'].includes(def.module))
    clauses.push('r.owner_id=' + bind(user.id));
  else if (['QC', 'Merchandising'].includes(user.role) && def.module !== 'qualitySettings') {
    clauses.push(
      'EXISTS (SELECT 1 FROM assignments a WHERE a.account=' +
        bind(user.id) +
        ' AND a.record=coalesce(r.parent,r.id))',
    );
  }
  if (filter.id) clauses.push('r.id=' + bind(filter.id));
  if (filter.status) clauses.push('r.status=' + bind(filter.status));
  if (filter.from) clauses.push('r.due>=' + bind(filter.from));
  if (filter.to) clauses.push('r.due<=' + bind(filter.to));
  if (filter.q) {
    const q = bind(filter.q);
    const visible = def.masked
      ? 'ARRAY(SELECT r.fields->>f FROM unnest(' + bind(def.fields) + '::text[]) f)::text'
      : 'r.fields::text';
    clauses.push("strpos(lower(r.id||' '||" + visible + '),lower(' + q + '))>0');
  }
  return { where: clauses.join(' AND '), args, bind };
}
export function project(row, def) {
  const values = def.masked
    ? Object.fromEntries(
        def.fields.filter((k) => Object.hasOwn(row.fields, k)).map((k) => [k, row.fields[k]]),
      )
    : row.fields;
  return {
    id: row.id,
    status: row.status,
    due: row.due ?? '',
    values,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
const cols =
  'r.id,r.status,r.due::text,r.fields,r.version,r.created_at,r.updated_at,r.parent,r.owner_id,r.workflow,r.quotes,r.revisions,r.submissions';
export async function get(db, user, def, id, lock = false) {
  const { where, args } = scope(user, def, { id });
  return check(
    await one(
      db,
      'SELECT ' + cols + ' FROM records r WHERE ' + where + (lock ? ' FOR UPDATE' : ''),
      args,
    ),
  );
}
export async function list(user, def, filter) {
  const { where, args, bind } = scope(user, def, filter);
  const rows = (
    await pool.query(
      'SELECT ' +
        cols +
        ' FROM records r WHERE ' +
        where +
        ' ORDER BY r.updated_at DESC,r.id DESC LIMIT ' +
        bind(filter.limit + 1) +
        ' OFFSET ' +
        bind(filter.offset),
      args,
    )
  ).rows;
  return {
    items: rows.slice(0, filter.limit).map((r) => project(r, def)),
    hasMore: rows.length > filter.limit,
    offset: filter.offset,
  };
}
// One round trip for the full dashboard. Reuse the same ACLs as list and detail.
export async function summary(user, defs) {
  if(!defs.length)return {};
  const args = [];
  const result = Object.fromEntries(defs.map(({ key }) => [key, { total: 0, statuses: [] }]));
  const sql = defs
    .map((def, i) => {
      const { where } = scope(user, def, {}, args);
      return (
        'SELECT ' +
        i +
        " AS idx,status,count(*)::int AS count,count(*) FILTER(WHERE due < (now() AT TIME ZONE 'Asia/Dhaka')::date)::int AS past_due FROM records r WHERE " +
        where +
        ' GROUP BY status'
      );
    })
    .join(' UNION ALL ');
  if (sql)
    for (const { idx, ...row } of (await pool.query(sql, args)).rows) {
      const group = result[defs[idx].key];
      group.total += row.count;
      group.statuses.push(row);
    }
  return result;
}
async function nextEnquiryId(db) {
  const { month } = await one(db, "SELECT to_char(now() AT TIME ZONE 'Asia/Dhaka', 'YYYYMM') AS month");
  // Hold the month lock through insertion, including archived IDs in the sequence.
  await db.query('SELECT pg_advisory_xact_lock(454, $1::int)', [month]);
  const { serial } = await one(db,
    "SELECT coalesce(max(substr(id,7)::bigint),0)+1 AS serial FROM records WHERE module='enquiries' AND id ~ ('^' || $1::text || '[0-9]+$')",
    [month],
  );
  return month + String(serial).padStart(2, '0');
}

export async function persist(db, data) {
  const enquiry = data.module === 'enquiries';
  const args = [data.id, data.status, data.due, data.fields, data.parent];
  const sql = data.id
    ? 'UPDATE records SET status=$2,due=$3,fields=$4,parent=$5,updated_at=now(),version=version+1 WHERE id=$1'
    : `INSERT INTO records(id,status,due,fields,parent,module,owner_id) VALUES(${enquiry ? "$1" : "$1::text||'-'||nextval('record_numbers')"},$2,$3,$4,$5,$6,$7)`;
  if (!data.id) {
    args[0] = enquiry ? await nextEnquiryId(db) : data.prefix;
    args.push(data.module, data.user);
  }
  const row = await one(
    db,
    sql + ' RETURNING id,status,due::text,fields,version,created_at,updated_at',
    args,
  );
  if (['orders', 'enquiries', 'fabrics'].includes(data.module)) {
    const { quotes, revisions, submissions } = data;
    await db.query('UPDATE records SET quotes=$2,revisions=$3,submissions=$4 WHERE id=$1', [
      row.id,
      ...[quotes, revisions, submissions].map((x) => JSON.stringify(x)),
    ]);
    Object.assign(row, { quotes, revisions, submissions });
  }
  return row;
}
