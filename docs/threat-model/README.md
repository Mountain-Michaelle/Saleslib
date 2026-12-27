# Stage 0 threat model

Review whenever a trust boundary changes. Anonymous browsers reach the HTTP probes. The Node API uses restricted PostgreSQL connections, optionally through a transaction pooler. The migrator and backup operator are separate privileged actors. Future browser sessions, scheduler, workers, object storage and provider callbacks introduce additional boundaries.

| Actor and asset | Control | Remaining risk and evidence |
| --- | --- | --- |
| Malicious tenant reading customer data | Transaction-local tenant, forced RLS, scoped keys | Arbitrary SQL can change context. Keep SQL inside repositories and bind tenant only from verified membership in Stage 1. See isolation matrix. |
| Compromised worker or insider escalating privileges | Distinct logins, restricted grants and catalog checks | A privileged administrator can alter policies. Audit administrator access separately. See negative grant and policy tests. |
| Anonymous attacker stealing sessions or passwords | Planned opaque tokens, hashed credentials, CSRF and throttling | Login unavailable. Require session revocation and takeover tests before enabling it. |
| Malicious user submitting an import | Planned size caps, validation and formula-safe export | Keep import disabled until hostile file and quota tests pass. |
| Forged callback changing billing records | Planned signature verification and idempotent processing | Require replay and reconciliation drills before payment integration. |
| Compromised application exposing integration credentials | Restrict environment access, omit payloads and keys from logs, verify remote TLS | Process compromise still exposes credentials. Rehearse rotation before enabling integrations. |
| Backup operator losing customer data | Independent encrypted dumps and continuous WAL recovery | Local restore and PITR drills cover PostgreSQL only. Verify hosted retention, separate key custody and object recovery before onboarding. |
