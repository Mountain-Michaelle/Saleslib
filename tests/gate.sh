#!/usr/bin/env bash
set -euo pipefail
npm run build
bash tests/migrations/neon.sh
export APP_ENV=test PORT=0
admin=$(openssl rand -hex 24)
api=$(openssl rand -hex 24)
worker=$(openssl rand -hex 24)
migrator=$(openssl rand -hex 24)
db=$(docker run -d --rm -p 127.0.0.1::5432 -p 127.0.0.1::6432 -e POSTGRES_PASSWORD="$admin" "postgres:${PG_MAJOR:-17}-alpine" -c archive_mode=on -c "archive_command=test ! -f /tmp/%f && cp %p /tmp/%f")
trap 'docker stop -t 2 "$db" >/dev/null' EXIT
for i in {1..60}; do
 if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
 sleep .5
done
host=$(docker port "$db" 5432/tcp)
export API_URL="postgres://sales_api:$api@$host/postgres"
export WORKER_URL="postgres://sales_worker:$worker@$host/postgres"
export MIGRATOR_URL="postgres://migrator:$migrator@$host/postgres"
docker exec -i "$db" psql -U postgres -v ON_ERROR_STOP=1 -v api="$api" -v worker="$worker" -v migrator="$migrator" < infra/bootstrap.sql
for file in packages/db/migrations/[0-9]*.sql tests/isolation/probe.sql; do
 if [[ "$file" == packages/db/migrations/0014_reports.sql || "$file" == packages/db/migrations/0015_lifecycle.sql || "$file" == packages/db/migrations/0016_scheduler.sql || "$file" == packages/db/migrations/0017_admin.sql || "$file" == packages/db/migrations/0018_onboarding.sql || "$file" == packages/db/migrations/0019_email_first.sql ]]; then
  echo "Verify API and worker grants before report expansion"
  npm run db:check
 fi
 docker exec -i -e PGOPTIONS="-c lock_timeout=3s -c statement_timeout=30s" "$db" psql -U migrator -d postgres -v ON_ERROR_STOP=1 -1 -f - < "$file"
done
export TEST_TENANTS="$(node -p '[crypto.randomUUID(),crypto.randomUUID()].join(",")')"
npm run db:check
node --test tests/isolation/e2e.ts
node --test tests/authz/sessions.ts
node --test tests/authz/daily.ts
docker exec "$db" createdb -U postgres -O migrator independent_ledger
TEST_LEDGER="${MIGRATOR_URL%/*}/independent_ledger" node --test tests/authz/lifecycle.ts
node --test tests/authz/commercial.ts
node --test tests/authz/mfa.ts
node --test tests/authz/google.ts
# The next suite simulates separate clients from the same loopback address.
docker exec "$db" psql -U migrator -d postgres -v ON_ERROR_STOP=1 -c "TRUNCATE crm.login_limits"
node --test tests/authz/writes.ts
node --test tests/authz/leads.ts
node --test tests/isolation/records.ts
node --test tests/isolation/matrix.ts
bash tests/isolation/pooler.sh "$db"
bash tests/security/tls.sh "$db"
bash tests/migrations/encrypted.sh "$db"
docker exec -i -u postgres "$db" sh < tests/migrations/recovery.sh
export API_URL="${API_URL%/*}/restored" WORKER_URL="${WORKER_URL%/*}/restored"
export MIGRATOR_URL="${MIGRATOR_URL%/*}/restored"
DB_POOL_MAX=1 node --test tests/isolation/matrix.ts
node --test tests/performance/contacts.ts
node --test tests/authz/email.ts
if [[ "${PG_MAJOR:-17}" == 17 ]]; then
  npm ci --prefix tests/performance/lab --ignore-scripts
  npm audit --prefix tests/performance/lab --audit-level=high
  node tests/performance/lab/mobile.mjs
fi
