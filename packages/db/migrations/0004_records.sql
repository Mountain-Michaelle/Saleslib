-- Backend §§10.1, 10.3 and 10.4a. Runtime grants follow service authorization tests.
CREATE TABLE crm.currencies (
 code text CONSTRAINT pk_currencies PRIMARY KEY,
 name text NOT NULL,
 minor_unit_digits smallint NOT NULL,
 CONSTRAINT ck_currency_code CHECK (code ~ '^[A-Z]{3}$'),
 CONSTRAINT ck_currency_digits CHECK (minor_unit_digits >= 0)
);
INSERT INTO crm.currencies VALUES
 ('NGN','Nigerian naira',2), ('USD','US dollar',2),
 ('JPY','Japanese yen',0), ('KWD','Kuwaiti dinar',3);

CREATE TABLE crm.lead_sources (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 name text NOT NULL,
 kind text NOT NULL,
 is_active boolean NOT NULL,
 CONSTRAINT pk_lead_sources PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_lead_sources_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_lead_sources_created_by FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_lead_sources_updated_by FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_lead_sources_kind CHECK (kind IN ('ad','form','referral','walk_in','other'))
);
ALTER TABLE crm.lead_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.lead_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.lead_sources
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE UNIQUE INDEX uq_active_sources ON crm.lead_sources(tenant_id,lower(name)) WHERE is_active;

