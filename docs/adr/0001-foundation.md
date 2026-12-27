# Foundation decisions

1. Shared PostgreSQL with forced RLS and composite tenant keys limits cross-company access even if a query misses a filter. Only trusted membership resolution may supply tenant IDs. Reserve schema changes for migrator.
2. Target Hono on Node with a separate job worker on Hetzner via Coolify. Use Vercel for previews and Cloudflare for storage. Pooling, queue retries, deployment and rollback still need hosted validation.
3. Defer payment selection until merchant jurisdiction and settlement requirements are known. Compare Paystack, Flutterwave and Stripe before stage 4. Keep entitlements independent of the provider.
4. Use opaque random session tokens in secure HttpOnly cookies with only hashes persisted. Recheck active membership per request and revoke sessions server-side. Require origin and CSRF checks on mutations.
