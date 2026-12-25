import { get } from '../models/records.js';
import { pool, one, tx } from '../config/db.js';
import { audit } from '../models/audit.js';
import { check } from '../helpers/error.js';
export const resolveComment = (user, def, params) =>
  tx(async (db) => {
    await get(db, user, def, params.id, true);
    const row = check(
      await one(
        db,
        'UPDATE comments SET resolved_at=now() WHERE id=$1 AND record=$2 AND resolved_at IS NULL RETURNING id',
        [params.comment, params.id],
      ),
    );
    await audit(db, user, 'resolve', def.module, params.id);
    return row;
  });
export const upload = (user, def, params, body, type) =>
  tx(async (db) => {
    check(!def.masked, 403, 'FORBIDDEN');

    const magic = {
      'image/jpeg': 'ffd8ff',
      'image/png': '89504e470d0a1a0a',
      'application/pdf': '255044462d',
    };
    check(
      Buffer.isBuffer(body) &&
        Object.hasOwn(magic, type) &&
        body.subarray(0, 8).toString('hex').startsWith(magic[type]),
      415,
      'UNSUPPORTED_FILE',
    );
    await get(db, user, def, params.id, true);
    const row = await one(
      db,
      'INSERT INTO attachments(record,author,mime,content) VALUES($1,$2,$3,$4) RETURNING id',
      [params.id, user.id, type, body],
    );
    await audit(db, user, 'attach', def.module, params.id);
    return row;
  });
export async function download(user, def, params) {
  check(!def.masked, 403, 'FORBIDDEN');
  await get(pool, user, def, params.id);
  const row = check(
    await one(pool, 'SELECT content,mime FROM attachments WHERE id=$1 AND record=$2', [
      params.file,
      params.id,
    ]),
  );
  return row;
}
