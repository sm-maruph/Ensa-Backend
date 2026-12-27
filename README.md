# ENSA backend

Standalone Node 24 / Express 5 API for PostgreSQL 18. The Vite frontend uses /api/v1 by default. SQLite is limited to explicit demo mode. No production account, demo rows or automatic import from browser storage are included.

## Temporary password handoff

Apply migration 005 and set HANDOFF_KEY on the API before deploying the connected frontend. Generate a separate 32-byte hex key once in a trusted terminal with openssl rand -hex 32. Keep it stable across restarts and replicas in Coolify's runtime secrets. Never expose it to Vite or commit it. New local clusters generate this key automatically.

Only the creating administrator can reopen a pending password through Users & roles. Retrieval is audited. Successful login deletes the encrypted copy in the same transaction. Older accounts and the bootstrap CLI do not have recoverable copies. Users should change their initial password in My profile. Restoring a database backup can restore older pending credentials.

## Run locally

Run commands from Ensa/backend. This workstation already has an isolated PostgreSQL cluster in .local/pg and migrated ensa_dev. Use npm run db:start only after shutting down the cluster or rebooting. npm run db:stop stops this cluster. The separate PostgreSQL Windows service is unaffected.

On a fresh workstation install PostgreSQL 18 and Node 24, set PG_BIN if the PostgreSQL tools are outside the default installation, then run npm ci, npm run db:init and npm run migrate in that order. db:init creates ensa_dev and ensa_test on 127.0.0.1 port 55438, plus local .env and .local/admin.env. Protect this directory using your OS account permissions. Never commit or upload either file or .local. Stop PostgreSQL before moving this checkout.

Create the first user once in a private interactive terminal. Replace the example email with your own.

    npm run admin -- admin@example.com "ENSA Administrator"
    npm start

Save the generated password from the terminal in a password manager. The command refuses to bootstrap a second time. The first role manages users, employees and rules. Create a Management user separately for operational records. Check http://127.0.0.1:3000/ready. Run npm test to exercise HTTP requests against the dedicated ensa_test database. This resets test accounts and dependent records. Never store real data in ensa_test.

## Code map

- server.js handles startup and shutdown. app.js sets origin restrictions, body limits, rate limits, health and request tracing.
- routes/api.js is the endpoint and permission map. controllers parse transport input, services coordinate workflows, models implement shared SQL and projections, validators enforce payloads and business rules.
- config/catalog.json snapshots the local frontend defaults. Regenerate only from a trusted matching frontend with node scripts/catalog.mjs after installing frontend dependencies. Review permission changes before committing. config/modules.js adds attendance and QC resources explicitly.
- db contains immutable, checksum-tracked migrations. Add numbered SQL files for future changes. npm run migrate locks and applies pending migrations atomically. Never edit applied SQL.
- client/api.js is an optional browser adapter. See API.md for examples and limits.

## Coolify deployment checklist

1. Use a separate private backend repository. Exclude .env, .local and node_modules. Use the Dockerfile build and internal port 3000. Never put database credentials in Vite variables. Keep the existing frontend deployment separate.
2. Test with a disposable staging database first. Verify a backup and test restoration before migrating production. The existing VPS schema ensa must be owned by ensa_migration with USAGE granted to ensa_backend. Both roles should have LOGIN without superuser privileges.
3. Use the internal Coolify PostgreSQL hostname, database and port on the same private network. Construct URL-encoded credentials for the two separate roles shown in .env.example. Run npm run migrate in a trusted one-off job with MIGRATION_DATABASE_URL only. Supply only DATABASE_URL for ensa_backend to the running app. Never use the generated ensa_admin URL as the API login. Use verified TLS for remote DB links.
4. Configure ALLOWED_ORIGINS=https://myensa.app,https://www.myensa.app and HTTPS at the API proxy. Set TRUST_PROXY_HOPS=1 only if all requests pass through one trusted reverse proxy that sanitizes forwarded headers and direct access is blocked. Keep database ports private. The runtime refuses other DB usernames.
5. Check /ready and run npm run admin from a private interactive application terminal. Never paste credentials in deployment logs. Test authentication, assignments and data isolation with synthetic data. Do not expose test accounts or enable real ERP users until the frontend uses server sessions and the production access policy is reviewed.

## Operational limits

Authorization is enforced by the API for one company using fixed role defaults. Buyer scope uses the exact buyer name on the account and record. Keep names unique and match them carefully before granting access. QC and merchandising assignments use account UUIDs. Administration can manage attendance. Management and the merchandising manager control assignments. External identity providers and MFA are not implemented.

## Coolify database migrations

Add the next SQL file to db, for example 008.sql after 007.sql. Keep the sequence consecutive and leave applied files unchanged. Verify a recent backup before production changes. From the backend folder in Git Bash, run the same command for every release.

    bash scripts/deploy.sh USER@VPS DATABASE_CONTAINER BACKEND_RESOURCE_ID

Enter the ensa_migration database password first, then the SSH password if prompted. The script streams the local numbered SQL files and migration runner over SSH to a disposable copy of the running backend image on the coolify network. It uses the ensa_production database. The runner validates the migration history and checksums, applies pending files in order in one transaction, and reports committed files. Running it again skips applied files. Creating a file alone does not start deployment.

After migration, deploy the backend, then the frontend. The legacy deploy-006.sh and deploy-007.sh helpers are no longer needed for this workflow.

## Short user IDs

Migration 007 assigns codes to existing accounts by creation time, starting at EN0000. It keeps UUID references unchanged. User Administrators can set a unique EN number under Users & roles. Leave User ID blank on creation for automatic numbering. Sign in with email as before.

## Role permissions

Users & roles > Role permissions controls templates, role display names, custom roles, and individual overrides. Built-in permissions are ceilings. Custom roles start with no module grants. Overrides can restore a permission up to the template maximum. Changing assignments within the same template preserves workflow and buyer restrictions. User Administrator access to Users is locked. The API reads permissions on every authenticated request. Existing tabs refresh periodically when no dialog is open. Prefer a dedicated immutable buyer ID before supporting multiple companies with overlapping names.

JSONB holds register-specific fields alongside relational IDs, accounts, assignments, audit events and indexed references. UTC timestamps, Dhaka calendar dates for deadlines. Dashboard totals are computed in one database request. Offset pagination and substring searches suit moderate volumes. Load-test with realistic data before sizing production. This service uses a 12-connection pool per process and process-local rate limiting. Use shared rate limits for multiple replicas. Set log and backup retention. Sessions expire after eight hours, with at most five per account. Alerts are computed deadlines, not email or push delivery.

Files are limited to 5 MiB each in PostgreSQL. Signature validation is not malware scanning. Use private object storage and a scanning process for large or untrusted documents. The API stores GPS reports as supplied, without device attestation. Dedicated geofencing, offline sync, legacy QC wire compatibility, automatic quote calculations, advanced delegation and browser data migration need separate integration and acceptance tests.
