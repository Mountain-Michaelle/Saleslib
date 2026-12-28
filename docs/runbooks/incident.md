# Incident response

The on-call operator records the first UTC signal, release, region, affected routes, request IDs and scope in a restricted incident log. Assign a response lead and communications owner. Treat suspected cross-workspace reads, credential exposure and data loss as urgent even when /ready is green.

1. Stop the affected writes or isolate the service at ingress. Pause consumers for unsafe jobs. Preserve restricted audit records, provider event IDs, deployment history and recovery points. Record who collected each item and when. Keep customer data, tokens and raw request bodies out of tickets.
2. Establish the exposure window from the last known good event. Compare verified tenant IDs, permission changes, object access and provider logs. Revoke affected credentials and sessions. Escalate potential personal data exposure immediately to the privacy lead and counsel. Record applicable deadlines, affected customers, notification decisions and delivery evidence.
3. Use the [release](release.md), [rotation](rotation.md), [worker](worker.md) or [recovery](recovery.md) procedure. Validate repairs in isolation. Before restoring traffic verify tenant separation, current deletions, queue reconciliation and provider state. Reopen gradually and watch errors and latency.
4. Issue verified impact and recovery updates through the approved channel. Close only after confirming stability and recording outstanding risks, follow-up owners, dates and a regression test. Rehearse with synthetic data before pilot onboarding.

## Finding potentially affected tenants

Export the affected UTC window of API JSON logs into a restricted directory. Include successful responses since a disclosure may return HTTP 200. Narrow the provider query by implicated build, route or request ID where justified. Run this on the selected newline-delimited JSON. Parsing errors require investigation before using the results.

```sh
set -eo pipefail
umask 077
jq -r 'select(.actor=="member" and (.status|type)=="number")
  | .tenant_id | strings
  | select(test("^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$"))' requests.ndjson |
  LC_ALL=C sort -u > potentially-affected.txt
```

This identifies requesting workspaces only. Separately trace any disclosed records to their owning workspaces through the authorized incident process. Correlate anonymous failures by request ID, check job and object access history and record coverage gaps. Never infer no impact solely from an empty result. Restrict the combined list to responders and the privacy lead.

## Sole owner locked out

Recommend two owners during onboarding. Start with password recovery and a saved MFA recovery code. Never ask for the password, authenticator seed or code. When all recovery methods are lost, keep MFA enforced and open a restricted case.

1. Verify authority through the pre-existing billing contact and an independent organization channel. Record verification method, tenant ID, actor and reason. Reject email-only claims, replacement contact details supplied during the incident and ambiguous ownership.
2. Notify every existing owner through their established address before changes. Apply a documented cooling-off delay, record its end time and suspend the request for any objection, failed notice or suspected takeover. Require an independent reviewer. If the recovery policy or delay is unapproved, keep the case pending.
3. Use only an approved audited recovery flow scoped to that workspace. Require revocation of compromised sessions, fresh verification and MFA enrollment, notices to all owners and an audit entry for each decision. A shared user account may have access to other workspaces. Never clear global MFA flags, grant operator privileges or impersonate a user to resolve a case.
4. Confirm access with the verified owner. Record completion and review other workspace exposure. Until assisted recovery tooling is approved and rehearsed, escalate unresolved cases to the security lead and leave privileges unchanged.