CREATE TABLE crm.accounts (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 deleted_at timestamptz,
 deleted_by uuid,
 owner_id uuid NOT NULL,
 team_id uuid,
 name text NOT NULL,
 domain text,
 industry text,
 phone_e164 text,
 website text,
 address_line1 text,
 address_line2 text,
 city text,
 state text,
 country text,
 postal_code text,
 description text,
 last_activity_at timestamptz,
 CONSTRAINT pk_accounts PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_accounts_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_accounts_created_by FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_accounts_updated_by FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_accounts_deleted_by FOREIGN KEY (tenant_id,deleted_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_accounts_owner_id FOREIGN KEY (tenant_id,owner_id) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_accounts_team_id FOREIGN KEY (tenant_id,team_id) REFERENCES crm.teams(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_accounts_phone CHECK (phone_e164 ~ '^[+][1-9][0-9]{1,14}$')
);
CREATE INDEX idx_accounts_owner_id ON crm.accounts(tenant_id,owner_id);
ALTER TABLE crm.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.accounts
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE INDEX idx_accounts_name ON crm.accounts(tenant_id,lower(name));
CREATE TABLE crm.contacts (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 deleted_at timestamptz,
 deleted_by uuid,
 owner_id uuid NOT NULL,
 team_id uuid,
 account_id uuid,
 first_name text,
 last_name text,
 search_name text GENERATED ALWAYS AS (lower(btrim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')))) STORED,
 email text,
 phone_e164 text,
 whatsapp_e164 text,
 job_title text,
 lifecycle_status text NOT NULL,
 source_id uuid,
 consent_marketing boolean NOT NULL DEFAULT false,
 consent_at timestamptz,
 consent_text text,
 unsubscribed_at timestamptz,
 last_contacted_at timestamptz,
 CONSTRAINT pk_contacts PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_contacts_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_contacts_account_id FOREIGN KEY (tenant_id,account_id) REFERENCES crm.accounts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_contacts_source_id FOREIGN KEY (tenant_id,source_id) REFERENCES crm.lead_sources(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_contacts_created_by FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_contacts_updated_by FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_contacts_deleted_by FOREIGN KEY (tenant_id,deleted_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_contacts_owner_id FOREIGN KEY (tenant_id,owner_id) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_contacts_team_id FOREIGN KEY (tenant_id,team_id) REFERENCES crm.teams(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_contacts_phone CHECK (phone_e164 ~ '^[+][1-9][0-9]{1,14}$'),
 CONSTRAINT ck_contacts_whatsapp CHECK (whatsapp_e164 ~ '^[+][1-9][0-9]{1,14}$'),
 CONSTRAINT ck_contacts_email CHECK (email=lower(btrim(email)) AND length(email)<=254),
 CONSTRAINT ck_contacts_status CHECK (lifecycle_status IN ('new','contacted','qualified','converted','lost')),
 CONSTRAINT uq_contact_account UNIQUE (tenant_id,account_id,id)
);
CREATE INDEX idx_contacts_owner_id ON crm.contacts(tenant_id,owner_id);
CREATE INDEX idx_contacts_lifecycle_status ON crm.contacts(tenant_id,lifecycle_status);
CREATE INDEX idx_contacts_phone_e164 ON crm.contacts(tenant_id,phone_e164);
ALTER TABLE crm.contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.contacts
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE INDEX idx_contacts_email ON crm.contacts(tenant_id,lower(email));
CREATE INDEX idx_contacts_trgm ON crm.contacts USING gin(tenant_id,search_name gin_trgm_ops);
CREATE INDEX idx_accounts_trgm ON crm.accounts USING gin(tenant_id,name gin_trgm_ops);
CREATE TABLE crm.pipelines (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 deleted_at timestamptz,
 deleted_by uuid,
 name text NOT NULL,
 is_default boolean NOT NULL,
 CONSTRAINT pk_pipelines PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_pipelines_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_pipelines_created_by FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_pipelines_updated_by FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_pipelines_deleted_by FOREIGN KEY (tenant_id,deleted_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT
);
ALTER TABLE crm.pipelines ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.pipelines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.pipelines
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE UNIQUE INDEX uq_default_pipeline ON crm.pipelines(tenant_id) WHERE is_default AND deleted_at IS NULL;
CREATE TABLE crm.pipeline_stages (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 pipeline_id uuid NOT NULL,
 name text NOT NULL,
 position integer NOT NULL,
 kind text NOT NULL,
 probability numeric NOT NULL,
 CONSTRAINT pk_pipeline_stages PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_pipeline_stages_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_pipeline_stages_pipeline_id FOREIGN KEY (tenant_id,pipeline_id) REFERENCES crm.pipelines(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_pipeline_stages_created_by FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_pipeline_stages_updated_by FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_pipeline_stages_kind CHECK (kind IN ('open','won','lost')),
 CONSTRAINT ck_pipeline_stages_probability CHECK (probability BETWEEN 0 AND 100),
 CONSTRAINT uq_pipeline_stage UNIQUE (tenant_id,pipeline_id,id),
 CONSTRAINT uq_stage_position UNIQUE (tenant_id,pipeline_id,position) DEFERRABLE
);
ALTER TABLE crm.pipeline_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.pipeline_stages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.pipeline_stages
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.deals (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 deleted_at timestamptz,
 deleted_by uuid,
 owner_id uuid NOT NULL,
 team_id uuid,
 pipeline_id uuid NOT NULL,
 stage_id uuid NOT NULL,
 account_id uuid,
 contact_id uuid,
 title text NOT NULL,
 amount_minor bigint,
 currency text,
 expected_close_date date,
 stage_changed_at timestamptz NOT NULL,
 closed_at timestamptz,
 lost_reason text,
 source_id uuid,
 CONSTRAINT pk_deals PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_deals_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_deals_account_id FOREIGN KEY (tenant_id,account_id) REFERENCES crm.accounts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deals_contact_id FOREIGN KEY (tenant_id,contact_id) REFERENCES crm.contacts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deals_source_id FOREIGN KEY (tenant_id,source_id) REFERENCES crm.lead_sources(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deals_created_by FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deals_updated_by FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deals_deleted_by FOREIGN KEY (tenant_id,deleted_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deals_owner_id FOREIGN KEY (tenant_id,owner_id) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deals_team_id FOREIGN KEY (tenant_id,team_id) REFERENCES crm.teams(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_deals_money CHECK ((amount_minor IS NULL) = (currency IS NULL)),
 CONSTRAINT fk_deal_stage FOREIGN KEY (tenant_id,pipeline_id,stage_id) REFERENCES crm.pipeline_stages(tenant_id,pipeline_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deal_contact_account FOREIGN KEY (tenant_id,account_id,contact_id) REFERENCES crm.contacts(tenant_id,account_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deal_currency FOREIGN KEY (currency) REFERENCES crm.currencies(code) ON DELETE RESTRICT
);
CREATE INDEX idx_deals_stage_id ON crm.deals(tenant_id,stage_id);
CREATE INDEX idx_deals_owner_id ON crm.deals(tenant_id,owner_id);
CREATE INDEX idx_deals_expected_close_date ON crm.deals(tenant_id,expected_close_date);
ALTER TABLE crm.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.deals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.deals
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.activities (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 deleted_at timestamptz,
 deleted_by uuid,
 account_id uuid,
 contact_id uuid,
 deal_id uuid,
 type text NOT NULL,
 direction text NOT NULL,
 subject text,
 body text,
 status text NOT NULL,
 scheduled_at timestamptz,
 completed_at timestamptz,
 timeline_at timestamptz GENERATED ALWAYS AS (coalesce(completed_at,scheduled_at)) STORED,
 duration_minutes integer,
 outcome text,
 source text NOT NULL,
 CONSTRAINT pk_activities PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_activities_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_activities_account_id FOREIGN KEY (tenant_id,account_id) REFERENCES crm.accounts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_activities_contact_id FOREIGN KEY (tenant_id,contact_id) REFERENCES crm.contacts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_activities_deal_id FOREIGN KEY (tenant_id,deal_id) REFERENCES crm.deals(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_activities_created_by FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_activities_updated_by FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_activities_deleted_by FOREIGN KEY (tenant_id,deleted_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_activities_type CHECK (type IN ('call','email','meeting','note')),
 CONSTRAINT ck_activities_direction CHECK (direction IN ('inbound','outbound','none')),
 CONSTRAINT ck_activities_status CHECK ((status='planned' AND scheduled_at IS NOT NULL) OR (status='completed' AND completed_at IS NOT NULL) OR status='cancelled'),
 CONSTRAINT ck_activities_notes CHECK (type NOT IN ('email','note') OR status='completed'),
 CONSTRAINT ck_activities_source CHECK (source IN ('user','system','import','form')),
 CONSTRAINT ck_activities_links CHECK (num_nonnulls(account_id,contact_id,deal_id)>0)
);
CREATE INDEX idx_activities_contact_id_timeline_at ON crm.activities(tenant_id,contact_id,timeline_at);
CREATE INDEX idx_activities_deal_id_timeline_at ON crm.activities(tenant_id,deal_id,timeline_at);
ALTER TABLE crm.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.activities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.activities
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.tasks (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 deleted_at timestamptz,
 deleted_by uuid,
 account_id uuid,
 contact_id uuid,
 deal_id uuid,
 title text NOT NULL,
 notes text,
 due_at timestamptz,
 remind_at timestamptz,
 reminder_sent_at timestamptz,
 status text NOT NULL,
 priority text NOT NULL,
 source text NOT NULL,
 assignee_id uuid NOT NULL,
 assigned_at timestamptz NOT NULL,
 completed_at timestamptz,
 completed_by uuid,
 cancelled_at timestamptz,
 cancelled_by uuid,
 CONSTRAINT pk_tasks PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_tasks_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_account_id FOREIGN KEY (tenant_id,account_id) REFERENCES crm.accounts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_contact_id FOREIGN KEY (tenant_id,contact_id) REFERENCES crm.contacts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_deal_id FOREIGN KEY (tenant_id,deal_id) REFERENCES crm.deals(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_assignee_id FOREIGN KEY (tenant_id,assignee_id) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_completed_by FOREIGN KEY (tenant_id,completed_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_cancelled_by FOREIGN KEY (tenant_id,cancelled_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_created_by FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_updated_by FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tasks_deleted_by FOREIGN KEY (tenant_id,deleted_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_tasks_status CHECK (status IN ('open','done','cancelled')),
 CONSTRAINT ck_tasks_open CHECK (status <> 'open' OR num_nonnulls(completed_at,completed_by,cancelled_at,cancelled_by)=0),
 CONSTRAINT ck_tasks_priority CHECK (priority IN ('low','normal','high')),
 CONSTRAINT ck_tasks_source CHECK (source IN ('user','system'))
);
CREATE INDEX idx_tasks_assignee_id_status_due_at ON crm.tasks(tenant_id,assignee_id,status,due_at);
ALTER TABLE crm.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.tasks
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.deal_stage_history (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 changed_by uuid,
 changed_at timestamptz NOT NULL,
 reason text,
 request_id uuid NOT NULL,
 deal_id uuid NOT NULL,
 from_pipeline_id uuid,
 from_stage_id uuid,
 to_pipeline_id uuid NOT NULL,
 to_stage_id uuid NOT NULL,
 deal_version integer NOT NULL,
 CONSTRAINT pk_deal_stage_history PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_deal_stage_history_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_deal_stage_history_deal_id FOREIGN KEY (tenant_id,deal_id) REFERENCES crm.deals(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deal_stage_history_changed_by FOREIGN KEY (tenant_id,changed_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_deal_stage_history_source CHECK ((from_pipeline_id IS NULL) = (from_stage_id IS NULL)),
 CONSTRAINT fk_history_from_stage FOREIGN KEY (tenant_id,from_pipeline_id,from_stage_id) REFERENCES crm.pipeline_stages(tenant_id,pipeline_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_history_to_stage FOREIGN KEY (tenant_id,to_pipeline_id,to_stage_id) REFERENCES crm.pipeline_stages(tenant_id,pipeline_id,id) ON DELETE RESTRICT
);
CREATE INDEX idx_deal_stage_history_deal_id_changed_at ON crm.deal_stage_history(tenant_id,deal_id,changed_at);
CREATE INDEX idx_deal_stage_history_to_stage_id_changed_at ON crm.deal_stage_history(tenant_id,to_stage_id,changed_at);
ALTER TABLE crm.deal_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.deal_stage_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.deal_stage_history
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.record_assignment_history (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 changed_by uuid,
 changed_at timestamptz NOT NULL,
 reason text,
 request_id uuid NOT NULL,
 account_id uuid,
 contact_id uuid,
 deal_id uuid,
 previous_owner_id uuid,
 new_owner_id uuid,
 previous_team_id uuid,
 new_team_id uuid,
 CONSTRAINT pk_record_assignment_history PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_record_assignment_history_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_record_assignment_history_account_id FOREIGN KEY (tenant_id,account_id) REFERENCES crm.accounts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_record_assignment_history_contact_id FOREIGN KEY (tenant_id,contact_id) REFERENCES crm.contacts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_record_assignment_history_deal_id FOREIGN KEY (tenant_id,deal_id) REFERENCES crm.deals(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_record_assignment_history_changed_by FOREIGN KEY (tenant_id,changed_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_record_assignment_history_previous_owner_id FOREIGN KEY (tenant_id,previous_owner_id) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_record_assignment_history_new_owner_id FOREIGN KEY (tenant_id,new_owner_id) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_record_assignment_history_previous_team_id FOREIGN KEY (tenant_id,previous_team_id) REFERENCES crm.teams(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_record_assignment_history_new_team_id FOREIGN KEY (tenant_id,new_team_id) REFERENCES crm.teams(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_record_assignment_history_links CHECK (num_nonnulls(account_id,contact_id,deal_id)=1)
);
CREATE INDEX idx_record_assignment_history_deal_id_changed_at ON crm.record_assignment_history(tenant_id,deal_id,changed_at);
ALTER TABLE crm.record_assignment_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.record_assignment_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.record_assignment_history
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE INDEX idx_assignment_account_id ON crm.record_assignment_history(tenant_id,account_id,changed_at) WHERE account_id IS NOT NULL;
CREATE INDEX idx_assignment_contact_id ON crm.record_assignment_history(tenant_id,contact_id,changed_at) WHERE contact_id IS NOT NULL;
CREATE TABLE crm.contact_consent_events (
 tenant_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 contact_id uuid NOT NULL,
 purpose text NOT NULL,
 action text NOT NULL,
 consent_text_version text,
 source text NOT NULL,
 captured_at timestamptz NOT NULL,
 captured_by uuid,
 evidence_reference text,
 request_id uuid NOT NULL,
 CONSTRAINT pk_contact_consent_events PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_contact_consent_events_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT,
 CONSTRAINT fk_contact_consent_events_contact_id FOREIGN KEY (tenant_id,contact_id) REFERENCES crm.contacts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_contact_consent_events_captured_by FOREIGN KEY (tenant_id,captured_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT ck_contact_consent_events_purpose CHECK (purpose IN ('marketing_email','marketing_whatsapp','other')),
 CONSTRAINT ck_contact_consent_events_action CHECK (action IN ('granted','withdrawn')),
 CONSTRAINT ck_contact_consent_events_source CHECK (source IN ('form','import','manual','unsubscribe_link'))
);
CREATE INDEX idx_contact_consent_events_contact_id_captured_at ON crm.contact_consent_events(tenant_id,contact_id,captured_at);
ALTER TABLE crm.contact_consent_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.contact_consent_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.contact_consent_events
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

GRANT SELECT(tenant_id,id,deleted_at) ON crm.teams TO sales_api;
GRANT SELECT(tenant_id,team_id,membership_id) ON crm.team_members TO sales_api;
GRANT SELECT(tenant_id,id,owner_id,first_name,last_name,email,lifecycle_status,deleted_at) ON crm.contacts TO sales_api;
UPDATE crm.schema_version SET version=4 WHERE version=3;
