# Saleslib

Backend blueprint 4.2 §15.3 and §16, stage 0. This branch currently exposes health probes only. The isolation fixture lives in test and never belongs in a deployed schema.

## Verification

Use Node 24.22.3, Docker and Chromium. Run `npm ci`, `npm run check`, `npm audit --audit-level=high` and `npm test`. Set CHROMIUM_PATH if Chromium is outside /usr/bin. The gate creates a disposable PostgreSQL 17 server with random credentials, migrates from empty, tests the gateway and live Hono process, restores a logical backup into a new database, checks both roles again and verifies a physical backup. Docker removes the container on exit. The temporary extra policy deliberately generates one error log.

For a persistent local database use a dedicated empty PostgreSQL 17 cluster. Run db/bootstrap.sql once as administrator with psql variables migrator, api and worker supplied privately. Apply db/001.sql once as migrator in one transaction. Set API_URL and WORKER_URL to the respective PostgreSQL connection strings, APP_ENV=local and PORT=3000. Run npm start. GET /health/live and /health/ready should both return 200. Bind locally behind a proxy. Collect JSON stderr by request ID and alert on readiness failures. Production startup is disabled pending full configuration validation.

## Decisions

1. Shared PostgreSQL with forced RLS and composite tenant keys limits cross-company access even if a query misses a filter. Only trusted membership resolution may supply tenant IDs. Reserve schema changes for migrator.
2. Target Hono on Node with a separate job worker on Hetzner via Coolify. Use Vercel for previews and Cloudflare for storage. Pooling, queue retries, deployment and rollback still need hosted validation.
3. Defer payment selection until merchant jurisdiction and settlement requirements are known. Compare Paystack, Flutterwave and Stripe before stage 4. Keep entitlements independent of the provider.
4. Use opaque random session tokens in secure HttpOnly cookies with only hashes persisted. Recheck active membership per request and revoke sessions server-side. Require origin and CSRF checks on mutations.

## Hosted gate still open

Provision isolated staging with synthetic data. Enable managed PITR and monitor archive lag. Schedule `bash ops/nightly.sh` daily at 02:00 UTC on a restricted backup host with a PostgreSQL service profile that can dump all rows, age public recipient, AWS CLI credentials scoped to an independent R2 bucket, BACKUP_BUCKET and R2_ENDPOINT. Keep decryption keys separate. Alert on failures. Monthly, decrypt to an isolated environment, restore with pg_restore --exit-on-error into a fresh database with roles provisioned, reconcile deletions and verify tenant counts and runtime checks before recording evidence. Exercise managed point-in-time recovery separately. Local WAL archival is disposable.

Require successful hosted CI, staging, error monitoring and offsite recovery evidence before closing stage 0. Frontend blueprint 1.3 §16 requires a separate foundation proof with 50,000 contacts before feature rollout.
