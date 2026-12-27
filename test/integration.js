import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
for (const key of ['DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
  const url = new URL(process.env[key]);
  assert.equal(url.host, '127.0.0.1:55438');
  assert.equal(url.pathname, '/ensa_dev');
  url.pathname = '/ensa_test';
  process.env[key] = url.toString();
}
process.env.NODE_ENV = 'test';
await import('../scripts/migrate.js');
const { pool } = await import('../config/db.js');
const { createUser } = await import('../services/accounts.js');
const { default: app } = await import('../app.js');
const { default: pg } = await import('pg');
const c = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
await c.connect();
assert.equal((await c.query('select current_database() as db')).rows[0].db, 'ensa_test');
await c.query('TRUNCATE ensa.accounts CASCADE');
await c.query('DELETE FROM ensa.role_profiles WHERE id<>base');
await c.end();
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const password = randomUUID();
const api = async (path, token, body, status = 200, method = body ? 'POST' : 'GET') => {
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await res.json();
  assert.equal(res.status, status, path + ': ' + JSON.stringify(result.error));
  assert.ok(result.requestId);
  return result.data;
};
const login = (email, pw = password) => api('/auth/login', null, { email, password: pw });
test('ENSA PostgreSQL API', async (t) => {
  t.after(async () => {
    server.close();
    await pool.end();
  });
  const email = 'root@example.com';
  await createUser(null, { name: 'Root', email, password, role: 'User Administrator' });
  const { token: admin } = await login(email);
  await t.test('only the creator can reopen a temporary password until successful login', async () => {
    const email = 'pending@example.org';
    const body = { email, name: 'Pending', role: 'Management', temporary: true, password };
    const user = await api('/users', admin, body, 201);
    const path = '/users/' + user.id + '/temporary-password';
    const other = 'otheradmin@example.org';
    await api(
      '/users',
      admin,
      { email: other, name: 'Other', role: 'User Administrator', password },
      201,
    );
    await api(path, (await login(other)).token, {}, 404);
    await api('/auth/login', null, { email, password: 'incorrect' }, 401);
    const beforeLogin = (await api('/users', admin)).find((u) => u.id === user.id);
    assert.ok(beforeLogin.pending);
    assert.equal(beforeLogin.lastLogin, null);
    assert.ok((await api(path, admin, {})).password === password);
    await login(email);
    const signedIn = (await api('/users', admin)).find((u) => u.id === user.id);
    assert.ok(Number.isFinite(Date.parse(signedIn.lastLogin)));
    await api(path, admin, {}, 404);
    assert.equal(
      (await pool.query('SELECT 1 FROM pending_passwords WHERE account=$1', [user.id])).rowCount,
      0,
    );
  });
  await t.test('legacy provisioning before first sign-in only', async () => {
    const email = 'unused@example.org';
    const user = await api(
      '/users',
      admin,
      { email, password, name: 'Unused', role: 'Management' },
      201,
    );
    const path = '/users/' + user.id;
    assert.ok((await api('/users', admin)).find((u) => u.id === user.id).issuable);
    await api(path + '/issue-password', (await login('otheradmin@example.org')).token, {}, 409);
    const issued = await api(path + '/issue-password', admin, {});
    await api(path + '/issue-password', admin, {}, 409);
    await api('/auth/login', null, { email, password }, 401);
    assert.ok((await api(path + '/temporary-password', admin, {})).password === issued.password);
    await login(email, issued.password);
    await api(path + '/issue-password', admin, {}, 409);
    await api(path + '/temporary-password', admin, {}, 404);
  });
  const tokens = {},
    accounts = {};
  await t.test('authentication, admin provisioning and denies', async () => {
    await api('/me', null, null, 401);
    await api('/auth/login', null, { email, password: 'wrong' }, 401);
    for (const [i, role] of [
      'Management',
      'Buyer',
      'QC',
      'Merchandising Manager',
      'Commercial',
      'Accounts',
      'Marketing',
      'QC Manager',
      'Executive Director',
    ].entries()) {
      const email = 'staff' + i + '@example.com';
      accounts[role] = await api(
        '/users',
        admin,
        { email, name: role, role, password, buyer: role === 'Buyer' ? 'A' : undefined },
        201,
      );
      tokens[role] = (await login(email)).token;
    }
    await api('/users', tokens.Buyer, null, 403);
    await api('/records/users', admin, null, 403);
    await api('/records/orders', admin, null, 403);
    await api('/records/constructor', tokens.Management, null, 403);
    assert.equal((await api('/me', tokens.Management)).access.orders, 'edit');
  });
  const { Management: m, Buyer: b, QC: q } = tokens;
  const orders = '/records/orders',
    portal = '/records/portal';
  const values = { Buyer: 'A', Style: 'Shirt', Remarks: 'internal-only' };
  const row = await api(
    orders,
    m,
    { values, assignees: [accounts.QC.id], due: new Date().toISOString().slice(0, 10) },
    201,
  );
  const other = await api(orders, m, { values: { Buyer: 'B', Style: 'Jeans' } }, 201);
  const path = orders + '/' + row.id;
  await t.test('buyer masks, hidden search, assignment checks, deadlines and dashboards', async () => {
    assert.equal((await api(portal, b)).items.length, 1);
    assert.equal((await api(portal, b)).items[0].values.Remarks, undefined);
    assert.equal((await api(portal + '?q=internal-only', b)).items.length, 0);
    await api(portal + '/' + other.id, b, null, 404);
    await api(orders, b, null, 403);
    await api(portal, b, { values }, 403);
    assert.equal((await api(orders, q)).items.length, 1);
    assert.equal((await api('/dashboard', b)).portal.total, 1);
    assert.equal((await api('/notifications', b)).items.length, 1);
    await api('/notifications/portal/' + row.id + '/read', b, {}, 200, 'PATCH');
    assert.equal((await api('/notifications', b)).items[0].seen, true);
    assert.equal((await api('/notifications', m)).items[0].seen, false);
    assert.equal((await api(orders + '?limit=1', m)).hasMore, true);
    await api('/records/production', q, { values: { Style: 'abc', 'Order reference': other.id } }, 404);
    await api('/records/production', q, { values: { Style: 'abc', 'Order reference': row.id } }, 201);
  });
  await t.test('validation, optimistic updates and rollback', async () => {
    await api(orders, m, { values: { ...values, x: 1 } }, 422);
    await api(orders, m, { values, due: '2026-02-31' }, 422);
    await api(orders, m, { values, assignees: [accounts.Buyer.id] }, 422);
    assert.equal((await api(orders, m)).items.length, 2);
    await api(path, m, { version: 1, status: 'Sampling' }, 200, 'PATCH');
    await api(path, m, { version: 1, status: 'Delivered' }, 409, 'PATCH');
    assert.equal((await api(path, m)).status, 'Sampling');
    assert.equal(
      (await api('/activity', m)).some((e) => e.target === row.id),
      true,
    );
    await api(path, m, { version: 2 }, 409, 'DELETE');
  });
  await t.test('private notes, buyer replies and staff messaging', async () => {
    await api(path + '/comments', m, { message: 'Private' }, 201);
    await api(portal + '/' + row.id + '/comments', b, { message: 'Buyer' }, 201);
    assert.equal((await api(portal + '/' + row.id, b)).comments.length, 1);
    assert.equal((await api(path, m)).comments.length, 2);
    await api('/messages', m, { recipient: accounts.QC.id, message: 'Hello' }, 201);
    assert.equal((await api('/messages', q)).length, 1);
    assert.equal((await api('/messages', tokens.Marketing)).length, 0);
    await api('/messages', b, null, 403);
  });
  await t.test('shipment and quotation history, PO and payment controls', async () => {
    await api(path, m, { version: 2, due: null }, 422, 'PATCH');
    await api(path, m, { version: 2, due: null, reason: 'Replan', remarks: 'New PO' }, 200, 'PATCH');
    assert.equal((await api(path, m)).shipmentRevisions.length, 1);
    await api(path, m, { version: 3, values: { Buyer: 'B' } }, 409, 'PATCH');
    const enq = await api(
      '/records/enquiries',
      tokens.Marketing,
      { values: { Style: 'T', Buyer: 'A', 'Price proposal': '2' } },
      201,
    );
    assert.equal((await api('/records/enquiries/' + enq.id, tokens.Marketing)).quotes.length, 1);
    await api(
      '/records/enquiries/' + enq.id,
      tokens.Marketing,
      { version: 1, status: 'Confirmed' },
      200,
      'PATCH',
    );
    assert.ok(
      (await api('/workspace/portal', tokens.Marketing)).items.some(
        (item) => item.values['Enquiry reference'] === enq.id,
      ),
    );
    const watch = '/notifications/shipments?count=1';
    await api(watch, tokens.Marketing, null, 403);
    const viewers = [m, tokens['Executive Director']];
    const alerts = viewers.map(token => api(watch, token));
    const change = { due: '2030-10-10', reason: 'Fabric delay', remarks: 'Buyer agreed' };
    await api('/records/enquiries/' + enq.id, tokens.Marketing, { version: 2, ...change }, 200, 'PATCH');
    for (const alert of await Promise.all(alerts)) assert.equal(alert.changed, true);
    for (const token of viewers) {
      const saved = (await api('/workspace/enquiries', token)).items.find(item => item.id === enq.id);
      const revision = saved.shipmentRevisions[0];
      assert.equal(revision.after, change.due);
      assert.equal(revision.remarks, change.remarks);
      assert.equal(revision.reason, change.reason);
      assert.equal(revision.actor, 'Marketing');
    }
    const com = await api(
      '/records/commercial',
      tokens.Commercial,
      { values: { Style: 'T', 'PO number': '1', 'Factory total': '980' } },
      201,
    );
    const uri = '/records/commercial/' + com.id;
    assert.equal((await api(uri, tokens.Accounts)).values['Factory total'], undefined);
    await api(uri, tokens.Accounts, { version: 1, status: 'Paid' }, 422, 'PATCH');
    await api(
      uri,
      tokens.Accounts,
      { version: 1, status: 'Paid', values: { 'Payment received': '2026-12-01' } },
      200,
      'PATCH',
    );
  });
  await t.test('file uploads, downloads and buyer isolation', async () => {
    const base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
    const body = Buffer.from('%PDF-1.5 test');
    const upload = await fetch(base + path + '/files', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + m, 'Content-Type': 'application/pdf' },
      body,
    });
    assert.equal(upload.status, 201);
    const file = '/files/' + (await upload.json()).data.id;
    const download = await fetch(base + path + file, { headers: { Authorization: 'Bearer ' + m } });
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), body);
    await api(portal + '/' + row.id + file, b, null, 403);
  });
  await t.test('every role can load its catalog, dashboard and authorized lists', async () => {
    const { access, definition } = await import('../config/modules.js');
    const { dashboard, alerts } = await import('../services/workspace.js');
    const { list } = await import('../models/records.js');
    const { workspacePage } = await import('../models/workspace.js');
    const visible = await api('/workspace/portal', b);
    assert.equal(visible.items.find((item) => item.id === row.id).values.Remarks, undefined);
    assert.equal(visible.items.find((item) => item.id === row.id).comments.length, 1);
    assert.deepEqual(visible.items.find((item) => item.id === row.id).attachments, []);
    assert.equal(
      (await api('/workspace/orders', m)).items.find((r) => r.id === row.id).assignments['QC officer'],
      accounts.QC.id,
    );
    for (const role of Object.keys(access)) {
      const user = { id: accounts.QC.id, buyer: 'A', role };
      await dashboard(user);
      await alerts(user, { limit: 10, offset: 0 });
      for (const key of Object.keys(access[role])) {
        if (['users', 'activity'].includes(key)) continue;
        await workspacePage(user, definition(user, key), { limit: 100, offset: 0 });
        await list(user, definition(user, key), { limit: 10, offset: 0, q: 'test' });
      }
    }
  });
  await t.test('administrator edits login details without changing permissions', async () => {
    const user = await api('/users', admin, {
      name: 'Original', email: 'original@example.org', password, role: 'Buyer', buyer: 'A',
    }, 201);
    const path = '/users/' + user.id;
    const change = { name: 'Updated', email: 'Updated@example.org', revision: 1 };
    await api(path, m, change, 403, 'PATCH');
    await api(path, admin, { ...change, buyer: 'B' }, 422, 'PATCH');
    await api(path, admin, { ...change, role: 'Management' }, 422, 'PATCH');
    await api(path, admin, { ...change, email: 'root@example.com' }, 409, 'PATCH');
    const saved = await api(path, admin, change, 200, 'PATCH');
    assert.equal(saved.name, 'Updated');
    assert.equal(saved.email, 'updated@example.org');
    assert.equal(saved.buyer, 'A');
    assert.equal(saved.role, 'Buyer');
    await api(path, admin, change, 409, 'PATCH');
    const log = await api('/activity?target=' + user.id, admin);
    assert.deepEqual(log[0].changes.map(c => c.field), ['Name', 'Email']);
    await api('/auth/login', null, { email: user.email, password }, 401);
    assert.ok((await login(saved.email)).token);
  });
  await t.test('automatic and administrator-assigned public user IDs', async () => {
    const create = (email, userCode) => api('/users', admin, {
      name: 'ID test', email, password, role: 'QC', userCode,
    }, 201);
    const first = await create('auto1@example.org');
    assert.match(first.userCode, /^EN[0-9]{4,}$/);
    const code = offset => 'EN' + String(Number(first.userCode.slice(2)) + offset).padStart(4, '0');
    const manual = await create('manual@example.org', code(1).toLowerCase());
    assert.equal(manual.userCode, code(1));
    const others = await Promise.all([create('auto2@example.org'), create('auto3@example.org')]);
    assert.deepEqual(others.map(u => u.userCode).sort(), [code(2), code(3)].sort());
    const path = '/users/' + first.id;
    await api(path, admin, {userCode: 'EN1'}, 422, 'PATCH');
    await api(path, admin, {userCode: manual.userCode}, 409, 'PATCH');
    await api(path, m, {userCode: code(9)}, 403, 'PATCH');
    const saved = await api(path, admin, {userCode: code(9)}, 200, 'PATCH');
    assert.equal(saved.id, first.id);
    assert.equal(saved.userCode, code(9));
    const token = (await login(first.email)).token;
    assert.equal((await api('/me', token)).user.userCode, code(9));
    assert.equal((await api('/users?limit=100', admin)).find(u => u.id === first.id).userCode, code(9));
    assert.equal((await api('/activity?target=' + first.id, admin)).find(e => e.action === 'update').changes[0].field, 'User ID');
  });
  await t.test('employee batch rollback and QC schedule to review', async () => {
    const entries = [{ 'Employee ID': 'ABC', Name: 'Test' }];
    await api('/employees/import', admin, { entries: [...entries, ...entries] }, 409);
    await api('/employees/import', admin, { entries }, 201);
    const employee = (await api('/workspace/employees', admin)).items.find(r => r.values['Employee ID'] === 'ABC');
    const updated = await api('/records/employees/' + employee.id, admin, {
      version: employee.version, values: { Name: 'Edited', Designation: 'Officer' },
    }, 200, 'PATCH');
    assert.equal(updated.values.Name, 'Edited');
    assert.equal(updated.values.Designation, 'Officer');
    const manager = tokens['QC Manager'];
    const due = (await pool.query("select to_char(now() at time zone 'Asia/Dhaka','YYYY-MM-DD') as day"))
      .rows[0].day;
    const plan = await api(
      '/records/qcPlans',
      manager,
      {
        due,
        values: {
          orderId: row.id,
          inspector: accounts.QC.id,
          start: '09:00',
          end: '11:00',
          type: 'Final',
          site: [23, 90],
        },
      },
      201,
    );
    const punch = '/quality/' + plan.id + '/punch';
    await api(punch, b, { version: 1 }, 403);
    await api(punch, q, {
      version: 1,
      action: 'in',
      coords: { latitude: 23, longitude: 90, accuracy: 10 },
    });
    assert.ok((await api('/workspace/qcPlans', q)).items[0].punch.at);
    const report = await api(
      '/records/production',
      q,
      {
        values: {
          Style: 'Test',
          'Order reference': row.id,
          planId: plan.id,
          'Inspection type': 'Final',
          'AQL result': 'Pass',
        },
      },
      201,
    );
    await api('/quality/' + report.id + '/review', manager, { version: 1, result: 'Pass' });
    assert.equal(
      (await api('/workspace/production', q)).items.find((r) => r.id === report.id).review.result,
      'Pass',
    );
  });
  await t.test('custom profiles, rename, live overrides and administrator boundaries', async () => {
    const body = { name: 'Factory staff', base: 'Marketing', grants: { factories: 'view' } };
    await api('/roles', tokens.Management, null, 403);
    await api('/roles', admin, { ...body, base: 'User Administrator' }, 400);
    await api('/roles', admin, { ...body, grants: { users: 'edit' } }, 400);
    const { id } = await api('/roles', admin, body, 201);
    const email = 'custom@example.org';
    const u = await api('/users', admin, { name: 'Custom', email, password, role: id }, 201);
    const token = (await login(email)).token;
    assert.deepEqual((await api('/me', token)).access, { factories: 'view' });
    await api('/records/factories', token, {}, 403);
    await api('/workspace/buyers', token, null, 403);
    await api(
      '/roles/' + id,
      admin,
      { name: 'Factory editor', grants: { factories: 'edit' }, revision: 1 },
      200,
      'PATCH',
    );
    assert.equal((await api('/me', token)).user.roleLabel, 'Factory editor');
    await api('/records/factories', token, { values: { Name: 'Allowed' } }, 201);
    const path = '/users/' + u.id + '/permissions';
    await api(path, admin, { profile: id, revision: 1, grants: { factories: 'none' } }, 200, 'PATCH');
    await api('/records/factories', token, null, 403);
    await api('/workspace/factories', token, null, 403);
    await api('/notifications', token);
    await api('/dashboard', token);
    await api(path, admin, { profile: id, revision: 1, grants: {} }, 409, 'PATCH');
    await api(path, admin, { profile: id, revision: 2, grants: {} }, 200, 'PATCH');
    await api('/records/factories', token);
    await api(
      '/roles/User%20Administrator',
      admin,
      { name: 'Admin', revision: 1, grants: { users: 'none' } },
      400,
      'PATCH',
    );
  });
  await t.test('administrator audit trail survives record and account deletions', async () => {
    const email = 'audit@example.org';
    const u = await api(
      '/users',
      admin,
      { name: 'Audit user', email, password, role: 'Marketing' },
      201,
    );
    const token = (await login(email)).token;
    const userPath = '/users/' + u.id;
    const me = (await api('/me', admin)).user;
    const reason = { reason: 'Test removal' };
    await api('/users/' + me.id.toUpperCase(), admin, reason, 409, 'DELETE');
    await api(userPath, m, reason, 403, 'DELETE');
    await api(userPath, admin, { active: false }, 200, 'PATCH');
    await api('/me', token, null, 401);
    await api(userPath, admin, { active: true }, 200, 'PATCH');
    const second = (await login(email)).token;
    await api(userPath, admin, reason, 200, 'DELETE');
    await api('/me', second, null, 401);
    await api(userPath, admin, { active: true }, 404, 'PATCH');
    assert.ok(!(await api('/users?limit=100', admin)).some((a) => a.id === u.id));
    const log = await api('/activity?target=' + u.id, admin);
    assert.deepEqual(
      log.map((e) => e.action),
      ['delete_user', 'login', 'enable', 'disable', 'login', 'create'],
    );
    assert.equal(log[0].actorId, me.id);
    assert.equal(log[0].targetName, u.name);
    assert.equal(log[0].changes[1].after, reason.reason);
    const record = await api(orders, m, { values: { Buyer: 'Example', Style: 'Test' } }, 201);
    const url = '/admin/records/' + record.id;
    await api(url, b, null, 403);
    const preview = await api(url, admin);
    assert.equal(preview.module, 'orders');
    assert.equal(preview.fields, undefined);
    await api(url, admin, { ...reason, version: preview.version + 1 }, 409, 'DELETE');
    await api(url, admin, { ...reason, version: preview.version }, 200, 'DELETE');
    await api(url, admin, null, 404);
    await api(orders + '/' + record.id, m, null, 404);
    assert.equal((await api('/activity?target=' + record.id, admin))[0].action, 'archive');
  });
  await t.test('disable revokes session, logout, least privilege', async () => {
    await api('/users/' + accounts.Buyer.id, admin, { active: false }, 200, 'PATCH');
    await api('/me', b, null, 401);
    await api('/auth/logout', q, {});
    assert.equal((await api('/activity?target=' + accounts.QC.id, admin))[0].action, 'logout');
    await api('/me', q, null, 401);
    await assert.rejects(pool.query('DELETE FROM events'), { code: '42501' });
    await assert.rejects(pool.query('CREATE TABLE ensa.forbidden(id int)'), { code: '42501' });
  });
});
