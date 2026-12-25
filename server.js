import app from './app.js';
import { pool } from './config/db.js';
import { log } from './middleware/http.js';
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const server = app.listen(port, host, () => log.info({ host, port }, 'ENSA API ready'));
server.requestTimeout = 30000;
server.headersTimeout = 15000;
for (const event of ['SIGINT', 'SIGTERM'])
  process.once(event, () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 15000).unref();
  });
