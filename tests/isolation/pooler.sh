#!/usr/bin/env bash
set -euo pipefail
db=$1
host=$(docker port "$db" 6432/tcp)
pool=$(docker run -d --rm --network "container:$db" --user postgres --entrypoint sh edoburu/pgbouncer:v1.24.1-p1 -c '
 while [ ! -f /tmp/ready ]; do sleep 0.1; done
 exec pgbouncer /tmp/pool.ini')
trap 'docker stop -t 2 "$pool" >/dev/null' EXIT
api=${API_URL#*sales_api:}
worker=${WORKER_URL#*sales_worker:}
docker exec -i "$pool" sh -c 'umask 077; cat > /tmp/users' <<USERS
"sales_api" "${api%%@*}"
"sales_worker" "${worker%%@*}"
USERS
docker exec -i "$pool" sh -c 'cat > /tmp/pool.ini; touch /tmp/ready' <<'INI'
[databases]
postgres = host=127.0.0.1 port=5432 dbname=postgres
[pgbouncer]
listen_addr = *
listen_port = 6432
auth_type = scram-sha-256
auth_file = /tmp/users
pool_mode = transaction
default_pool_size = 1
INI
for i in {1..20}; do
 if docker exec "$db" pg_isready -h 127.0.0.1 -p 6432 -U sales_api -d postgres >/dev/null; then break; fi
 sleep .2
done
echo 'Running isolation checks with one PgBouncer backend per role'
API_URL="${API_URL%@*}@$host/postgres" WORKER_URL="${WORKER_URL%@*}@$host/postgres" node --test tests/isolation/matrix.ts
