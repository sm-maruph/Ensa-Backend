import { seal, unseal } from '../helpers/handoff.js';
import { randomBytes } from 'node:crypto';
import { pool, tx, one } from '../config/db.js';
import { check } from '../helpers/error.js';
import { digest, hash, verify } from '../helpers/password.js';
import { audit } from '../models/audit.js';
import { account, login } from '../validators/input.js';
import { admin } from '../config/modules.js';
const columns = 'id,email,name,role,buyer,active,user_code AS "userCode"';
export async function createUser(actor, body) {
  const roleId = body?.role;
  const custom =
    typeof roleId === 'string' && roleId.startsWith('custom-')
      ? check(
          await one(pool, 'SELECT base FROM role_profiles WHERE id=$1', [roleId]),
          400,
          'INVALID_TEMPLATE',
        )
      : null;
  const data = account.parse(custom ? { ...body, role: custom.base } : body);
  const secret = await hash(data.password);
  return tx(async (c) => {
    if (!actor) {
      await c.query('SELECT pg_advisory_xact_lock(1748302)');
      check(
        data.role === admin && !(await one(c, 'SELECT 1 FROM accounts LIMIT 1')),
        409,
        'ALREADY_INITIALIZED',
      );
    } else check(actor.role === admin, 403, 'FORBIDDEN');
    const row = await one(
      c,
      'INSERT INTO accounts(email,name,role,buyer,password_hash,profile,user_code) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ' +
        columns,
      [data.email, data.name, data.role, data.buyer ?? null, secret, custom ? roleId : null, data.userCode ?? null],
    );
    if (actor && data.temporary)
      await c.query('INSERT INTO pending_passwords(account,creator,sealed) VALUES($1,$2,$3)', [
        row.id,
        actor.id,
        seal(data.password, row.id, actor.id),
      ]);
    await audit(c, actor ?? row, 'create', 'users', row.id);
    return row;
  });
}
export async function signIn(body) {
  const data = login.parse(body);
  const row = await one(
    pool,
    'SELECT ' + columns + ',password_hash FROM accounts WHERE email=$1 AND active',
    [data.email],
  );
  check(await verify(data.password, row?.password_hash), 401, 'INVALID_LOGIN');
  const token = randomBytes(32).toString('hex');
  return tx(async (c) => {
    const current = await one(
      c,
      'SELECT ' + columns + ' FROM accounts WHERE id=$1 AND active AND password_hash=$2 FOR UPDATE',
      [row.id, row.password_hash],
    );
    check(current, 401, 'INVALID_LOGIN');
    await c.query(
      'DELETE FROM sessions WHERE expires<=now() OR digest IN (SELECT digest FROM sessions WHERE account=$1 ORDER BY expires DESC OFFSET 4)',
      [row.id],
    );
    const { expires } = await one(
      c,
      "INSERT INTO sessions(digest,account,expires) VALUES($1,$2,now()+interval '8 hours') RETURNING expires",
      [digest(token), row.id],
    );
    await c.query('DELETE FROM pending_passwords WHERE account=$1', [row.id]);
    await audit(c, current, 'login', 'users', row.id);
    return { token, expires, user: current };
  });
}
import { eligible } from '../models/users.js';
export async function issuePassword(actor, id) {
  check(actor.role === admin, 403, 'FORBIDDEN');
  const password = randomBytes(24).toString('base64url');
  const secret = await hash(password);
  return tx(async (c) => {
    check(await one(c, 'SELECT id FROM accounts WHERE id=$1 FOR UPDATE', [id]));
    check(
      await one(c, `SELECT id FROM accounts WHERE id=$2 AND ${eligible}`, [actor.id, id]),
      409,
      'NOT_ELIGIBLE',
    );
    await c.query('INSERT INTO pending_passwords(account,creator,sealed) VALUES($1,$2,$3)', [
      id,
      actor.id,
      seal(password, id, actor.id),
    ]);
    await c.query('UPDATE accounts SET password_hash=$2 WHERE id=$1', [id, secret]);
    await audit(c, actor, 'issue_password', 'users', id);
    return { password };
  });
}
export async function handoff(actor, id) {
  return tx(async (c) => {
    check(await one(c, 'SELECT id FROM accounts WHERE id=$1 AND active FOR UPDATE', [id]));
    const row = check(
      await one(c, 'SELECT sealed FROM pending_passwords WHERE account=$1 AND creator=$2', [
        id,
        actor.id,
      ]),
    );
    await audit(c, actor, 'view_temporary_password', 'users', id);
    return { password: unseal(row.sealed, id, actor.id) };
  });
}
export async function changePassword(user, oldPassword, newPassword) {
  const row = await one(pool, 'SELECT password_hash FROM accounts WHERE id=$1', [user.id]);
  check(await verify(oldPassword, row.password_hash), 401, 'INVALID_LOGIN');
  const secret = await hash(newPassword);
  return tx(async (c) => {
    check(
      await one(
        c,
        'UPDATE accounts SET password_hash=$1 WHERE id=$2 AND password_hash=$3 RETURNING id',
        [secret, user.id, row.password_hash],
      ),
      409,
      'CONFLICT',
    );
    await c.query('DELETE FROM sessions WHERE account=$1', [user.id]);
    await audit(c, user, 'password_changed', 'users', user.id);
    return { loginRequired: true };
  });
}
// Deletion keeps the account identity for audit and foreign keys. The immutable
// delete event distinguishes it from a reversible deactivation.
export async function updateUser(actor, id, patch, reason) {
  check(actor.role === admin, 403, 'FORBIDDEN');
  id = id.toLowerCase();
  const removing = patch === null;
  check(actor.id !== id || (!removing && patch.active !== false), 409, 'SELF_CHANGE');
  return tx(async (c) => {
    // Serialize admin changes to prevent two admins disabling each other at once.
    await c.query('SELECT pg_advisory_xact_lock(1748303)');
    check(
      await one(c, 'SELECT id FROM accounts WHERE id=$1 AND active AND role=$2 FOR UPDATE', [
        actor.id,
        admin,
      ]),
      403,
      'FORBIDDEN',
    );
    const current = check(
      await one(c, 'SELECT ' + columns + ',access_revision AS revision FROM accounts WHERE id=$1 FOR UPDATE', [id]),
    );
    check(
      !(await one(c, "SELECT FROM events WHERE module='users' AND action='delete_user' AND target=$1", [
        id,
      ])),
      404,
      'NOT_FOUND',
    );
    check(patch?.revision === undefined || current.revision === patch.revision, 409, 'VERSION_CONFLICT');
    const userCode = patch?.userCode ?? current.userCode;
    const name = patch?.name ?? current.name;
    const email = patch?.email ?? current.email;
    const active = !removing && (patch.active ?? current.active);
    const changes = [];
    if (userCode !== current.userCode) changes.push({ field: 'User ID', before: current.userCode, after: userCode });
    if (name !== current.name) changes.push({ field: 'Name', before: current.name, after: name });
    if (email !== current.email) changes.push({ field: 'Email', before: current.email, after: email });
    if (removing || active !== current.active) {
      changes.push({
        field: 'Status',
        before: current.active ? 'Active' : 'Inactive',
        after: removing ? 'Deleted' : active ? 'Active' : 'Inactive',
      });
    }
    if (!changes.length) return current;
    const row = await one(
      c,
      'UPDATE accounts SET active=$2,name=$3,email=$4,user_code=$5,access_revision=access_revision+1 WHERE id=$1 RETURNING ' +
        columns + ',access_revision AS revision',
      [id, active, name, email, userCode],
    );
    if (!active) await c.query('DELETE FROM sessions WHERE account=$1', [id]);
    if (removing) {
      await c.query('DELETE FROM pending_passwords WHERE account=$1', [id]);
      await c.query('UPDATE accounts SET password_hash=$2,overrides=$3 WHERE id=$1', [
        id,
        'deleted',
        {},
      ]);
    }
    if (reason) changes.push({ field: 'Reason', after: reason });
    await audit(
      c,
      actor,
      removing ? 'delete_user' : active === current.active ? 'update' : active ? 'enable' : 'disable',
      'users',
      id,
      null,
      changes,
    );
    return removing ? { id, deleted: true } : row;
  });
}
