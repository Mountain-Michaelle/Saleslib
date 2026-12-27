CREATE TABLE crm.probes (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL,
 label text NOT NULL,
 PRIMARY KEY (tenant_id,id)
);
ALTER TABLE crm.probes ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.probes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.probes
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON crm.probes TO sales_api;
GRANT SELECT ON crm.probes TO sales_worker;
ALTER TABLE crm.probes ADD COLUMN parent_id uuid,
 ADD CONSTRAINT scoped_parent FOREIGN KEY (tenant_id,parent_id) REFERENCES crm.probes(tenant_id,id);
