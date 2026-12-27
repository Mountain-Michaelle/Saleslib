# Staging recovery

The Guardrails workflow tests local restore from encrypted archives and a named WAL recovery point. The Neon job separately checks the hosted dump catalog. Neither proves managed PITR or recovery from Cloudflare.

## Activate offsite backups

1. Create a private Cloudflare R2 bucket dedicated to staging backups. Disable public access and use a bucket-scoped Object Read & Write token. Set retention and deletion protection independently of the application.
2. Generate an age identity on a trusted offline machine with `age-keygen -o staging.key`. For age 1.4 use `age-keygen -pq=false -o staging.key` for compatibility with the Ubuntu runner. Store the identity securely outside GitHub. Only the short public recipient from `age-keygen -y staging.key` belongs in GitHub.
3. In GitHub Settings → Environments → staging, add secrets R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. Keep NEON_ADMIN_URL restricted to provisioning and administrative backup steps. Set environment variables BACKUP_BUCKET, R2_ENDPOINT (HTTPS account S3 endpoint without a trailing slash) and AGE_RECIPIENT.
4. Dispatch Encrypted staging backup on main. Verify retrieval and byte comparison. After the first recovery drill set the **repository** Actions variable STAGING_BACKUPS to enabled to schedule 02:17 UTC daily. Monitor failures and missing runs externally. The workflow uses a direct endpoint and fails closed if the dump identity cannot read every row. Review backup access before creating forced-RLS product tables.
5. Monthly, retrieve an archive on an isolated trusted host and pipe age decryption into pg_restore with exit-on-error against a fresh database with matching roles. Reconcile deletions, check counts and run isolation tests before recording recovery time. Never restore over staging. Exercise a separate Neon restore branch and verify the configured recovery window. Target no more than five minutes of lost writes and restoration within hours.

Track hosted PITR, independent alerting, offsite drills and the runtime proof separately. These remain open.

For a controlled drill run Encrypted staging backup on main with restore_drill selected. This creates a separate object under saleslib/drills encrypted for the configured recipient and an extra one-run identity. The runner compares the download, decrypts it, restores crm into an isolated PostgreSQL instance and checks schema access. The temporary identity is removed on exit. Normal runs use only the configured recipient. Repeat with the offline identity under operator control to verify key custody.
