#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${AGE_RECIPIENT:?}" "${BACKUP_BUCKET:?}" "${R2_ENDPOINT:?}"
[[ "$R2_ENDPOINT" =~ ^https://[a-f0-9]{32}([.](eu|fedramp))?[.]r2[.]cloudflarestorage[.]com$ ]]
[[ "$BACKUP_BUCKET" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]]
[[ "$AGE_RECIPIENT" =~ ^age1[a-z0-9]{58}$ ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
file="$work/archive.age"
recipients=(-r "$AGE_RECIPIENT")
prefix=saleslib
if [[ ${RESTORE_DRILL:-false} == true ]]; then
 prefix=saleslib/drills
 age-keygen -o "$work/identity" 2>/dev/null
 recipients+=(-r "$(age-keygen -y "$work/identity")")
fi
if [[ -n "${NEON_ADMIN_URL:-}" ]]; then
 env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY node infra/dump.mjs | env -u NEON_ADMIN_URL age "${recipients[@]}" > "$file"
else
 pg_dump --format=custom --dbname="service=${PGSERVICE:?}" | age "${recipients[@]}" > "$file"
fi
unset NEON_ADMIN_URL
object="s3://$BACKUP_BUCKET/$prefix/$(date -u +%Y%m%dT%H%M%SZ)-${GITHUB_RUN_ID:-local}.dump.age"
aws --endpoint-url "$R2_ENDPOINT" s3 cp "$file" "$object" --only-show-errors
aws --endpoint-url "$R2_ENDPOINT" s3 cp "$object" "$work/download.age" --only-show-errors
cmp "$file" "$work/download.age"
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
echo 'Encrypted archive retrieved byte-for-byte from R2'
if [[ ${RESTORE_DRILL:-false} == true ]]; then
 bash infra/restore-drill.sh "$work/download.age" "$work/identity"
fi
