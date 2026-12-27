# Hosted gate still open

Provision isolated staging with synthetic data. Enable managed PITR and monitor archive lag. Schedule `bash infra/nightly.sh` daily at 02:00 UTC on a restricted backup host with a PostgreSQL service profile that can dump all rows, age public recipient, AWS CLI credentials scoped to an independent R2 bucket, BACKUP_BUCKET and R2_ENDPOINT. Keep decryption keys separate. Alert on failures. Monthly, decrypt to an isolated environment, restore with pg_restore --exit-on-error into a fresh database with roles provisioned, reconcile deletions and verify tenant counts and runtime checks before recording evidence. Exercise managed point-in-time recovery separately. Local WAL archival is disposable.

Require successful hosted CI, staging, error monitoring and offsite recovery evidence before closing stage 0. Frontend blueprint 1.3 §16 requires a separate foundation proof with 50,000 contacts before feature rollout.
