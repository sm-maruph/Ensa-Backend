import { pool } from '../config/db.js';
import { createUser } from '../services/accounts.js';
import { admin } from '../config/modules.js';
import { randomBytes } from 'node:crypto';
if (!process.stdout.isTTY) throw Error('Run interactively in a trusted terminal');
const password = randomBytes(24).toString('base64url');
try {
  const user = await createUser(null, {
    role: admin,
    name: process.argv[3] || 'Administrator',
    email: process.argv[2],
    password,
  });
  console.log('Created', user.email, 'Store this password securely and rotate after login:', password);
} finally {
  await pool.end();
}
