import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { check } from './error.js';
const derive = promisify(scrypt);
let pending = 0;
export async function hash(password, salt = randomBytes(16).toString('hex')) {
  check(pending < 4, 503, 'AUTH_BUSY');
  pending++;
  try {
    return (
      salt +
      ':' +
      (await derive(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 ** 2 })).toString(
        'hex',
      )
    );
  } finally {
    pending--;
  }
}
export async function verify(password, saved) {
  const candidate = await hash(password, saved?.split(':')[0]);
  return saved && timingSafeEqual(Buffer.from(candidate), Buffer.from(saved));
}
export const digest = (token) => createHash('sha256').update(token).digest('hex');
