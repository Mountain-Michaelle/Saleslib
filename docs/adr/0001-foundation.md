# Foundation decisions

1. Shared PostgreSQL with forced RLS and composite tenant keys limits cross-company access even if a query misses a filter. Only trusted membership resolution may supply tenant IDs. Reserve schema changes for migrator.
2. Target Hono on Node with a separate job worker on Hetzner via Coolify. Use Vercel for previews and Cloudflare for storage. Pooling, queue retries, deployment and rollback still need hosted validation.
3. Defer payment selection until merchant jurisdiction and settlement requirements are known. Compare Paystack, Flutterwave and Stripe before stage 4. Keep entitlements independent of the provider.
4. Use opaque random session tokens in secure HttpOnly cookies with only hashes persisted. Recheck active membership per request and revoke sessions server-side. Require origin and CSRF checks on mutations.

5. Use random UUIDv4 for Stage 0 identifiers. Node 24 and the PostgreSQL 16 and 17 matrix support it without extensions. Reconsider UUIDv7 after proving generation and ordering across all targets.
6. Deploy API and separate worker in the database region. The local proof covers direct and pooled transactions, health checks and recovery. Approval still requires hosted queue claims, retries, scheduler, shutdown, rollback, capacity and cost evidence. Keep Vercel for previews.
