#!/usr/bin/env bash
# Hosted rehearsal. Only encrypted bytes reach disk, and no archive leaves the runner.
set -euo pipefail
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
age-keygen -o "$work/identity" 2>/dev/null
recipient=$(age-keygen -y "$work/identity")
node infra/dump.mjs | env -u NEON_ADMIN_URL age -r "$recipient" > "$work/archive.age"
unset NEON_ADMIN_URL
age -d -i "$work/identity" "$work/archive.age" |
 docker run --rm -i postgres:18-alpine pg_restore --list > "$work/catalog"
grep -q 'TABLE DATA crm schema_version ' "$work/catalog"
echo 'Neon dump encrypted, decrypted and schema version entry verified'
