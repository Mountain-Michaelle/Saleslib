#!/usr/bin/env bash
set -euo pipefail
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
age-keygen -o "$work/identity" 2>/dev/null
recipient=$(age-keygen -y "$work/identity")
[[ "$recipient" =~ ^age1[a-z0-9]+$ ]]
docker exec -u postgres "$1" pg_dump -Fc postgres | age -r "$recipient" > "$work/archive.age"
if [[ "${PG_MAJOR:-17}" == 17 ]]; then bash infra/restore-drill.sh "$work/archive.age" "$work/identity"; fi
age -d -i "$work/identity" "$work/archive.age" | docker exec -i -u postgres "$1" sh -ec 'cat >/tmp/backup.dump'
echo 'Encrypted database archive decrypted for the restore drill'
