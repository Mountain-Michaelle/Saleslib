# Check transactional mail

Use a dedicated sending subdomain verified in the provider dashboard. In GitHub → Settings → Environments → staging → Environment variables, enter the following public configuration using the records assigned by the provider. Replace the example values.

| Variable | Example | Source |
| --- | --- | --- |
| EMAIL_FROM | alerts@mail.example.org | Exact sender configured on the Render worker |
| EMAIL_ORG_DOMAIN | example.org | Registered organizational domain |
| EMAIL_RETURN_PATH_DOMAIN | send.mail.example.org | Full DNS name on the provider's SPF record |
| EMAIL_DKIM_SELECTOR | resend | Part before ._domainkey on the signing record |
| EMAIL_PROVIDER | resend | Provider on the worker |

Run Actions → Staging email DNS → Run workflow on main. The same variables work locally with `npm run email:check`. No API token is required and no message is sent. The check looks for one SPF policy, a published signing key, DMARC at the sender or organizational domain, and the Resend return-path MX when applicable. It checks record structure only. Check the exact values against the provider dashboard before changing any DNS records. Merge changes into the existing SPF policy instead of creating a second SPF record.

After verification, use a controlled mailbox and the normal invitation flow. Inspect Authentication-Results for DKIM, SPF and DMARC passes, verify the actual signing and envelope domains and confirm the link reaches the intended staging host. Verify the signed bounce and complaint webhook with provider test events and confirm suppression before onboarding customers. Keep delivery keys, message links, recipient addresses and full headers out of build logs.
