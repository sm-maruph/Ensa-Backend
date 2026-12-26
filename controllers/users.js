import { z } from 'zod';
import * as model from '../models/users.js';
import * as auth from '../services/accounts.js';
import * as v from '../validators/input.js';
import { check } from '../helpers/error.js';
export const login = (r) => auth.signIn(r.body);
export const create = (r) => auth.createUser(r.user, r.body);
export const issue = (r) => auth.issuePassword(r.user, v.id.parse(r.params.id));
export const handoff = (r) => auth.handoff(r.user, v.id.parse(r.params.id));
export const remove = (r) =>
  auth.setActive(r.user, v.id.parse(r.params.id), null, v.deletionReason.parse(r.body?.reason));
export const toggle = (r) =>
  auth.setActive(r.user, v.id.parse(r.params.id), z.boolean().parse(r.body?.active));
export const change = (r) =>
  auth.changePassword(
    r.user,
    z.string().max(256).parse(r.body?.currentPassword),
    v.password.parse(r.body?.newPassword),
  );
export function staff(req, res, next) {
  check(req.user.role !== 'Buyer', 403, 'FORBIDDEN');
  next();
}

export const users = (r) => model.users(r.user, v.page.parse(r.query));
export const logout = (r) => model.logout(r.digest, r.user);
export const directory = (r) => model.directory(r.user, v.page.parse(r.query));
export const messages = (r) => model.messages(r.user, v.page.parse(r.query));
export const send = (r) => model.send(r.user, v.message.parse(r.body));
export const markRead = (r) =>
  model.markRead(
    r.user,
    z
      .string()
      .regex(/^[0-9]{1,18}$/)
      .parse(r.params.id),
  );
