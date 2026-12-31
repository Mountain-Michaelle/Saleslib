# First Saleslib platform administrator

Run this once from an interactive Linux or macOS terminal in the repository root after migration 15. Use Node 24 and install dependencies with `npm ci`. Supply the direct migration-role PostgreSQL connection as MIGRATOR_URL and the same 64-character hex SESSION_KEY used by the web service and worker through your trusted secret manager. Keep migration credentials out of web and worker environments.

Verify the worker has a functioning email sender, a verified domain and the correct public web address first in ALLOWED_ORIGINS. Check the web service has ENCRYPTION_KEY configured and that mail delivery jobs are running.

```sh
npm run createsuperuser
```

Enter an unused email address and a strong password of 12–128 characters. Input echo is disabled for the password. The transaction reserves the first administrator slot and queues a single-use claim link. It creates no usable operator session. A second invocation is refused even after expiry.

Open the email on the intended Saleslib domain within 24 hours. Enter the same setup password, sign in, enroll the authenticator and store recovery codes offline. Check Admin for operator controls. If delivery fails, investigate the verification job immediately. An expired bootstrap requires a reviewed recovery intervention. Never remove the guard or change verification fields to bypass it.

In Admin → Grant access choose the access level and confirm with your password. Workspace users and administrators receive one-use links to join the current workspace. A replacement invitation invalidates the previous one. New platform operators instead receive approval for a new workspace through /signup. Share the signup URL with the approved person. They must finish email verification within 24 hours and enroll MFA on staging. A workspace administrator has no platform privileges.

## Console routing

On staging, leave ADMIN_HOST unset to serve /admin on the workspace host. Only MFA-verified platform operators may use the console. Workspace administrators have separate rights. Role changes are limited to non-owner members of the current workspace and revoke their workspace sessions.

For a dedicated deployment, provision a DNS hostname under a domain you control, attach it to the service and verify its TLS certificate before switching. Generate an unpredictable DNS label with `openssl rand -hex 16`. Set ADMIN_HOST to the full hostname without scheme or slash. Append its HTTPS origin to ALLOWED_ORIGINS with a comma, leaving the workspace origin first for verification links. Keep both services on the same deployment configuration. At the reverse proxy allow only the configured hosts, preserve the validated Host header and disallow direct access to the origin. Block tenant-controlled aliases. The console then lives at the dedicated host root. /admin is disabled everywhere and the main host cannot serve privileged APIs. Sign in separately on the console host. Hostnames can appear in certificate transparency logs and are not credentials.

Check both origins after deployment. Confirm workspace billing still works and a workspace-only session cannot access operations. The production environment remains gated by the existing startup contract.
