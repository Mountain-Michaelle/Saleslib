# Web foundation and pending identity decisions

The frontend blueprint §§3–5, 9 and 16 defines shared controls, CSS variables and CSS Modules. Use the requested Tailwind utilities through Vite for layout. Keep component rules in modules and theme values in CSS variables. Measure the output with npm run build. The combined sign-in and workspace scripts must fit 150 KB gzip, initial styles 30 KB and individual lazy entries 60 KB. No comparative size claim is assumed.

Run npm run build before npm start from the repository root. The Node server serves the SPA and API on one origin. The browser follows system appearance until overridden. A new user preference starts from the guest setting on that device. Credentials and session tokens stay out of local storage. Sign-in requires an existing verified user. The audit log requires owner or admin permission.

## Open for research

- Identify a narrowly scoped membership discovery mechanism for tenant switching under forced RLS. Test the switch with requests in flight and multiple tabs before enabling it.
- Map invitation issuance and acceptance to the seat ledger, locking and expiry rules. Determine the verification and reset mail delivery path and retry handling. The schema reserves open addresses until acceptance or revocation. Revoke expired invitations before reissuing. Keep invitation access and team writes closed. The contacts service reads only team and membership keys and team deletion state.
- Before broad CRM UI rollout, measure the contacts reference screen with 50,000 records and verify the remaining frontend §16 checks. The identity screen alone cannot demonstrate this.
