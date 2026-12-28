CREATE TABLE crm.notification_preferences (
 tenant_id uuid NOT NULL, membership_id uuid NOT NULL, channel text NOT NULL CHECK(channel IN ('email','in_app')), event_type text NOT NULL,enabled boolean NOT NULL,
 PRIMARY KEY (tenant_id,membership_id,channel,event_type),
 FOREIGN KEY(tenant_id,membership_id) REFERENCES crm.memberships(tenant_id,id)
);
ALTER TABLE crm.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.notification_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.notification_preferences
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON crm.notification_preferences TO sales_api;
CREATE TABLE crm.notifications (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),
 membership_id uuid NOT NULL, type text NOT NULL, entity_type text NOT NULL,entity_id uuid NOT NULL,read_at timestamptz,
 FOREIGN KEY (tenant_id,membership_id) REFERENCES crm.memberships(tenant_id,id),
 PRIMARY KEY (tenant_id,id)
);
ALTER TABLE crm.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.notifications
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON crm.notifications TO sales_api;
CREATE TABLE crm.files (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,updated_by uuid,version integer NOT NULL DEFAULT 1,FOREIGN KEY(tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id),FOREIGN KEY(tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id),
 object_key text NOT NULL,original_name text NOT NULL, content_type text NOT NULL DEFAULT 'text/csv',size_bytes bigint NOT NULL CHECK(size_bytes>=0),checksum_sha256 text NOT NULL,scan_status text NOT NULL DEFAULT 'pending' CHECK(scan_status IN ('pending','clean','infected','failed')), uploaded_by uuid NOT NULL,deleted_at timestamptz,deleted_by uuid,
 UNIQUE(tenant_id,object_key), FOREIGN KEY (tenant_id,uploaded_by) REFERENCES crm.memberships(tenant_id,id),
 PRIMARY KEY (tenant_id,id)
);
ALTER TABLE crm.files ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.files
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON crm.files TO sales_api;
CREATE TABLE crm.import_jobs (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,updated_by uuid,version integer NOT NULL DEFAULT 1,FOREIGN KEY(tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id),FOREIGN KEY(tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id),
 kind text NOT NULL CHECK(kind IN ('contacts','accounts','deals')),status text NOT NULL CHECK(status IN ('uploaded','validating','ready','applying','completed','completed_with_errors','failed','cancelled')),file_id uuid NOT NULL,file_checksum text NOT NULL,mapping jsonb NOT NULL,duplicate_policy text NOT NULL CHECK(duplicate_policy IN ('skip','update','create')),total_rows int NOT NULL DEFAULT 0,applied_rows int NOT NULL DEFAULT 0,skipped_rows int NOT NULL DEFAULT 0,failed_rows int NOT NULL DEFAULT 0,last_batch int NOT NULL DEFAULT 0,error_report_file_id uuid,started_at timestamptz,finished_at timestamptz,
 FOREIGN KEY (tenant_id,file_id) REFERENCES crm.files(tenant_id,id), FOREIGN KEY (tenant_id,error_report_file_id) REFERENCES crm.files(tenant_id,id),
 PRIMARY KEY (tenant_id,id)
);
ALTER TABLE crm.import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.import_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.import_jobs
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON crm.import_jobs TO sales_api;
CREATE TABLE crm.import_rows (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),

 import_job_id uuid NOT NULL,row_number int NOT NULL,raw jsonb NOT NULL,status text NOT NULL CHECK(status IN ('pending','applied','skipped','failed')),error_code text,created_record_type text,created_record_id uuid, FOREIGN KEY (tenant_id,import_job_id) REFERENCES crm.import_jobs(tenant_id,id),
 PRIMARY KEY (tenant_id,import_job_id,row_number)
);
ALTER TABLE crm.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.import_rows
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON crm.import_rows TO sales_api;
CREATE TABLE crm.export_jobs (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,updated_by uuid,version integer NOT NULL DEFAULT 1,FOREIGN KEY(tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id),FOREIGN KEY(tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id),
 kind text NOT NULL CHECK(kind IN ('contacts','accounts','deals')),filters jsonb NOT NULL,status text NOT NULL CHECK(status IN ('pending','completed','failed','expired')),file_id uuid,requested_by uuid NOT NULL,expires_at timestamptz NOT NULL, FOREIGN KEY (tenant_id,file_id) REFERENCES crm.files(tenant_id,id),FOREIGN KEY(tenant_id,requested_by) REFERENCES crm.memberships(tenant_id,id),
 PRIMARY KEY (tenant_id,id)
);
ALTER TABLE crm.export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.export_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.export_jobs
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON crm.export_jobs TO sales_api;
CREATE INDEX idx_notifications_member ON crm.notifications(tenant_id,membership_id,read_at,created_at);
CREATE INDEX idx_import_checksum ON crm.import_jobs(tenant_id,file_checksum);
CREATE INDEX idx_contact_email_search ON crm.contacts USING gin(tenant_id,email gin_trgm_ops);
CREATE INDEX idx_account_domain_search ON crm.accounts USING gin(tenant_id,domain gin_trgm_ops);
CREATE INDEX idx_deal_search ON crm.deals USING gin(tenant_id,title gin_trgm_ops);
CREATE INDEX idx_task_search ON crm.tasks USING gin(tenant_id,title gin_trgm_ops);
CREATE INDEX idx_activity_search ON crm.activities USING gin(tenant_id,subject gin_trgm_ops);
CREATE POLICY claim_metadata ON crm.outbox_events TO sales_worker USING (true) WITH CHECK (true);
GRANT SELECT(tenant_id,id,type,schema_version,status,attempts,max_attempts,available_at,claimed_by,lease_until,last_error_kind,last_error_at,dedupe_key,created_at,completed_at,dead_at),UPDATE(status,attempts,available_at,claimed_by,lease_until,last_error_kind,last_error_at,completed_at,dead_at) ON crm.outbox_events TO sales_worker;
GRANT SELECT ON crm.outbox_events TO sales_api;
GRANT SELECT,INSERT ON crm.usage_counters TO sales_api;
CREATE TABLE crm.email_suppressions (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),address_key bytea NOT NULL,
 provider text NOT NULL,event_id text NOT NULL,reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY (tenant_id,id),
 UNIQUE(tenant_id,provider,event_id)
);
CREATE INDEX idx_email_suppression ON crm.email_suppressions(tenant_id,address_key);
ALTER TABLE crm.email_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.email_suppressions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.email_suppressions
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT ON crm.email_suppressions TO sales_api;
UPDATE crm.schema_version SET version=9 WHERE version=8;
