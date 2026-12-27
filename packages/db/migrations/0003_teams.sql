CREATE TABLE crm.teams (
 name text NOT NULL,
 deleted_at timestamptz, deleted_by uuid,
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 PRIMARY KEY (tenant_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,deleted_by) REFERENCES crm.memberships(tenant_id,id)
);
CREATE UNIQUE INDEX teams_name ON crm.teams(tenant_id,lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE crm.team_members (
 tenant_id uuid NOT NULL, team_id uuid NOT NULL, membership_id uuid NOT NULL,
 is_lead boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,team_id,membership_id),
 FOREIGN KEY (tenant_id,team_id) REFERENCES crm.teams(tenant_id,id),
 FOREIGN KEY (tenant_id,membership_id) REFERENCES crm.memberships(tenant_id,id)
);

CREATE TABLE crm.invitations (
 email text NOT NULL, role text NOT NULL CHECK(role IN ('admin','manager','rep','read_only')),
 team_id uuid, token_hash bytea NOT NULL UNIQUE,
 expires_at timestamptz NOT NULL DEFAULT (now()+interval '14 days'),
 accepted_at timestamptz, revoked_at timestamptz,
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 PRIMARY KEY (tenant_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,team_id) REFERENCES crm.teams(tenant_id,id)
);
-- Revoke an expired open invitation in the reissue transaction.
CREATE UNIQUE INDEX invitations_open ON crm.invitations(tenant_id,lower(email))
 WHERE accepted_at IS NULL AND revoked_at IS NULL;

ALTER TABLE crm.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.teams FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.teams
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE crm.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.team_members FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.team_members
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE crm.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.invitations
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

UPDATE crm.schema_version SET version=3 WHERE version=2;
