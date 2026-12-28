# First pilot operator

Only a database administrator should perform these steps. Record the account owner's explicit authorization and verify the intended environment and address independently. Use psql as the migration role on the direct connection. Stop if an operator exists. Keep all SQL output in the restricted change record.

For a new account only, enter the approved address at the prompt.

```sql
\prompt 'Approved operator email: ' address
INSERT INTO crm.pilot_access(email)
SELECT lower(trim(:'address')) WHERE NOT EXISTS (SELECT FROM crm.operators)
ON CONFLICT(email) DO UPDATE SET expires_at=excluded.expires_at
WHERE pilot_access.used_at IS NULL
RETURNING expires_at;
```

Have the operator visit /signup within 14 days, verify the email, sign in, enroll an authenticator and store recovery codes offline. If verification email fails, check the worker and Resend delivery record. Never set verification flags manually.

Confirm identity again before granting platform privileges. In the same psql session run the following transaction. Expect exactly one returned ID. If zero, investigate eligibility and leave access unchanged.

```sql
BEGIN;
LOCK TABLE crm.operators IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO crm.operators(user_id)
SELECT u.id FROM crm.users u
WHERE u.email=lower(trim(:'address')) AND u.email_verified_at IS NOT NULL
AND u.status='active' AND NOT EXISTS (SELECT FROM crm.operators)
AND EXISTS (SELECT FROM crm.mfa_credentials m WHERE m.user_id=u.id
            AND m.verified_at IS NOT NULL AND m.revoked_at IS NULL)
RETURNING user_id;
COMMIT;
```

Record the grant, then sign out and sign back in with MFA. Verify the operator controls in Billing. Approve subsequent pilot signups there. Tenant ownership alone never authorizes operator access.
