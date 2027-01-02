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

## Stage 5 review

| Boundary | Current control | Remaining exposure |
| --- | --- | --- |
| Browser and identity | Argon2id, secure session cookies, origin checks, shared throttles, private pilot approval and email verification | Verify proxy client IP handling and email delivery on the deployed edge. Review pending workspace retention. |
| Authenticator and recovery | TOTP secrets encrypted with authenticated JWE, verified setup, single-use time steps and hashed recovery codes. Reset revokes sessions and preserves MFA. | Back up the encryption key separately. Test key rotation before replacement. Recovery without a code requires human review. |
| Platform operations | An independent operator grant and MFA protect queue metadata. Replays check the target state and audit the operator and reason. | Check alerts reach the operator. Keep job contents out of tickets. Restrict grant administration to the database administrator. |
| Billing | Signed events, unique provider IDs, subscription binding, scoped reconciliation and checkout retries | Rehearse with an actual test merchant account before enabling any live payment. Validate dispute delivery and provider errors. |
| Private storage | Scoped transfer credentials, separate encrypted archives and isolated restore checks | Verify retention policies and deletion handling before restoring any customer data. |

### Recovery without an authenticator

Try one saved recovery code first. A successful recovery consumes that code, revokes other sessions and sends a security notice. Other unused codes remain valid. Never request a code or password in a ticket. For a lost device without codes, open a restricted case and verify control of the registered address and the billing contact independently. Notify all current owners. Require a second owner's approval or a documented waiting period for a sole owner. Escalate disputes and freeze the request. Record evidence references and timestamps without storing credentials. No direct removal through database edits is authorized. Keep the account locked until an audited re-enrollment path is available.
