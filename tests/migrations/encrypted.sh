#!/usr/bin/env bash
set -euo pipefail
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
age-keygen -o "$work/identity" 2>/dev/null
recipient=$(age-keygen -y "$work/identity")
[[ "$recipient" =~ ^age1[a-z0-9]+$ ]]
# Include the grants installed after migrations by db:provision.
docker exec -i "$1" psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE sales_offboard NOLOGIN NOINHERIT;
GRANT USAGE ON SCHEMA crm TO sales_offboard;
GRANT EXECUTE ON FUNCTION crm.purge_candidates(integer),crm.freeze_workspace(uuid,integer),
 crm.purge_objects(uuid),crm.finish_purge(uuid,text[]) TO sales_offboard;
SQL
docker exec -u postgres "$1" pg_dump -Fc postgres | age -r "$recipient" > "$work/archive.age"
if [[ "${PG_MAJOR:-17}" == 17 ]]; then bash infra/restore-drill.sh "$work/archive.age" "$work/identity"; fi
age -d -i "$work/identity" "$work/archive.age" | docker exec -i -u postgres "$1" sh -ec 'cat >/tmp/backup.dump'
echo 'Encrypted database archive decrypted for the restore drill'
