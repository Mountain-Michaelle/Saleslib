# Workspace export and offboarding

Owners can request Entire workspace (JSON) under Transfers → Export with password confirmation. The private download expires in seven days. Verify the archive before relinquishing access. Records are grouped by section and retain IDs. Clean transfer files are embedded as Base64 by file ID. Superseded workspace archives, unscanned or deleted binaries, credential material, raw provider payloads, internal job state and storage keys are excluded. Treat the archive as confidential. The current in-memory format rejects archives above 128 MiB. Escalate failed exports before cancellation and place a hold until resolved.

## Provision from GitHub Actions

Use a dedicated Neon project outside the CRM restore boundary. Enable independent backups and monitoring there. On GitHub, configure staging environment secrets NEON_ADMIN_URL, MIGRATOR_PASSWORD and LEDGER_ADMIN_URL. Verify that the AGE_RECIPIENT staging variable matches the trusted offline age identity before dispatch. This recipient can decrypt the runtime credentials. Protect changes to the workflow, main branch and staging settings accordingly.

Run Guardrails on main via Actions → Run workflow. Pushes containing the marker `[neon-stage0]` run the same staging step after both PostgreSQL test jobs. The job runs `npm run db:provision`, checks the independent schema history and trigger, creates restricted logins and grants, verifies actual connections and reports aggregate candidate and hold counts. A manually installed recovery schema without history requires review. Never drop an existing ledger to clear a migration error.

Download the saleslib-render-offboarding artifact within seven days. Extract it on a trusted machine. Decrypt locally with the matching offline identity in a private directory.

```sh
umask 077
age -d -i /path/to/staging.key -o .env.offboarding offboarding.env.age
```

On Windows, extract the ZIP before decryption. Use a private folder with age installed. The following PowerShell example assumes the original age identity is named staging.key. Adjust the paths to the actual files. PowerShell does not use a trailing backslash for line continuation.

```powershell
Get-ChildItem -Force | Select-Object Name,Length
$key = (Get-Item -LiteralPath '.\staging.key' -ErrorAction Stop).FullName
$archive = (Get-Item -LiteralPath '.\offboarding.env.age' -ErrorAction Stop).FullName
age-keygen -y "$key"
```

The last command derives the public recipient locally. Compare it with AGE_RECIPIENT in the staging environment. If it fails, check for a hidden .txt extension, a directory with the same name, or a file containing only the public recipient. Use the original private identity. Never paste its contents into a ticket. If the public recipient matches, use a fresh destination.

```powershell
if (Test-Path -LiteralPath '.\.env.offboarding') { throw 'Choose a new output filename first.' }
age -d -i "$key" -o .\.env.offboarding "$archive"
if ($LASTEXITCODE -ne 0) { throw 'Decryption failed.' }
```

Import both entries into the dedicated Render Cron Job via Environment → Add from .env. Remove the plaintext file after import. Never upload the private identity or share the decrypted file. Rerun Guardrails to regenerate an expired artifact.

The two passwords are derived separately with HKDF-SHA256 from the high-entropy MIGRATOR_PASSWORD secret, the target host and database, role name and OFFBOARD_KEY_VERSION (default 1). Changing those inputs requires coordinated rotation. Normal runs never reset existing passwords. For rotation, pause scheduling, increment OFFBOARD_KEY_VERSION in staging and use a trusted operator shell with the matching secrets and version to run `npm run db:provision -- --rotate`. Refresh both Render credentials, verify the preview and resume scheduling. If interrupted, rerun with the same version. Each database transaction is independent.

Only the designated ledger administrator should insert or release holds in recovery.holds. Verify the hold committed before relying on it. A hold cannot undo a deletion already underway. Use direct connections for ledger operations because legal holds use session-level locking.

## Use an external HTTP scheduler

After migration 0016, set OFFBOARD_CRON_TOKEN on the API to 32 random bytes encoded as 64 hex characters. Keep this token separate from other secrets. Without it the route is disabled.

On a single Render web service set OFFBOARD_RUNNER=api, OFFBOARD_MODE=preview and OFFBOARD_RETENTION_DAYS=30. Supply the direct OFFBOARD_URL and DELETION_LEDGER_URL from the decrypted artifact on this service. If using a separate worker instead, set OFFBOARD_RUNNER=worker and the restricted URLs and mode on that worker only. Keep the existing WORKER_URL and CRM R2 configuration. Restart after saving.

Schedule an empty HTTPS POST to /internal/v1/cron/offboarding on the API at 04:00 UTC daily. Set the Authorization header to Bearer followed by a space and the token. Enable certificate verification and disable redirects. Never put secrets in the URL or give database credentials to the scheduler. Disable any duplicate command-line schedule.

Test once and inspect the runner logs for offboarding.completed with dryRun true. HTTP 202 indicates queued or running work. A repeat request that UTC day returns 200 after completion. A second trigger five minutes later can help wake a sleeping service. A sleeping service cannot process jobs until awake. Investigate 503 or persistent 202 in runner logs. The scheduler cannot set mode or select workspaces.

## Schedule a restricted job

Create a Render Cron Job from main in the database region. Use Node 24, build with `npm ci`, start with `npm run offboard -- --dry-run` daily and enable failure alerts. Configure OFFBOARD_URL for the restricted CRM login, DELETION_LEDGER_URL, OFFBOARD_RETENTION_DAYS (an approved whole number of days at least 30), CRM_R2_ENDPOINT, CRM_R2_BUCKET, CRM_R2_ACCESS_KEY_ID and CRM_R2_SECRET_ACCESS_KEY. Scope storage permissions to transfer objects. Keep backup credentials separate. Use the same command under a Hetzner scheduler after migration.

Rehearse with disposable data. Check the dry run reports the expected candidate and held counts. It does not access R2, freeze workspaces or evaluate every eligibility condition. After approving the retention policy and checking R2 permissions, change the command to `npm run offboard` for live deletion. Review cancellations predating migration 15 separately. Only new transitions into cancelling are routed automatically. Active subscriptions, live job leases, reactivation and holds prevent a new freeze. Expired trials remain suspended until cancellation. The job freezes access, records the deletion decision independently, removes private objects and then deletes CRM rows transactionally. Repeated runs retry unfinished cleanup. Global platform accounts and shared identities remain separate. A recorded decision alone does not establish completed erasure. Verify object removal, foreign key dependencies, backup expiry and residual legal obligations.

## Isolated recovery

On a detached copy, apply migrations through 15. Disable outbound access and jobs. Set ISOLATED_RESTORE_URL to that copy's migration login and DELETION_LEDGER_URL to the independent ledger. Confirm the actual host and database identity independently. Remove any production database credentials from the recovery process.

```sh
RESTORE_ISOLATED=yes npm run offboard -- --replay
```

This mode removes resurrected workspace rows for recorded decisions. It never contacts R2. Reconcile object storage independently before reopening. Investigate every failure or conflicting hold. Run twice, confirm zero additional deletions on the second pass and follow the [recovery checks](recovery.md).
