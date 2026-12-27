# Saleslib

Backend blueprint 4.2 §16, Stage 1 in progress. Hono exposes health, [verified-user sessions and audit history](docs/api/sessions.md). The isolation fixture lives in tests/isolation and never belongs in a deployed schema.

## Verification

Use Node 24.22.3, age (including age-keygen), Docker and Chromium. Run `npm ci`, `npm run check`, `npm audit --audit-level=high` and `npm test`. Set CHROMIUM_PATH if Chromium is outside /usr/bin. The gate creates a disposable PostgreSQL 17 server with random credentials, migrates from empty, tests the gateway and live Hono process, restores a logical backup into a new database, checks both roles again and verifies a physical backup. Docker removes the container on exit. Negative tests deliberately generate error logs for invalid policies and failed audit inserts.

For a persistent local database use a dedicated empty PostgreSQL 17 cluster. Run infra/bootstrap.sql once as administrator with psql variables migrator, api and worker supplied privately. Apply packages/db/migrations/*.sql in order once as migrator, one transaction per migration. Set API_URL and WORKER_URL to the respective PostgreSQL connection strings, APP_ENV=local and PORT=3000. Run npm start. GET /health/live and /health/ready should both return 200. Bind locally behind a proxy. Collect JSON stderr by request ID and alert on readiness failures. Production startup is disabled pending full configuration validation.

## Workspace layout

Backend §15.1 defines the repository. Frontend §4 refines apps/web with features instead of screens and shared/api-client for networking. Empty directories reserve boundaries for later milestones. Create v2 routes, contracts and tests together only for a breaking change.

- apps/api owns HTTP, apps/worker owns background work and apps/web owns browser code.
- packages/core owns business modules, packages/contracts versioned schemas, packages/db database access, packages/config runtime validation and packages/observability logging.
- tests contains cross-workspace checks. infra contains provisioning and backup scripts.

See [decisions](docs/adr/0001-foundation.md), [recovery](docs/runbooks/recovery.md) and the [changelog](docs/CHANGELOG.md).

## Stage 0 verification

See [PostgreSQL setup](docs/runbooks/postgresql.md), [threat model](docs/threat-model/README.md) and [gate evidence](docs/stage-0.md). The canonical probes are GET /health and GET /ready. Existing probe aliases remain supported. Set BUILD_SHA at build time. Run `PG_MAJOR=16 npm test` and `PG_MAJOR=17 npm test` for both CI targets.
