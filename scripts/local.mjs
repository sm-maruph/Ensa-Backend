// Isolated workstation cluster. No changes to the system service or remote database.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
const bin =
  process.env.PG_BIN || (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/18/bin' : '');
const dir = resolve('.local/pg'),
  port = 55438;
function run(cmd, ...args) {
  execFileSync(join(bin, cmd + (process.platform === 'win32' ? '.exe' : '')), ['-D', dir, ...args], {
    stdio: 'inherit',
    windowsHide: true,
  });
}
const action = process.argv[2];
if (action === 'stop') run('pg_ctl', 'stop', '-m', 'fast');
else if (action === 'start') start();
else if (action === 'init') {
  if (existsSync('.env') || existsSync(dir)) throw Error('Already initialized. Use npm run db:start');
  mkdirSync('.local', { recursive: true });
  const secret = () => randomBytes(32).toString('hex');
  const admin = secret(),
    app = secret(),
    migration = secret();
  const url = (user, pw, db = 'ensa_dev') =>
    'postgresql://' + user + ':' + pw + '@127.0.0.1:' + port + '/' + db;
  writeFileSync('.local/admin.env', 'PGPASSWORD=' + admin + '\n', { mode: 0o600 });
  writeFileSync('.local/pw', admin, { mode: 0o600 });
  try {
    run(
      'initdb',
      '-U',
      'postgres',
      '--pwfile=.local/pw',
      '-A',
      'scram-sha-256',
      '-E',
      'UTF8',
      '--locale=C',
    );
  } finally {
    unlinkSync('.local/pw');
  }
  start();
  const client = new pg.Client({ connectionString: url('postgres', admin, 'postgres') });
  await client.connect();
  await client.query(
    "CREATE ROLE ensa_backend LOGIN PASSWORD '" +
      app +
      "'; CREATE ROLE ensa_migration LOGIN PASSWORD '" +
      migration +
      "'",
  );
  for (const name of ['ensa_dev', 'ensa_test']) {
    await client.query('CREATE DATABASE ' + name);
    const db = new pg.Client({ connectionString: url('postgres', admin, name) });
    await db.connect();
    await db.query(
      'REVOKE CREATE ON SCHEMA public FROM PUBLIC; CREATE SCHEMA ensa AUTHORIZATION ensa_migration; GRANT USAGE ON SCHEMA ensa TO ensa_backend',
    );
    await db.end();
  }
  await client.end();
  writeFileSync(
    '.env',
    'DATABASE_URL=' +
      url('ensa_backend', app) +
      '\nMIGRATION_DATABASE_URL=' +
      url('ensa_migration', migration) +
      '\nHANDOFF_KEY=' +
      randomBytes(32).toString('hex') +
      '\n',
    { mode: 0o600 },
  );
} else throw Error('Use init/start/stop');
function start() {
  run(
    'pg_ctl',
    '-l',
    resolve('.local/postgres.log'),
    '-o',
    '-p ' + port + ' -h 127.0.0.1',
    '-w',
    'start',
  );
}
