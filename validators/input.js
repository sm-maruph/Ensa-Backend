import { z } from 'zod';
import { access } from '../config/modules.js';
import { check } from '../helpers/error.js';
const text = (n) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((v) => !v.includes('\0'));
export const id = z.uuid();
export const login = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(1).max(256),
});
export const password = z.string().min(15).max(256);
const userCode = z.string().trim().toUpperCase().regex(/^EN(?:[0-9]{4}|[1-9][0-9]{4,18})$/);
export const account = login
  .extend({
    userCode: userCode.optional(),
    temporary: z.boolean().optional(),
    password,
    name: text(100),
    role: z.enum(Object.keys(access)),
    buyer: text(160).optional(),
  })
  .refine((v) => v.role !== 'Buyer' || v.buyer, { path: ['buyer'], message: 'Buyer required' });
export const accountUpdate = z.strictObject({
  userCode: userCode.optional(),
  name: text(100).optional(),
  email: login.shape.email.optional(),
  active: z.boolean().optional(),
  revision: z.number().int().positive().optional(),
}).refine(data => data.userCode !== undefined || data.name !== undefined || data.email !== undefined || data.active !== undefined);
export const page = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  q: text(100).optional(),
  status: text(70).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export const deletionReason = text(300);
export const version = z.number().int().positive();
export const comment = z.strictObject({ message: text(4000), buyerVisible: z.boolean().default(false) });
export const message = z.strictObject({ recipient: id, message: text(4000) });
const input = z.strictObject({
  reason: text(500).optional(),
  remarks: text(2000).optional(),
  proposePrice: z.boolean().optional(),
  stylePrice: z
    .strictObject({
      amount: z
        .string()
        .regex(/^\d+(\.\d+)?$/)
        .max(32),
      currency: z.string().regex(/^[A-Z]{3}$/),
    })
    .optional(),
  submissions: z
    .array(z.json())
    .max(100)
    .refine((x) => safe(x))
    .optional(),
  values: z.record(z.string().max(100), z.json()).optional(),
  due: z.union([z.iso.date(), z.literal(''), z.null()]).optional(),
  status: text(70).optional(),
  assignees: z.array(id).max(50).optional(),
  version: version.optional(),
});
function safe(value, depth = 0) {
  if (depth > 6) return false;
  if (value === null || typeof value !== 'object')
    return typeof value !== 'string' || (!value.includes('\0') && value.length <= 20000);
  return Object.entries(value).every(
    ([key, val]) =>
      !['__proto__', 'constructor', 'prototype'].includes(key) &&
      !key.includes('\0') &&
      safe(val, depth + 1),
  );
}
export function parseRecord(body, def, editing) {
  check(safe(body), 422, 'INVALID_PAYLOAD');
  const data = input.parse(body);
  check(editing ? data.version !== undefined : data.version === undefined, 422, 'INVALID_VERSION');
  check(data.status === undefined || def.statuses.includes(data.status), 422, 'INVALID_STATUS');
  for (const [key, v] of Object.entries(data.values ?? {})) {
    check(def.fields.includes(key) && safe(v), 422, 'INVALID_FIELD');
    if (!['Checklist', 'Thresholds', 'Defects', 'Certificates', 'site'].includes(key))
      check(
        typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean',
        422,
        'EXPECTED_SCALAR',
      );
    if (
      [
        'Buyer',
        'Order reference',
        'Enquiry reference',
        'orderId',
        'planId',
        'Primary approver',
        'Delegate',
        'Dispatch approval',
      ].includes(key)
    )
      check(typeof v === 'string', 422, 'EXPECTED_TEXT');
    if (
      /^(Unit price|Quantity|Daily quantity|Inspected quantity|Order quantity|Offered quantity|Major defects|Minor defects|Critical defects)$/.test(
        key,
      ) &&
      v !== ''
    )
      check(/^[0-9]{1,12}(\.\d{1,4})?$/.test(String(v)) && !Array.isArray(v), 422, key === 'Unit price' ? 'INVALID_PRICE' : 'INVALID_QUANTITY');
    if (/ date$/i.test(key) && v) z.iso.date().parse(v);
  }
  return data;
}
