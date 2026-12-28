# Incident response

The on-call operator records the first UTC signal, release, region, affected routes, request IDs and scope in a restricted incident log. Assign a response lead and communications owner. Treat suspected cross-workspace reads, credential exposure and data loss as urgent even when /ready is green.

1. Stop the affected writes or isolate the service at ingress. Pause consumers for unsafe jobs. Preserve restricted audit records, provider event IDs, deployment history and recovery points. Record who collected each item and when. Keep customer data, tokens and raw request bodies out of tickets.
2. Establish the exposure window from the last known good event. Compare verified tenant IDs, permission changes, object access and provider logs. Revoke affected credentials and sessions. Escalate potential personal data exposure immediately to the privacy lead and counsel. Record applicable deadlines, affected customers, notification decisions and delivery evidence.
3. Use the [release](release.md), [rotation](rotation.md), [worker](worker.md) or [recovery](recovery.md) procedure. Validate repairs in isolation. Before restoring traffic verify tenant separation, current deletions, queue reconciliation and provider state. Reopen gradually and watch errors and latency.
4. Issue verified impact and recovery updates through the approved channel. Close only after confirming stability and recording outstanding risks, follow-up owners, dates and a regression test. Rehearse with synthetic data before pilot onboarding.
