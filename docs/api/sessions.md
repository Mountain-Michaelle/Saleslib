# Stage 1 session and audit API

The identity module owns global users, login counters, sessions and security events. It checks the default tenant and current membership before issuing a session and rechecks the binding on every authenticated request. Only administrators and owners can read audit events. Session writes append redacted audit and security records in the same transaction.

| Method | Path | Required access |
| --- | --- | --- |
| POST | /api/v1/sessions | Verified active user with email and password, active membership and tenant |
| GET | /api/v1/sessions/current | Live session |
| DELETE | /api/v1/sessions/current | Live session |
| GET | /api/v1/audit-events | Live session and audit permission. Use next_cursor as cursor for the next page |

Use the same-origin client in apps/web/src/shared/api-client. Writes require an allowed Origin and X-CSRF set to 1. Keep the 12-hour __Host-saleslib session cookie HttpOnly. Login issues a new opaque credential. Do not retry it automatically. Authenticated responses are no-store and include X-Tenant-Id. Discard a mismatched response. Error codes and request IDs appear in the error envelope. Rate limits are stored in PostgreSQL and apply per account and socket IP over 15 minutes. Configure trusted ingress before relying on IP limits behind a proxy.

The isolated browser test provisions synthetic users. No user or password is seeded on Neon. The web build provides sign-in, audit and contacts. Registration, verification delivery, resets, invitation and team management and tenant switching remain pending. Before public access, enforce MFA for privileged users, encrypt TOTP secrets, require a verified first code and support single-use hashed backup codes. Password resets must preserve MFA and revoke sessions. Lost-factor recovery needs delayed email notification and second-owner approval or a waiting period.
