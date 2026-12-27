#!/usr/bin/env bash
set -euo pipefail
admin=$(openssl rand -hex 24)
db=$(docker run -d --rm -p 127.0.0.1::5432 -e POSTGRES_PASSWORD="$admin" "postgres:${PG_MAJOR:-17}-alpine")
trap 'docker stop -t 2 "$db" >/dev/null' EXIT
for i in {1..60}; do
 if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
 sleep .5
done
docker exec -i "$db" psql -U postgres -v ON_ERROR_STOP=1 -v pass="$admin" <<'SQL'
CREATE ROLE staging_owner LOGIN CREATEROLE PASSWORD :'pass';
CREATE DATABASE staging OWNER staging_owner;
SQL
export NEON_ADMIN_URL="postgresql://staging_owner:$admin@$(docker port "$db" 5432/tcp)/staging"
export MIGRATOR_PASSWORD="$(openssl rand -hex 24)%@:"
export SALES_API_PASSWORD="$(openssl rand -hex 24)'?#"
export SALES_WORKER_PASSWORD="$(openssl rand -hex 24)"
node infra/neon.ts --local-rehearsal
node infra/neon.ts --local-rehearsal
test "$(docker exec "$db" psql -U postgres -d staging -Atc "select count(*) from pg_tables where schemaname='crm' and tablename like 'stage0_%'")" = 0
