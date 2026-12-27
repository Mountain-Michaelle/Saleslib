-- Global identities exist before tenant resolution. No runtime role can provision them.
CREATE TABLE crm.users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL CHECK(email=lower(btrim(email))),
 password_hash text NOT NULL,
 email_verified_at timestamptz,
 status text NOT NULL CHECK(status IN ('active','locked','disabled')),
 default_tenant_id uuid NOT NULL,
 last_login_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX users_email ON crm.users(lower(email));
GRANT SELECT(id,email,password_hash,email_verified_at,status,default_tenant_id,version),
 UPDATE(last_login_at,updated_at,version) ON crm.users TO sales_api;

CREATE TABLE crm.tenants (
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL GENERATED ALWAYS AS (id) STORED,
 name text NOT NULL, slug text NOT NULL CHECK(slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND slug NOT IN ('admin','api','www','support','status')),
 status text NOT NULL CHECK(status IN ('provisioning','active','past_due','suspended','cancelling','purged')),
 status_changed_at timestamptz NOT NULL DEFAULT now(), region text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 version integer NOT NULL DEFAULT 1, PRIMARY KEY (tenant_id,id), UNIQUE(tenant_id)
);
CREATE UNIQUE INDEX tenant_slug ON crm.tenants(lower(slug));
GRANT SELECT ON crm.tenants TO sales_api;

CREATE TABLE crm.memberships (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES crm.users(id),
 role text NOT NULL CHECK(role IN ('owner','admin','manager','rep','read_only')),
 status text NOT NULL CHECK(status IN ('invited','active','suspended','removed')),
 invited_by uuid, joined_at timestamptz, removed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, version integer NOT NULL DEFAULT 1,
 PRIMARY KEY (tenant_id,id), UNIQUE(tenant_id,user_id), UNIQUE(user_id,id), UNIQUE(tenant_id,user_id,id),
 FOREIGN KEY (tenant_id,invited_by) REFERENCES crm.memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id)
);
CREATE INDEX membership_status ON crm.memberships(tenant_id,status);
GRANT SELECT ON crm.memberships TO sales_api;

CREATE TABLE crm.sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
 active_membership_id uuid NOT NULL, tenant_id uuid NOT NULL, token_hash bytea NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 last_seen_at timestamptz NOT NULL DEFAULT now(), ip inet, user_agent text, mfa_verified_at timestamptz,
 revoked_at timestamptz, revoked_reason text,
 FOREIGN KEY (user_id,active_membership_id) REFERENCES crm.memberships(user_id,id),
 FOREIGN KEY (tenant_id,user_id,active_membership_id) REFERENCES crm.memberships(tenant_id,user_id,id)
);
CREATE INDEX active_sessions ON crm.sessions(user_id) WHERE revoked_at IS NULL;
GRANT SELECT,INSERT,UPDATE(revoked_at,revoked_reason,last_seen_at) ON crm.sessions TO sales_api;

CREATE TABLE crm.security_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES crm.users(id),
 type text NOT NULL, ip inet, user_agent text, request_id uuid NOT NULL,
 details jsonb NOT NULL DEFAULT '{}', occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_history ON crm.security_events(user_id,occurred_at);
GRANT INSERT ON crm.security_events TO sales_api;
CREATE TABLE crm.login_limits (
 key bytea PRIMARY KEY, attempts integer NOT NULL, expires_at timestamptz NOT NULL
);
GRANT SELECT,INSERT,UPDATE ON crm.login_limits TO sales_api;

CREATE TABLE crm.audit_events (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 actor_type text NOT NULL CHECK(actor_type IN ('user','worker','scheduler','billing','support','system')),
 actor_membership_id uuid, action text NOT NULL, entity_type text NOT NULL, entity_id uuid NOT NULL,
 changes jsonb NOT NULL DEFAULT '{}', request_id uuid NOT NULL, ip inet,
 occurred_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id,id),
 FOREIGN KEY (tenant_id,actor_membership_id) REFERENCES crm.memberships(tenant_id,id)
);
CREATE INDEX audit_time ON crm.audit_events(tenant_id,occurred_at);
CREATE INDEX audit_entity ON crm.audit_events(tenant_id,entity_type,entity_id);
GRANT SELECT,INSERT ON crm.audit_events TO sales_api;

ALTER TABLE crm.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.tenants
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE crm.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.memberships
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE crm.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.audit_events
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
UPDATE crm.schema_version SET version=2 WHERE version=1;

-- Serialize competing owner changes on the tenant row. Defer the check so
-- provisioning and an ownership transfer can add a replacement in the same transaction.
CREATE FUNCTION crm.require_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE target uuid;
BEGIN
 IF TG_TABLE_NAME='tenants' THEN
  target:=NEW.tenant_id;
 ELSE
  target:=OLD.tenant_id;
 END IF;
 PERFORM 1 FROM crm.tenants WHERE tenant_id=target AND status='active' FOR UPDATE;
 IF FOUND AND NOT EXISTS (SELECT 1 FROM crm.memberships
    WHERE tenant_id=target AND role='owner' AND status='active') THEN
  RAISE EXCEPTION 'active tenant needs an active owner' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION crm.require_owner() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER tenant_owner AFTER INSERT OR UPDATE OF status ON crm.tenants
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION crm.require_owner();
CREATE CONSTRAINT TRIGGER retain_owner AFTER UPDATE OR DELETE ON crm.memberships
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.role='owner' AND OLD.status='active')
 EXECUTE FUNCTION crm.require_owner();

CREATE FUNCTION crm.revoke_membership_sessions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 UPDATE crm.sessions SET revoked_at=now(),revoked_reason='membership revoked'
 WHERE active_membership_id=NEW.id AND tenant_id=NEW.tenant_id AND revoked_at IS NULL;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.revoke_membership_sessions() FROM PUBLIC;
CREATE TRIGGER membership_revoked AFTER UPDATE OF status ON crm.memberships
 FOR EACH ROW WHEN (NEW.status <> 'active') EXECUTE FUNCTION crm.revoke_membership_sessions();
