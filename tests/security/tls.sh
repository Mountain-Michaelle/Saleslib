#!/usr/bin/env bash
set -euo pipefail
db=$1
cert=$(mktemp -d)
trap 'rm -rf "$cert"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
 -addext 'subjectAltName=IP:127.0.0.1,DNS:localhost' -keyout "$cert/key" -out "$cert/crt" 2>/dev/null
docker cp "$cert/key" "$db:/tmp/test.key"
docker cp "$cert/crt" "$db:/tmp/test.crt"
docker exec "$db" chown postgres /tmp/test.key /tmp/test.crt
docker exec "$db" chmod 600 /tmp/test.key
docker exec -i -u postgres "$db" psql -v ON_ERROR_STOP=1 <<'SQL'
ALTER SYSTEM SET ssl_cert_file='/tmp/test.crt';
ALTER SYSTEM SET ssl_key_file='/tmp/test.key';
ALTER SYSTEM SET ssl=on;
SELECT pg_reload_conf();
SQL
for i in {1..20}; do
 if [[ $(docker exec -u postgres "$db" psql -Atc "show ssl") == on ]]; then break; fi
 sleep .25
done
if [[ $(docker exec -u postgres "$db" psql -Atc "show ssl") != on ]]; then docker logs "$db" 2>&1 | tail -8; exit 1; fi
NODE_EXTRA_CA_CERTS="$cert/crt" node --input-type=module <<'JS'
import {connect,verify} from '@saleslib/db/gateway'
import assert from 'node:assert/strict'
const pool=connect(process.env.API_URL+'?sslmode=require&channel_binding=require')
try{
 await verify(pool,'sales_api')
 assert.equal((await pool.query('select ssl from pg_stat_ssl where pid=pg_backend_pid()')).rows[0].ssl,true)
 console.log('Verified TLS and role over PostgreSQL')
}finally{await pool.end()}
JS
