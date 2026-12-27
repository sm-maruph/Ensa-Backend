import { pool, one, tx } from '../config/db.js';
import { shipmentChanged } from './shipmentAlerts.js';
import { workflow } from '../validators/workflows.js';
import { parseRecord } from '../validators/input.js';
import { check } from '../helpers/error.js';
import { get, project, persist } from '../models/records.js';
import { audit } from '../models/audit.js';
import { definition } from '../config/modules.js';
export async function importEmployees(user, entries) {
  check(user.permissions.employees === 'edit', 403, 'FORBIDDEN');
  check(Array.isArray(entries) && entries.length > 0 && entries.length <= 500, 422, 'INVALID_BATCH');
  return tx(async (db) => {
    for (const values of entries)
      await save(
        user,
        definition(user, 'employees'),
        null,
        { values, status: values['Leave job date'] ? 'Inactive' : 'Active' },
        db,
      );
    return { count: entries.length };
  });
}
export async function save(user, def, id, body, connection) {
  const data = parseRecord(body, def, !!id);
  const key = def.module;
  const execute = connection ? (fn) => fn(connection) : tx;
  let changed = false;
  const saved = await execute(async (db) => {
    const old = id ? await get(db, user, def, id, true) : null;
    check(!old || data.version === old.version, 409, 'VERSION_CONFLICT');
    const fields = { ...old?.fields, ...data.values };
    const status = data.status ?? old?.status ?? def.statuses[0];
    const due = data.due === undefined ? old?.due : data.due || null;
    const first = def.fields[0];

    if (key === 'orders' && old && !['Management', 'Merchandising Manager'].includes(user.role)) {
      for (const field of ['QC officer', 'Merchandiser'])
        check(fields[field] === old.fields[field], 403, 'MANAGER_MUST_ASSIGN');
    }
    const parent = (key === 'qcPlans' ? fields.orderId : fields['Order reference']) || null;
    if (key === 'punches') check(!old, 403, 'IMMUTABLE_PUNCH');
    if (old && key === 'samples')
      check(fields.Buyer === old.fields.Buyer && parent === old.parent, 409, 'BUYER_LOCKED');
    if (key === 'orders')
      check(fields.Buyer?.trim() && !Object.hasOwn(fields, 'Order reference'), 422, 'BUYER_REQUIRED');
    if (['QC', 'Merchandising'].includes(user.role) && !['factoryVisits', 'punches'].includes(key)) {
      check(key !== 'orders' || id, 403, 'MANAGER_MUST_ASSIGN');
      if (key !== 'orders') check(parent, 422, 'ORDER_REQUIRED');
    }
    if (parent) {
      const order = await get(db, user, { module: 'orders' }, parent, true);
      if (def.fields.includes('Buyer')) fields.Buyer = order.fields.Buyer;
      if (def.fields.includes('Style')) fields.Style = order.fields.Style;
    }
    check(typeof fields[first] === 'string' && fields[first].trim(), 422, 'PRIMARY_FIELD_REQUIRED');
    if (key === 'production' && fields['Inspection type'] && ['QC', 'QC Manager'].includes(user.role)) {
      const rule = await one(
        db,
        "SELECT fields->'Thresholds' AS limits FROM records WHERE module='qualitySettings' AND NOT archived AND status='Active' AND fields->>'Name'=$1",
        [fields.Buyer],
      );
      if (rule?.limits) {
        const limits = rule.limits;
        check(
          Number(fields['Inspected quantity']) === Number(limits.sample),
          422,
          'SAMPLE_SIZE_MISMATCH',
        );
        const keys = ['Critical', 'Major', 'Minor'];
        check(
          keys.every((k) => /^\d+$/.test(fields[k + ' defects'])),
          422,
          'DEFECT_COUNTS_REQUIRED',
        );
        fields['AQL result'] = keys.some((k) => Number(fields[k + ' defects']) > Number(limits[k]))
          ? 'Fail'
          : 'Pass';
      }
    }
    if (key === 'qualitySettings') {
      check(
        ['Critical', 'Major', 'Minor', 'sample'].every((k) => /^\d+$/.test(fields.Thresholds?.[k])) &&
          Number(fields.Thresholds.sample) > 0,
        422,
        'INVALID_LIMITS',
      );
    }
    if (old && key === 'orders' && old.fields.Buyer !== fields.Buyer) {
      check(false, 409, 'BUYER_LOCKED');
    }
    if (key === 'orders' && old?.fields['Enquiry reference'])
      check(fields['Enquiry reference'] === old.fields['Enquiry reference'], 409, 'ENQUIRY_LOCKED');
    if (user.role === 'Accounts') {
      check(
        old &&
          Object.keys(data.values ?? {}).every((k) =>
            ['Payment received', 'Bank bill number', 'Remarks'].includes(k),
          ) &&
          data.due === undefined &&
          (!data.status || data.status === 'Paid'),
        403,
        'PAYMENT_ONLY',
      );
    }
    if (key === 'production' && user.role === 'QC Manager') {
      const allowed = [
        'Inspection type',
        'Inspected quantity',
        'Defects',
        'Major defects',
        'Minor defects',
        'Critical defects',
        'AQL result',
        'Offered quantity',
        'Measurement and workmanship',
        'Fabric and trims',
        'Packing, labeling and cartons',
        'Inspection result',
        'Remarks',
      ];
      check(
        old &&
          !data.status &&
          data.due === undefined &&
          Object.keys(data.values ?? {}).every((k) => allowed.includes(k)),
        403,
        'INSPECTION_ONLY',
      );
    }
    if (key === 'reception' && ['Executive Director', 'Merchandising Manager'].includes(user.role)) {
      check(
        old &&
          !data.status &&
          data.due === undefined &&
          Object.keys(data.values ?? {}).every((k) => k === 'Dispatch approval'),
        403,
        'APPROVAL_ONLY',
      );
    }
    if (
      key === 'reception' &&
      (fields['Dispatch approval'] || '') !== (old?.fields['Dispatch approval'] || '')
    ) {
      check(
        ['Management', 'Executive Director', 'Merchandising Manager'].includes(user.role),
        403,
        'APPROVER_REQUIRED',
      );
    }
    if (key === 'decisions' && user.role === 'Executive Director') {
      check(
        old &&
          old.fields['Primary approver'] === user.role &&
          old.status === 'Pending' &&
          ['Approved', 'Declined'].includes(status) &&
          !data.values &&
          data.due === undefined,
        403,
        'APPROVER_REQUIRED',
      );
    }
    if (key === 'qcPlans' && old && (old.workflow.punch || old.workflow.evidence))
      check(false, 409, 'PLAN_IN_PROGRESS');
    changed = !!old && ['orders', 'enquiries'].includes(key) && (old.due || null) !== (due || null);
    const extra = await workflow(db, key, fields, status, due, old, data, user, parent);
    const row = await persist(db, {
      ...extra,
      id,
      status,
      due,
      fields,
      parent,
      prefix: def.prefix,
      module: key,
      user: user.id,
    });
    if (key === 'production' && ['QC', 'QC Manager'].includes(user.role) && fields['Inspection type']) {
      check(user.role !== 'QC' || old?.workflow.review?.result !== 'Pass', 409, 'INSPECTION_APPROVED');
      const date = new Date().toISOString();
      const workflow = {
        submittedAt: date,
        submittedBy: user.role === 'QC' ? user.name : old?.workflow.submittedBy,
        review: { result: 'Pending review', date },
        planId: fields.planId,
      };
      await db.query('UPDATE records SET workflow=$1 WHERE id=$2', [workflow, row.id]);
    }
    if (key === 'qcPlans' && old) await db.query("UPDATE records SET workflow='{}' WHERE id=$1", [id]);
    if (data.assignees !== undefined) {
      check(
        key === 'orders' && ['Management', 'Merchandising Manager'].includes(user.role),
        403,
        'FORBIDDEN',
      );
      await db.query('DELETE FROM assignments WHERE record=$1', [row.id]);
      const result = await db.query(
        "INSERT INTO assignments SELECT $1,id FROM accounts WHERE active AND role IN ('QC','Merchandising') AND id=ANY($2::uuid[])",
        [row.id, data.assignees],
      );
      check(result.rowCount === data.assignees.length, 422, 'INVALID_ASSIGNMENT');
    }
    const changes = [];
    if (old) {
      const before = { ...old.fields, status: old.status, due: old.due };
      for (const [field, after] of Object.entries({ ...fields, status, due: row.due })) {
        if (JSON.stringify(before[field]) !== JSON.stringify(after))
          changes.push({ field, before: before[field], after });
      }
    }
    await audit(db, user, old ? 'update' : 'create', key, row.id, row.version, changes);
    if (key === 'enquiries' && status === 'Confirmed' && old?.status !== 'Confirmed') {
      const linked = await one(
        db,
        "SELECT id FROM records WHERE module='orders' AND NOT archived AND fields->>'Enquiry reference'=$1",
        [row.id],
      );
      if (!linked) {
        const orderDef = definition({ role: 'Management' }, 'orders');
        const values = Object.fromEntries(
          orderDef.fields.filter((k) => Object.hasOwn(fields, k)).map((k) => [k, fields[k]]),
        );
        values['Enquiry reference'] = row.id;
        await save(user, orderDef, null, { values, status: 'Sampling', due: due ?? null }, db);
      }
    }
    return project(row, def);
  });
  if (changed && !connection) shipmentChanged(key);
  return saved;
}
export async function previewRemoval(id) {
  return check(
    await one(pool, 'SELECT id,module,status,version FROM records WHERE id=$1 AND NOT archived', [id]),
  );
}
export async function archive(user, def, id, version, reason) {
  check(
    ['Management', 'Merchandising Manager', 'User Administrator'].includes(user.role),
    403,
    'FORBIDDEN',
  );
  return tx(async (db) => {
    if (def.module === 'reception' && user.role === 'Merchandising Manager')
      check(false, 403, 'APPROVAL_ONLY');
    const old = await get(db, user, def, id, true);
    check(old.version === version, 409, 'VERSION_CONFLICT');
    check(
      !(await one(
        db,
        "SELECT 1 FROM records WHERE (parent=$1 OR fields->>'Enquiry reference'=$1) AND NOT archived",
        [id],
      )),
      409,
      'LINKED_RECORDS',
    );
    await db.query('UPDATE records SET archived=true,version=version+1 WHERE id=$1', [id]);
    await audit(
      db,
      user,
      'archive',
      def.module,
      id,
      version + 1,
      reason ? [{ field: 'Reason', after: reason }] : [],
    );
    return { id, archived: true };
  });
}
export async function detail(user, def, id) {
  const row = await get(pool, user, def, id);
  const buyer = user.role === 'Buyer' ? user.buyer : def.masked ? row.fields.Buyer || '' : null;
  const history = def.masked
    ? []
    : (
        await pool.query(
          'SELECT e.action,e.role,e.changes,e.at AS date,a.name AS actor,e.version FROM events e JOIN accounts a ON a.id=e.actor WHERE target=$1 ORDER BY seq DESC LIMIT 100',
          [id],
        )
      ).rows;
  const comments =
    def.masked && !buyer
      ? []
      : (
          await pool.query(
            'SELECT c.id,a.name AS actor,c.body AS message,c.created_at AS date,c.resolved_at,c.audience FROM comments c JOIN accounts a ON a.id=c.author WHERE record=$1 AND ($2::text IS NULL OR audience=$2) ORDER BY c.created_at DESC LIMIT 100',
            [id, buyer],
          )
        ).rows;
  const files = def.masked
    ? []
    : (
        await pool.query(
          'SELECT id,mime,created_at FROM attachments WHERE record=$1 ORDER BY created_at DESC LIMIT 100',
          [id],
        )
      ).rows;
  const extra = def.masked
    ? {}
    : { quotes: row.quotes, shipmentRevisions: row.revisions, submissions: row.submissions };
  if (def.module === 'orders' && ['Management', 'Merchandising Manager'].includes(user.role)) {
    extra.assignees = (
      await pool.query('SELECT account FROM assignments WHERE record=$1', [id])
    ).rows.map((a) => a.account);
  }
  return { ...project(row, def), comments, history, files, ...extra };
}
export async function addComment(user, def, id, data) {
  return tx(async (db) => {
    const row = await get(db, user, def, id, true);
    const audience = user.role === 'Buyer' || def.masked || data.buyerVisible ? row.fields.Buyer : '';
    check(
      !data.buyerVisible || (['orders', 'samples'].includes(def.module) && audience),
      422,
      'BUYER_REQUIRED',
    );
    const result = await one(
      db,
      'INSERT INTO comments(record,author,body,audience) VALUES($1,$2,$3,$4) RETURNING id',
      [id, user.id, data.message, audience],
    );
    await audit(db, user, 'comment', def.module, id);
    return result;
  });
}
