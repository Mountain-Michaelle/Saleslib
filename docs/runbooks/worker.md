# Handling failed jobs

The platform operator owns dead jobs. Use a verified operator account with MFA. In Admin → Overview, open Worker queue. Check the oldest ready job, retries and dead jobs against worker logs. Record the affected time window, tenant IDs, job IDs, error kinds and last successful completion. Never copy payloads, credentials, email addresses or verification links into incident notes.

1. For an outage, restore connectivity or credentials and verify the provider health first. For a code defect, reproduce with synthetic data, deploy the tested correction and check both worker and API readiness.
2. Check external outcomes using provider references before retrying an email, payment or file operation. A timeout alone does not prove failure. Escalate an uncertain outcome. Preserve the original idempotency key.
3. Select one dead job. Choose replay only for an active workspace after fixing the cause. Give the incident reference and reason. Replay preserves the job ID and returns it to the normal queue. If the state changed, refresh before deciding again.
4. Resolve permanently only after confirming the work is obsolete. Record why. The operator decision is audited in the affected workspace.
5. Check the next worker cycle and the end result. Investigate any repeated failure. Include queue age, retry count, affected tenants and outstanding work in the handoff.

Run the rehearsal against disposable PostgreSQL using the test gate. The MFA suite checks role denial, payload redaction, replay, stale replay rejection, permanent resolution and audit history.
