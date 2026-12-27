#!/bin/sh
# Runs as postgres inside the disposable database container only.
set -eu
pg_dump -Fc postgres > /tmp/backup.dump
createdb restored
pg_restore -e -d restored /tmp/backup.dump
test "$(psql -At restored -c 'select count(distinct tenant_id) from crm.probes')" = 2
pg_basebackup -c fast -D /tmp/base -X stream
pg_verifybackup /tmp/base
psql -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE public.recovery_marker (value integer);
INSERT INTO public.recovery_marker VALUES (1);
SELECT pg_create_restore_point('saleslib_before_change');
INSERT INTO public.recovery_marker VALUES (2);
SELECT pg_switch_wal();
SQL
cat >> /tmp/base/postgresql.auto.conf <<'CONF'
archive_mode=off
listen_addresses=''
unix_socket_directories='/tmp'
port=55432
restore_command='cp /tmp/%f %p'
recovery_target_name='saleslib_before_change'
recovery_target_action='promote'
CONF
touch /tmp/base/recovery.signal
pg_ctl -D /tmp/base -l /tmp/recovery.log -t 45 -w start || { tail /tmp/recovery.log; exit 1; }
trap 'pg_ctl -D /tmp/base -m fast stop' EXIT
for i in $(seq 1 45); do
 if [ "$(psql -h /tmp -p 55432 -Atc 'select pg_is_in_recovery()')" = f ]; then break; fi
 sleep 1
done
test "$(psql -h /tmp -p 55432 -Atc 'select not pg_is_in_recovery() and array_agg(value)=array[1] from public.recovery_marker')" = t
echo 'Named WAL restore point recovered, later write excluded'
