CREATE TABLE crm.plans (
 id uuid CONSTRAINT pk_plans PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL CONSTRAINT uq_plan_code UNIQUE,
 name text NOT NULL, price_minor bigint NOT NULL,
 currency text NOT NULL CONSTRAINT fk_plan_currency REFERENCES crm.currencies(code) ON DELETE RESTRICT,
 billing_interval text NOT NULL CONSTRAINT ck_plan_interval CHECK (billing_interval IN ('month','year')),
 is_active boolean NOT NULL
);
CREATE TABLE crm.plan_entitlements (
 plan_id uuid NOT NULL CONSTRAINT fk_entitlement_plan REFERENCES crm.plans(id) ON DELETE RESTRICT,
 key text NOT NULL CONSTRAINT ck_entitlement_key CHECK (key IN ('seats','contacts_max','storage_bytes','imports_per_month','exports_per_month','lead_forms_max')),
 int_value bigint, bool_value boolean,
 CONSTRAINT pk_entitlements PRIMARY KEY (plan_id,key)
);

CREATE TABLE crm.tags (
 tenant_id uuid NOT NULL,
 name text NOT NULL, color text,
 deleted_at timestamptz, deleted_by uuid,
 CONSTRAINT fk_tags_deleter FOREIGN KEY (tenant_id,deleted_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 CONSTRAINT fk_tags_creator FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_tags_editor FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT pk_tags PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_tags_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_tags_name ON crm.tags(tenant_id,lower(name)) WHERE deleted_at IS NULL;
ALTER TABLE crm.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.tags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.tags
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.contact_tags (
 tenant_id uuid NOT NULL,
 tag_id uuid NOT NULL, contact_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT fk_contact_tags_tag FOREIGN KEY (tenant_id,tag_id) REFERENCES crm.tags(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_contact_tags_record FOREIGN KEY (tenant_id,contact_id) REFERENCES crm.contacts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT pk_contact_tags PRIMARY KEY (tenant_id,tag_id,contact_id),
 CONSTRAINT fk_contact_tags_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT
);
ALTER TABLE crm.contact_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.contact_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.contact_tags
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.account_tags (
 tenant_id uuid NOT NULL,
 tag_id uuid NOT NULL, account_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT fk_account_tags_tag FOREIGN KEY (tenant_id,tag_id) REFERENCES crm.tags(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_account_tags_record FOREIGN KEY (tenant_id,account_id) REFERENCES crm.accounts(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT pk_account_tags PRIMARY KEY (tenant_id,tag_id,account_id),
 CONSTRAINT fk_account_tags_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT
);
ALTER TABLE crm.account_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.account_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.account_tags
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.deal_tags (
 tenant_id uuid NOT NULL,
 tag_id uuid NOT NULL, deal_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT fk_deal_tags_tag FOREIGN KEY (tenant_id,tag_id) REFERENCES crm.tags(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_deal_tags_record FOREIGN KEY (tenant_id,deal_id) REFERENCES crm.deals(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT pk_deal_tags PRIMARY KEY (tenant_id,tag_id,deal_id),
 CONSTRAINT fk_deal_tags_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT
);
ALTER TABLE crm.deal_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.deal_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.deal_tags
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.tenant_settings (
 tenant_id uuid NOT NULL,
 timezone text NOT NULL,
 default_currency text NOT NULL CONSTRAINT fk_settings_currency REFERENCES crm.currencies(code) ON DELETE RESTRICT,
 locale text NOT NULL, labels jsonb, business_hours jsonb,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid, version integer NOT NULL DEFAULT 1,
 CONSTRAINT fk_settings_editor FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT pk_tenant_settings PRIMARY KEY (tenant_id),
 CONSTRAINT fk_tenant_settings_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT
);
ALTER TABLE crm.tenant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.tenant_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.tenant_settings
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.subscriptions (
 tenant_id uuid NOT NULL,
 plan_id uuid NOT NULL CONSTRAINT fk_subscription_plan REFERENCES crm.plans(id) ON DELETE RESTRICT,
 provider text, provider_customer_id text, provider_subscription_id text,
 status text NOT NULL CONSTRAINT ck_subscription_status CHECK (status IN ('trialing','active','past_due','cancelled','expired')),
 trial_ends_at timestamptz, current_period_end timestamptz, cancel_at timestamptz, cancelled_at timestamptz,
 last_provider_event_at timestamptz, last_provider_event_id text,
 CONSTRAINT uq_provider_subscription UNIQUE(provider,provider_subscription_id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
 version integer NOT NULL DEFAULT 1,
 CONSTRAINT fk_subscriptions_creator FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_subscriptions_editor FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id) ON DELETE RESTRICT,
 CONSTRAINT pk_subscriptions PRIMARY KEY (tenant_id,id),
 CONSTRAINT fk_subscriptions_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_current_subscription ON crm.subscriptions(tenant_id)
 WHERE status IN ('trialing','active','past_due');
ALTER TABLE crm.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.subscriptions
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

CREATE TABLE crm.usage_counters (
 tenant_id uuid NOT NULL,
 metric_key text NOT NULL,
 period_start timestamptz NOT NULL, period_end timestamptz,
 value bigint NOT NULL CONSTRAINT ck_usage_nonnegative CHECK (value>=0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT pk_usage_counters PRIMARY KEY (tenant_id,metric_key,period_start),
 CONSTRAINT fk_usage_counters_tenant FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_current_usage ON crm.usage_counters(tenant_id,metric_key)
 WHERE metric_key IN ('seats','contacts');
ALTER TABLE crm.usage_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.usage_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.usage_counters
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);

UPDATE crm.schema_version SET version=6 WHERE version=5;
