# Workspace export and offboarding

Owners can request Entire workspace (JSON) under Transfers → Export with password confirmation. The private download expires in seven days. Verify the archive before relinquishing access. Records are grouped by section and retain IDs. Clean transfer files are embedded as Base64 by file ID. Superseded workspace archives, unscanned or deleted binaries, credential material, raw provider payloads, internal job state and storage keys are excluded. Treat the archive as confidential. The current in-memory format rejects archives above 128 MiB. Escalate failed exports before cancellation and place a hold until resolved.

## Prepare an independent ledger

Use a separate PostgreSQL database outside the CRM restore boundary. Run infra/ledger.sql there once as its owner. Configure durable backups and monitor availability independently. Create a restricted login named sales_ledger in the database provider and grant only the following.

```sql
GRANT USAGE ON SCHEMA recovery TO sales_ledger;
GRANT SELECT ON recovery.holds,recovery.deletions TO sales_ledger;
GRANT INSERT(tenant_id) ON recovery.deletions TO sales_ledger;
```

Use a direct connection for DELETION_LEDGER_URL. The runner uses session-level advisory locks, which require a stable connection. Only the designated hold administrator may change recovery.holds. Insert the tenant UUID before a retention or legal review. Verify the hold committed before relying on it. A hold cannot undo a deletion already underway.

## Schedule a restricted job

Create a dedicated sales_offboard login on the CRM database. Grant the following as the migration role after migration 15.

```sql
GRANT USAGE ON SCHEMA crm TO sales_offboard;
GRANT EXECUTE ON FUNCTION crm.purge_candidates(integer),crm.freeze_workspace(uuid,integer),
 crm.purge_objects(uuid),crm.finish_purge(uuid,text[]) TO sales_offboard;
```

Create a Render Cron Job from main in the database region. Use Node 24, build with `npm ci`, run `npm run offboard` daily and enable failure alerts. Configure OFFBOARD_URL for the restricted CRM login, DELETION_LEDGER_URL, OFFBOARD_RETENTION_DAYS (an approved whole number of days at least 30), CRM_R2_ENDPOINT, CRM_R2_BUCKET, CRM_R2_ACCESS_KEY_ID and CRM_R2_SECRET_ACCESS_KEY. Scope storage permissions to transfer objects. Keep backup credentials separate. Use the same command under a Hetzner scheduler after migration.

Before enabling the schedule, rehearse with disposable data. Review cancellations predating migration 15 separately. Only new transitions into cancelling are routed automatically. Active subscriptions, live job leases, reactivation and holds prevent a new freeze. Expired trials remain suspended until cancellation. The job freezes access, records the deletion decision independently, removes private objects and then deletes CRM rows transactionally. Repeated runs retry unfinished cleanup. Global platform accounts and shared identities remain separate. A recorded decision alone does not establish completed erasure. Verify object removal, foreign key dependencies, backup expiry and residual legal obligations.

## Isolated recovery

On a detached copy, apply migrations through 15. Disable outbound access and jobs. Set ISOLATED_RESTORE_URL to that copy's migration login and DELETION_LEDGER_URL to the independent ledger. Confirm the actual host and database identity independently. Remove any production database credentials from the recovery process.

```sh
RESTORE_ISOLATED=yes npm run offboard -- --replay
```

This mode removes resurrected workspace rows for recorded decisions. It never contacts R2. Reconcile object storage independently before reopening. Investigate every failure or conflicting hold. Run twice, confirm zero additional deletions on the second pass and follow the [recovery checks](recovery.md).
