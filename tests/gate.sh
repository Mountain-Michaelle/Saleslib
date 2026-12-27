#!/usr/bin/env bash
set -euo pipefail
export APP_ENV=test PORT=0
admin=$(openssl rand -hex 24)
api=$(openssl rand -hex 24)
worker=$(openssl rand -hex 24)
migrator=$(openssl rand -hex 24)
db=$(docker run -d --rm -p 127.0.0.1::5432 -e POSTGRES_PASSWORD="$admin" postgres:17-alpine -c archive_mode=on -c "archive_command=test ! -f /tmp/%f && cp %p /tmp/%f")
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
 docker exec -i "$db" psql -U migrator -d postgres -v ON_ERROR_STOP=1 -1 -f - < "$file"
done
node --test tests/isolation/e2e.ts
docker exec -u postgres "$db" sh -ec '
 pg_dump -Fc postgres > /tmp/backup.dump
 createdb restored
 pg_restore -e -d restored /tmp/backup.dump
 test "$(psql -At restored -c "select count(distinct tenant_id) from crm.probes")" = 2
 pg_basebackup -c fast -D /tmp/base -X stream
 pg_verifybackup /tmp/base
 psql -c "select pg_switch_wal()"
'
export API_URL="${API_URL%/*}/restored" WORKER_URL="${WORKER_URL%/*}/restored"
node --input-type=module -e 'import {connect,verify} from "@saleslib/db/gateway"; for(const [url,role] of [[process.env.API_URL,"sales_api"],[process.env.WORKER_URL,"sales_worker"]]){const pool=connect(url);await verify(pool,role);await pool.end()}'
