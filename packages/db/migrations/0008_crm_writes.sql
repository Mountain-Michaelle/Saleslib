CREATE TABLE crm.idempotency_keys (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 scope_kind text NOT NULL CHECK(scope_kind IN ('membership','lead_form')),
 scope_id uuid NOT NULL, endpoint text NOT NULL, key text NOT NULL, request_hash text NOT NULL,
 status_code integer, response_body jsonb,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 CONSTRAINT pk_idempotency PRIMARY KEY (tenant_id,scope_kind,scope_id,endpoint,key)
);
CREATE TABLE crm.domain_events (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 event_id uuid NOT NULL, type text NOT NULL, entity_type text NOT NULL, entity_id uuid NOT NULL,
 entity_version integer NOT NULL, visibility_owner_id uuid, visibility_team_id uuid, actor_membership_id uuid NOT NULL,
 request_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(), schema_version integer NOT NULL DEFAULT 1,
 CONSTRAINT pk_domain_events PRIMARY KEY (tenant_id,event_id),
 CONSTRAINT fk_domain_actor FOREIGN KEY (tenant_id,actor_membership_id) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_domain_owner FOREIGN KEY (tenant_id,visibility_owner_id) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_domain_team FOREIGN KEY (tenant_id,visibility_team_id) REFERENCES crm.teams(tenant_id,id) ON DELETE RESTRICT
);
CREATE TABLE crm.outbox_events (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 id uuid NOT NULL DEFAULT gen_random_uuid(), type text NOT NULL, schema_version integer NOT NULL DEFAULT 1,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','claimed','done','failed','dead','resolved')),
 attempts integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL, available_at timestamptz NOT NULL DEFAULT now(),
 claimed_by text, lease_until timestamptz, last_error_kind text, last_error_at timestamptz, dedupe_key text,
 created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, dead_at timestamptz, payload jsonb NOT NULL,
 CONSTRAINT pk_outbox PRIMARY KEY (tenant_id,id)
);
CREATE UNIQUE INDEX uq_outbox_dedupe ON crm.outbox_events(tenant_id,dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX idx_outbox_available ON crm.outbox_events(status,available_at);

ALTER TABLE crm.idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.idempotency_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.idempotency_keys
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE crm.domain_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.domain_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.domain_events
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

ALTER TABLE crm.outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.outbox_events
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON crm.accounts TO sales_api;
GRANT SELECT,INSERT,UPDATE ON crm.deals TO sales_api;
GRANT SELECT,INSERT,UPDATE ON crm.tasks TO sales_api;
GRANT SELECT,INSERT,UPDATE ON crm.activities TO sales_api;
GRANT SELECT,INSERT,UPDATE ON crm.pipelines TO sales_api;
GRANT SELECT,INSERT,UPDATE ON crm.tags TO sales_api;
GRANT SELECT,INSERT,UPDATE ON crm.lead_sources TO sales_api;
GRANT SELECT,INSERT,UPDATE,DELETE ON crm.pipeline_stages TO sales_api;
GRANT SELECT,INSERT,DELETE ON crm.account_tags TO sales_api;
GRANT SELECT,INSERT,DELETE ON crm.deal_tags TO sales_api;
GRANT SELECT,INSERT,DELETE ON crm.contact_tags TO sales_api;
GRANT SELECT,INSERT ON crm.deal_stage_history TO sales_api;
GRANT SELECT,INSERT ON crm.record_assignment_history TO sales_api;
GRANT SELECT,INSERT ON crm.contact_consent_events TO sales_api;
GRANT INSERT ON crm.domain_events TO sales_api;
GRANT INSERT ON crm.outbox_events TO sales_api;
GRANT SELECT,INSERT,UPDATE ON crm.idempotency_keys TO sales_api;
GRANT INSERT,UPDATE ON crm.contacts TO sales_api;
GRANT SELECT ON crm.currencies TO sales_api;
GRANT SELECT ON crm.tenant_settings TO sales_api;

GRANT SELECT(id,tenant_id,first_name,last_name,search_name,owner_id,team_id,account_id,email,phone_e164,whatsapp_e164,job_title,lifecycle_status,source_id,deleted_at,version,created_by,created_at,updated_at,last_contacted_at,consent_marketing,consent_at,unsubscribed_at) ON crm.contacts TO sales_api;
GRANT SELECT(name) ON crm.teams TO sales_api;
GRANT SELECT(tenant_id,plan_id,status) ON crm.subscriptions TO sales_api;
GRANT SELECT(plan_id,key,int_value) ON crm.plan_entitlements TO sales_api;
GRANT SELECT(tenant_id,metric_key,value),UPDATE(value,updated_at) ON crm.usage_counters TO sales_api;
GRANT UPDATE(timezone,locale,default_currency,labels,business_hours,updated_at,updated_by,version) ON crm.tenant_settings TO sales_api;
UPDATE crm.schema_version SET version=8 WHERE version=7;
