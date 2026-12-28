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
source tests/migrations/provision.sh
docker exec -i "$db" psql -U postgres -d staging -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
INSERT INTO crm.tenants(name,slug,status,region) VALUES ('Trial','trial','active','eu'),('Existing','existing','active','eu'),('Paused','paused','suspended','eu');
INSERT INTO crm.users(email,password_hash,default_tenant_id,status,email_verified_at)
 SELECT slug||'@example.org','unused',tenant_id,'active',now() FROM crm.tenants;
INSERT INTO crm.memberships(tenant_id,user_id,role,status)
 SELECT default_tenant_id,id,'owner','active' FROM crm.users;
COMMIT;
INSERT INTO crm.subscriptions(tenant_id,plan_id,status)
 SELECT tenant_id,p.id,'expired' FROM crm.tenants t CROSS JOIN crm.plans p WHERE t.slug='existing' AND p.code='pilot';
SQL
export NEON_ADMIN_URL="postgresql://postgres:$admin@$(docker port "$db" 5432/tcp)/staging"
for expected in 1 0; do
 STAGING_TRIALS=true node infra/neon.ts --local-rehearsal | grep -F "Active staging workspaces 2 new pilot trials $expected"
done
test "$(docker exec "$db" psql -U postgres -d staging -Atc "select count(*) from crm.usage_counters u join crm.tenants t using(tenant_id) where t.slug='trial' and ((metric_key='contacts' and value=0) or (metric_key='seats' and value=1))")" = 2
test "$(docker exec "$db" psql -U postgres -d staging -Atc "select count(*) from crm.subscriptions")" = 2
test "$(docker exec "$db" psql -U postgres -d staging -Atc "select count(*) from pg_tables where schemaname='crm' and tablename like 'stage0_%'")" = 0
