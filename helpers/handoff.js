import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { check } from './error.js';

function key() {
  const secret = process.env.HANDOFF_KEY;
  check(/^[a-f0-9]{64}$/i.test(secret), 503, 'HANDOFF_UNAVAILABLE');
  return Buffer.from(secret, 'hex');
}
export function seal(password, account, creator) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(account + ':' + creator));
  return Buffer.concat([iv, cipher.update(password, 'utf8'), cipher.final(), cipher.getAuthTag()]);
}
export function unseal(data, account, creator) {
  const cipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(account + ':' + creator));
  cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString('utf8');
}
