#!/usr/bin/env bash
set -euo pipefail
# Sourced by the disposable Neon rehearsal only.
(
 tmp=$(mktemp -d)
 trap 'rm -rf "$tmp"' EXIT
 age-keygen -o "$tmp/key" 2>/dev/null
 export AGE_RECIPIENT="$(age-keygen -y "$tmp/key")"
 docker exec "$db" createdb -U postgres -O staging_owner ledger
 export LEDGER_ADMIN_URL="${NEON_ADMIN_URL%/*}/ledger"
 if LEDGER_ADMIN_URL="$NEON_ADMIN_URL" node infra/provision.ts --local-rehearsal;then exit 1;fi
 for run in 1 2; do
 node infra/provision.ts --local-rehearsal
 age -d -i "$tmp/key" offboarding.env.age >"$tmp/urls$run"
 done
 cmp "$tmp/urls1" "$tmp/urls2"
 grep -q '^OFFBOARD_URL=postgresql://sales_offboard:' "$tmp/urls1"
 grep -q '^DELETION_LEDGER_URL=postgresql://sales_ledger:' "$tmp/urls1"
 OFFBOARD_KEY_VERSION=2 node infra/provision.ts --local-rehearsal --rotate
 test "$(docker exec "$db" psql -U postgres -d ledger -Atc 'select count(*) from recovery.schema_history')" = 1
 docker exec "$db" psql -U postgres -d ledger -c 'GRANT DELETE ON recovery.deletions TO sales_ledger'
 if OFFBOARD_KEY_VERSION=2 node infra/provision.ts --local-rehearsal;then exit 1;fi
 rm -f offboarding.env.age
)
