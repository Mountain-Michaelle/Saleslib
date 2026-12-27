#!/usr/bin/env bash
# Inputs are a downloaded age archive and the disposable drill identity.
set -euo pipefail
db=$(docker run -d --rm --network none -e POSTGRES_PASSWORD="$(openssl rand -hex 32)" postgres:18-alpine)
trap 'docker stop -t 2 "$db" >/dev/null' EXIT
for i in {1..60}; do
 if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
 sleep .5
done
docker exec -i "$db" psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE migrator;
CREATE ROLE sales_api;
CREATE ROLE sales_worker;
CREATE DATABASE recovered;
\connect recovered
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA public;
CREATE SCHEMA crm AUTHORIZATION migrator;
GRANT USAGE ON SCHEMA crm TO sales_api, sales_worker;
SQL
age -d -i "$2" "$1" | docker exec -i "$db" pg_restore -U postgres --exit-on-error --single-transaction --schema=crm -d recovered
docker exec -i "$db" psql -U postgres -v ON_ERROR_STOP=1 -d recovered <<'SQL'
SET ROLE sales_api;
SELECT version FROM crm.schema_version;
DO $$
BEGIN
 IF (SELECT count(*) FROM crm.schema_version WHERE version>=1) <> 1
 OR has_table_privilege('crm.schema_version','UPDATE')
 OR EXISTS (SELECT FROM pg_class WHERE relnamespace='crm'::regnamespace AND relkind='r' AND relowner<>'migrator'::regrole)
 THEN RAISE EXCEPTION 'Unexpected restored schema or permissions'; END IF;
END $$;
SQL
echo 'Decrypted the downloaded archive and restored the CRM schema, ownership and runtime grants'
