import { audit } from './audit.js';
import { pool, one, tx } from '../config/db.js';
import { check } from '../helpers/error.js';
// Only the provisioning administrator may replace a lost, unused legacy password.
export const eligible = `active AND id<>$1 AND
 EXISTS(SELECT FROM events WHERE module='users' AND target=accounts.id::text AND action='create' AND actor=$1)
 AND NOT EXISTS(SELECT FROM events WHERE module='users' AND target=accounts.id::text AND action IN ('login','password_changed','issue_password'))
 AND NOT EXISTS(SELECT FROM pending_passwords WHERE account=accounts.id)
 AND NOT EXISTS(SELECT FROM sessions WHERE account=accounts.id)`;
export const users = async (user, { limit, offset }) => {
  return (
    await pool.query(
      `SELECT id,user_code AS "userCode",name,email,role,buyer,active,coalesce(profile,role) AS profile,overrides,access_revision AS revision,
        (SELECT at FROM events WHERE module='users' AND target=accounts.id::text AND action='login'
         ORDER BY seq DESC LIMIT 1) AS "lastLogin",
        active AND EXISTS(SELECT FROM pending_passwords WHERE account=accounts.id AND creator=$1) AS pending, (${eligible}) AS issuable FROM accounts WHERE NOT EXISTS(SELECT FROM events WHERE target=accounts.id::text AND module='users' AND action='delete_user') ORDER BY name,id LIMIT $2 OFFSET $3`,
      [user.id, limit, offset],
    )
  ).rows;
};
export const logout = (digest, user) =>
  tx(async (db) => {
    const result = await db.query('DELETE FROM sessions WHERE digest=$1', [digest]);
    if (result.rowCount) await audit(db, user, 'logout', 'users', user.id);
    return { signedOut: true };
  });
export const directory = async (user, { limit, offset }) => {
  return (
    await pool.query(
      "SELECT id,name,role FROM accounts WHERE active AND role<>'Buyer' ORDER BY name,id LIMIT $1 OFFSET $2",
      [limit, offset],
    )
  ).rows;
};
export const messages = async (user, { limit, offset }) => {
  return (
    await pool.query(
      'SELECT * FROM messages WHERE sender=$1 OR recipient=$1 ORDER BY id DESC LIMIT $2 OFFSET $3',
      [user.id, limit, offset],
    )
  ).rows;
};
export const send = async (user, data) => {
  return check(
    await one(
      pool,
      "INSERT INTO messages(sender,recipient,body) SELECT $1,id,$3 FROM accounts WHERE id=$2 AND active AND role<>'Buyer' RETURNING id",
      [user.id, data.recipient, data.message],
    ),
  );
};
export const markRead = async (user, id) =>
  check(
    await one(
      pool,
      'UPDATE messages SET read_at=coalesce(read_at,now()) WHERE id=$1 AND recipient=$2 RETURNING id',
      [id, user.id],
    ),
  );
