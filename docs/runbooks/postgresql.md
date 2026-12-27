# PostgreSQL setup

Use a dedicated database and separate projects for staging and production. Use synthetic data only on staging. Confirm the host allows custom roles, forced RLS and PITR. The API and worker must never use the provider administrator login.

1. Connect directly as a provisioning administrator. Run infra/bootstrap.sql once with psql ON_ERROR_STOP in a single transaction, supplying the three passwords through private psql variables. Managed services may require temporary membership in migrator to create its schema. If the provider controls public schema privileges, have its administrator verify those separately. Do not apply cluster-wide changes to shared projects.
2. Connect directly as migrator. Apply packages/db/migrations in numeric order once per version with lock_timeout 3s and statement_timeout 30s. Use schema version 1 for this release. Keep migrations and backups off transaction poolers. Never deploy tests/isolation/probe.sql.
3. Set API_URL and WORKER_URL securely for the two restricted roles. Percent-encode reserved characters in credentials. Replace the example tokens below. Use the actual project host, region, database, port and user suffix shown by the provider.
4. Run `npm run db:check` against the intended runtime URLs. It verifies both catalogs and executes a read-only query in a scoped transaction per role. It does not provision or seed data. Run the isolation matrix only on disposable fixtures.
5. Run `npm start` with APP_ENV=local and PORT=3000 for local probes. For staging see packages/config/index.ts for mandatory keys, origins, release SHA and provider settings. Production is deliberately unavailable.

| Endpoint | API_URL pattern |
| --- | --- |
| Local | `postgres://sales_api:PASSWORD@127.0.0.1:5432/saleslib` |
| Neon | `postgresql://sales_api:PASSWORD@ENDPOINT-pooler.REGION.aws.neon.tech/neondb?sslmode=require&channel_binding=require` |
| Supabase direct | `postgresql://sales_api:PASSWORD@db.PROJECT.supabase.co:5432/postgres?sslmode=verify-full` |
| Supabase transaction pool | `postgresql://sales_api.PROJECT:PASSWORD@POOLER_HOST:6543/postgres?sslmode=require` |

Use sales_worker in the worker URL. Direct Supabase connections may need IPv6. If unavailable use the provider's session pool for administration where supported. Remote TLS always validates the server certificate. For private roots set NODE_EXTRA_CA_CERTS to the trusted provider CA file before starting Node. The pg driver enables SCRAM channel binding when offered but cannot enforce a binding-only policy. Use endpoints requiring SCRAM-PLUS if that guarantee is necessary.

DB_POOL_MAX defaults to 4 per pool. Budget two pools per API replica plus worker, migrations, monitoring and administrative headroom. Start with 1 per pool for previews. Set transaction timeouts locally and avoid session state and named prepared statements. A successful direct connection alone does not certify a hosted pooler.
