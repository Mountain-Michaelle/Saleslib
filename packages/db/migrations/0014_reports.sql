CREATE TABLE crm.problem_reports (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),request_id uuid NOT NULL,
 screen text NOT NULL,release text NOT NULL,note text,consented_at timestamptz NOT NULL,
 PRIMARY KEY (tenant_id,id),FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id)
);
ALTER TABLE crm.problem_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.problem_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.problem_reports USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE(note) ON crm.problem_reports TO sales_api;
UPDATE crm.schema_version SET version=14 WHERE version=13;
