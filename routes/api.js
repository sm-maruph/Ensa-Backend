import { resolveMapLink } from '../services/mapPin.js';
import { profiles, saveProfile, saveIndividual } from '../services/permissions.js';
import { watchShipments } from '../services/shipmentAlerts.js';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticate, administrator, permit } from '../middleware/auth.js';
import * as users from '../controllers/users.js';
import * as records from '../controllers/records.js';
import * as workspace from '../services/workspace.js';
import { page } from '../validators/input.js';
import { quality } from '../services/quality.js';
const router = express.Router();
function reply(handler, status = 200) {
  return async (req, res) => res.status(status).json({ data: await handler(req), requestId: req.id });
}
export const limiter = (limit, windowMs, skipSuccessfulRequests = false) =>
  rateLimit({
    windowMs,
    skipSuccessfulRequests,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED' }, requestId: req.id }),
  });
router.post('/auth/login', limiter(12, 60000, true), reply(users.login));
router.use(authenticate);
router.post(
  '/map-pin',
  limiter(60, 60000),
  reply((r) => resolveMapLink(r.body?.code)),
);
router.post('/auth/logout', reply(users.logout));
router.post('/auth/password', limiter(6, 60000), reply(users.change));
router.get(
  '/me',
  reply((r) => workspace.workspace(r.user)),
);
router.get(
  '/dashboard',
  reply((r) => workspace.dashboard(r.user)),
);
router.get(
  '/notifications',
  reply((r) => workspace.alerts(r.user, page.parse(r.query))),
);
router.get('/notifications/shipments', watchShipments);
router.patch(
  '/notifications/:module/:id/read',
  permit(),
  reply((r) => workspace.markSeen(r.user, r.def, r.params.id)),
);
router.get(
  '/activity',
  reply((r) =>
    workspace.activity(
      r.user,
      page.parse(r.query),
      typeof r.query.target === 'string' ? r.query.target : null,
    ),
  ),
);
router.post('/users/:id/issue-password', administrator, limiter(10, 60000), reply(users.issue));
router.get('/roles', administrator, reply(profiles));
router.post(
  '/roles',
  administrator,
  reply((r) => saveProfile(r.user, null, r.body), 201),
);
router.patch(
  '/roles/:id',
  administrator,
  reply((r) => saveProfile(r.user, r.params.id, r.body)),
);
router.patch(
  '/users/:id/permissions',
  administrator,
  reply((r) => saveIndividual(r.user, r.params.id, r.body)),
);
router.get('/users', administrator, reply(users.users));
router.post('/users', administrator, reply(users.create, 201));
router.post('/users/:id/temporary-password', administrator, limiter(20, 60000), reply(users.handoff));
router.delete('/users/:id', administrator, reply(users.remove));
router.get('/admin/records/:id', administrator, reply(records.previewRemoval));
router.delete('/admin/records/:id', administrator, reply(records.remove));
router.patch('/users/:id', administrator, reply(users.toggle));
router.post('/employees/import', administrator, reply(records.importEmployees, 201));
router.post(
  '/quality/:id/:action',
  reply((r) => quality(r.user, r.params.id, r.params.action, r.body)),
);
router.post('/place-order', reply(records.placeOrder, 201));
router.get('/directory', users.staff, reply(users.directory));
router.get('/messages', users.staff, reply(users.messages));
router.post('/messages', users.staff, reply(users.send, 201));
router.patch('/messages/:id/read', users.staff, reply(users.markRead));
const base = '/records/:module';
router.get('/workspace/:module', permit(), reply(records.workspace));
router.get(base, permit(), reply(records.browse));
router.get(base + '/:id', permit(), reply(records.read));
router.post(base, permit('edit'), reply(records.write, 201));
router.patch(base + '/:id', permit('edit'), reply(records.write));
router.delete(base + '/:id', permit('edit'), reply(records.archive));
router.post(base + '/:id/comments', permit('comment'), reply(records.comment, 201));
router.patch(base + '/:id/comments/:comment/resolve', permit('edit'), reply(records.resolveComment));
router.post(
  base + '/:id/files',
  permit(),
  express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    limit: '5mb',
    inflate: false,
  }),
  reply(records.upload, 201),
);
router.get(base + '/:id/files/:file', permit(), records.download);
export default router;
