import { pool, one } from '../config/db.js';
import { check } from '../helpers/error.js';
import { digest } from '../helpers/password.js';
import { admin, definition } from '../config/modules.js';
export async function authenticate(req, res, next) {
  const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  check(token, 401, 'SESSION_REQUIRED');
  req.digest = digest(token);
  req.user = check(
    await one(
      pool,
      'SELECT a.id,a.name,a.role,a.email,a.buyer FROM sessions s JOIN accounts a ON a.id=s.account WHERE digest=$1 AND expires>now() AND a.active',
      [req.digest],
    ),
    401,
    'SESSION_EXPIRED',
  );
  next();
}
export function administrator(req, res, next) {
  check(req.user.role === admin, 403, 'FORBIDDEN');
  next();
}
export function permit(level = 'view') {
  return (req, res, next) => {
    const def = definition(req.user, req.params.module);
    check(
      def?.prefix &&
        !['users', 'activity'].includes(def.module) &&
        ['view', 'comment', 'edit'].indexOf(def.level) >= ['view', 'comment', 'edit'].indexOf(level),
      403,
      'FORBIDDEN',
    );
    req.def = def;
    next();
  };
}
