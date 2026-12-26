import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { pool, one, tx } from '../config/db.js';
import { access, admin, catalog, aliases } from '../config/modules.js';
import { check } from '../helpers/error.js';
import { audit } from '../models/audit.js';

const levels = ['none', 'view', 'comment', 'edit'];
const grants = z.record(z.string().regex(/^[a-zA-Z]+$/), z.enum(levels));
const name = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} &()._/-]*$/u);
const revision = z.number().int().positive();
const profile = z.strictObject({
  name,
  grants,
  revision: revision.optional(),
  base: z.enum(Object.keys(access)).optional(),
});
const comments = ['orders', 'samples', 'portal', 'portalSamples'];
function choices(base) {
  return Object.fromEntries(
    Object.entries(access[base]).map(([key, max]) => [
      key,
      base === admin && key === 'users'
        ? [max]
        : levels
            .slice(0, levels.indexOf(max) + 1)
            .filter((l) => l !== 'comment' || comments.includes(key) || max === 'comment'),
    ]),
  );
}
function validate(base, values) {
  const allowed = choices(base);
  for (const [key, value] of Object.entries(values))
    check(Object.hasOwn(allowed, key) && allowed[key].includes(value), 400, 'INVALID_PERMISSION');
}
export function applyProfile(user) {
  const { grants, overrides, ...identity } = user;
  const settings = { ...(user.profile === user.role ? access[user.role] : {}), ...grants, ...overrides };
  const permissions = Object.fromEntries(
    Object.entries(settings).filter(([key, l]) => l !== 'none' && Object.hasOwn(access[user.role], key)),
  );
  return { ...identity, permissions };
}
export async function profiles() {
  const { rows } = await pool.query('SELECT * FROM role_profiles ORDER BY base<>id,name');
  return rows.map((row) => ({
    ...row,
    defaults: access[row.base],
    options: choices(row.base),
    titles: Object.fromEntries(
      Object.keys(access[row.base]).map((key) => [key, catalog[aliases[key] ?? key]?.title ?? key]),
    ),
  }));
}
export async function saveProfile(actor, id, input) {
  const data = profile.parse(input);
  return tx(async (db) => {
    const old = id
      ? check(await one(db, 'SELECT * FROM role_profiles WHERE id=$1 FOR UPDATE', [id]))
      : null;
    const base = old?.base ?? data.base;
    check(base && (old || base !== admin), 400, 'INVALID_TEMPLATE');
    check(!old || old.revision === data.revision, 409, 'VERSION_CONFLICT');
    validate(base, data.grants);
    check(
      !Object.keys(access).some((k) => k !== id && k.toLowerCase() === data.name.toLowerCase()),
      409,
      'ALREADY_EXISTS',
    );
    const key = id || 'custom-' + randomUUID();
    if (old)
      await db.query('UPDATE role_profiles SET name=$2,grants=$3,revision=revision+1 WHERE id=$1', [
        key,
        data.name,
        data.grants,
      ]);
    else
      await db.query('INSERT INTO role_profiles(id,name,base,grants) VALUES($1,$2,$3,$4)', [
        key,
        data.name,
        base,
        data.grants,
      ]);
    await audit(db, actor, old ? 'role_updated' : 'role_created', 'users', key);
    return { id: key };
  });
}
export async function saveIndividual(actor, id, input) {
  const data = z.strictObject({ revision, grants, profile: z.string().max(80) }).parse(input);
  return tx(async (db) => {
    const user = check(
      await one(db, 'SELECT role,access_revision FROM accounts WHERE id=$1 FOR UPDATE', [id]),
    );
    check(
      !(await one(db, "SELECT FROM events WHERE module='users' AND action='delete_user' AND target=$1", [
        id.toLowerCase(),
      ])),
      404,
      'NOT_FOUND',
    );
    check(user.access_revision === data.revision, 409, 'VERSION_CONFLICT');
    const target = check(await one(db, 'SELECT base FROM role_profiles WHERE id=$1', [data.profile]));
    check(target.base === user.role, 400, 'INVALID_TEMPLATE');
    validate(user.role, data.grants);
    await db.query(
      'UPDATE accounts SET profile=$2,overrides=$3,access_revision=access_revision+1 WHERE id=$1',
      [id, data.profile === user.role ? null : data.profile, data.grants],
    );
    await audit(db, actor, 'permissions_changed', 'users', id);
    return { id };
  });
}
