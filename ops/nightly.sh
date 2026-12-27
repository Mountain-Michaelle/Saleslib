#!/usr/bin/env bash
set -euo pipefail
# Run under a dedicated backup identity with PGSERVICE and AWS credentials.
: "${PGSERVICE:?}" "${AGE_RECIPIENT:?}" "${BACKUP_BUCKET:?}" "${R2_ENDPOINT:?}"
umask 077
file=$(mktemp)
trap 'rm -f "$file"' EXIT
pg_dump --format=custom | age -r "$AGE_RECIPIENT" > "$file"
aws --endpoint-url "$R2_ENDPOINT" s3 cp "$file" "s3://$BACKUP_BUCKET/saleslib/$(date -u +%FT%H%M%SZ).dump.age" --only-show-errors
