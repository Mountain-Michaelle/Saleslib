# Tenant authorization

Use backend §9.1 as the initial policy. The authz module owns permission decisions, emits no events and imports no repositories. Use its public @saleslib/core/authz entry point. The actor and owner team memberships must be read from the current transaction. Reject unknown actions, revoked memberships and inactive tenants. Team changes affect visibility immediately. Keep records with their owners until reassignment.

Only a dedicated transfer flow can change an owner. Recheck the password for transfer and bulk export. Tenant and record decisions are necessary but insufficient for writes. Services must also enforce field allowlists, active destination membership, entitlements, limits and last-owner protection before mutation. The API binds sessions to a user and tenant membership. Deferred constraints protect the active owner. Record mutation services remain pending. Never accept a caller-supplied passwordRechecked flag.

Tests in tests/authz exercise the module directly. The session and audit routes also run through Chromium with disposable PostgreSQL fixtures.
