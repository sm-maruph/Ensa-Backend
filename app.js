import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { z } from 'zod';
import { pool } from './config/db.js';
import { check } from './helpers/error.js';
import { trace, errors } from './middleware/http.js';
import api, { limiter } from './routes/api.js';
const app = express();
app.disable('x-powered-by');
app.set(
  'trust proxy',
  z.coerce
    .number()
    .int()
    .min(0)
    .max(2)
    .parse(process.env.TRUST_PROXY_HOPS ?? 0),
);
app.use(trace, helmet());
const origins = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
  .split(',')
  .map((s) => new URL(s.trim()).origin);
app.use(cors({ origin: origins, exposedHeaders: ['X-Request-Id'], maxAge: 600 }));
app.get('/health', (_, res) => res.json({ status: 'ok' }));
app.get('/ready', async (_, res) => {
  try {
    await pool.query('SELECT id FROM records LIMIT 0');
    await pool.query('SELECT user_code FROM accounts LIMIT 0');
    res.json({ status: 'ready' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});
app.use('/api/v1', limiter(300, 60000), express.json({ limit: '256kb', inflate: false }), api);
app.use(() => check(false));
app.use(errors);
export default app;
