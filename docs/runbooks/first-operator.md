# First Saleslib platform administrator

Run this once from an interactive Linux or macOS terminal in the repository root after migration 15. Use Node 24 and install dependencies with `npm ci`. Supply the direct migration-role PostgreSQL connection as MIGRATOR_URL and the same 64-character hex SESSION_KEY used by the web service and worker through your trusted secret manager. Keep migration credentials out of web and worker environments.

Verify the worker has a functioning email sender, a verified domain and the correct public web address first in ALLOWED_ORIGINS. Check the web service has ENCRYPTION_KEY configured and that mail delivery jobs are running.

```sh
npm run createsuperuser
```

Enter an unused email address and a strong password of 12–128 characters. Input echo is disabled for the password. The transaction reserves the first administrator slot and queues a single-use claim link. It creates no usable operator session. A second invocation is refused even after expiry.

Open the email on the intended Saleslib domain within 24 hours. Enter the same setup password, sign in, enroll the authenticator and store recovery codes offline. Check Billing for operator controls. If delivery fails, investigate the verification job immediately. An expired bootstrap requires a reviewed recovery intervention. Never remove the guard or change verification fields to bypass it.

In Billing choose the access level and confirm with your password. Workspace users and administrators receive one-use links to join the current workspace. A replacement invitation invalidates the previous one. New platform operators instead receive approval for a new workspace through /signup. Share the signup URL with the approved person. They must finish email verification within 24 hours and enroll MFA on staging. A workspace administrator has no platform privileges.
