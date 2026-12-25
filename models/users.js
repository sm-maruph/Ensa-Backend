import { pool, one } from '../config/db.js';
import { check } from '../helpers/error.js';
export const users = async (user, { limit, offset }) => {
  return (
    await pool.query(
      'SELECT id,name,email,role,buyer,active FROM accounts ORDER BY name,id LIMIT $1 OFFSET $2',
      [limit, offset],
    )
  ).rows;
};
export const logout = async (digest) => {
  await pool.query('DELETE FROM sessions WHERE digest=$1', [digest]);
  return { signedOut: true };
};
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
