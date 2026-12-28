-- Global identity and verified provider inbox. No customer records in routing metadata.
CREATE TABLE crm.auth_tokens (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES crm.users(id),
 purpose text NOT NULL CHECK(purpose IN ('verify_email','reset_password','change_email')),
 token_hash bytea NOT NULL UNIQUE,expires_at timestamptz NOT NULL,used_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_pending ON crm.auth_tokens(user_id,purpose) WHERE used_at IS NULL;
CREATE TABLE crm.billing_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),provider text NOT NULL,provider_event_id text NOT NULL,
 type text NOT NULL,payload jsonb NOT NULL,tenant_id uuid REFERENCES crm.tenants(tenant_id),
 received_at timestamptz NOT NULL DEFAULT now(),processed_at timestamptz,
 status text NOT NULL DEFAULT 'received' CHECK(status IN ('received','processed','failed','ignored')),
 attempts integer NOT NULL DEFAULT 0, UNIQUE(provider,provider_event_id)
);
CREATE INDEX billing_pending ON crm.billing_events(status,received_at);
CREATE INDEX billing_history ON crm.billing_events(tenant_id,received_at);
ALTER TABLE crm.subscriptions ADD COLUMN current_period_start timestamptz;
ALTER TABLE crm.subscriptions ADD CONSTRAINT ck_period CHECK(current_period_start < current_period_end);
ALTER TABLE crm.plans ADD COLUMN revision integer NOT NULL DEFAULT 0,
 ADD COLUMN annual_discount_percent integer CHECK(annual_discount_percent BETWEEN 0 AND 100);
GRANT SELECT ON crm.plans,crm.plan_entitlements,crm.subscriptions TO sales_api;
GRANT SELECT,INSERT ON crm.auth_tokens,crm.billing_events TO sales_api;
GRANT UPDATE(used_at) ON crm.auth_tokens TO sales_api;
GRANT UPDATE(tenant_id,status,attempts,processed_at) ON crm.billing_events TO sales_api;

ALTER FUNCTION crm.require_owner() SECURITY DEFINER;
-- Keep runtime roles unable to insert arbitrary verified identities or elevate memberships.
CREATE FUNCTION crm.begin_owner(p_user uuid,p_email text,p_name text,p_region text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('app.tenant_id')::uuid;
BEGIN
 INSERT INTO crm.users(id,email,password_hash,status,default_tenant_id) VALUES(p_user,p_email,'pending','locked',t)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO crm.tenants(id,name,slug,status,region) VALUES(t,p_name,t::text,'provisioning',p_region);
 RETURN true;
END $$;
CREATE FUNCTION crm.activate_owner(p_hash bytea,p_password text,p_days integer,p_zone text,p_locale text,p_currency text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('app.tenant_id')::uuid; u uuid; m uuid:=gen_random_uuid();
BEGIN
 UPDATE crm.auth_tokens a SET used_at=now() FROM crm.users x
 WHERE a.user_id=x.id AND x.default_tenant_id=t AND x.email_verified_at IS NULL AND x.status='locked'
 AND a.token_hash=p_hash AND a.purpose='verify_email' AND a.used_at IS NULL AND a.expires_at>now()
 RETURNING a.user_id INTO u;
 IF u IS NULL THEN RETURN NULL; END IF;
 UPDATE crm.users SET password_hash=p_password,status='active',email_verified_at=now(),version=version+1 WHERE id=u AND email_verified_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'already verified'; END IF;
 INSERT INTO crm.memberships(tenant_id,id,user_id,role,status,joined_at) VALUES(t,m,u,'owner','active',now());
 INSERT INTO crm.tenant_settings(tenant_id,timezone,locale,default_currency) VALUES(t,p_zone,p_locale,p_currency);
 INSERT INTO crm.subscriptions(tenant_id,plan_id,status,trial_ends_at,created_by)
 SELECT t,id,'trialing',now()+make_interval(days=>p_days),m FROM crm.plans WHERE code='pilot';
 IF NOT FOUND THEN RAISE EXCEPTION 'missing trial plan'; END IF;
 INSERT INTO crm.usage_counters(tenant_id,metric_key,period_start,value) VALUES(t,'contacts','epoch',0),(t,'seats','epoch',1);
 UPDATE crm.tenants SET status='active',status_changed_at=now(),version=version+1 WHERE tenant_id=t AND status='provisioning';
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid workspace'; END IF;
 RETURN m;
END $$;
REVOKE ALL ON FUNCTION crm.begin_owner(uuid,text,text,text),crm.activate_owner(bytea,text,integer,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.begin_owner(uuid,text,text,text),crm.activate_owner(bytea,text,integer,text,text,text) TO sales_api;
CREATE FUNCTION crm.billing_transition(p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE crm.tenants SET status=p_status,status_changed_at=now(),updated_at=now(),version=version+1
 WHERE tenant_id=current_setting('app.tenant_id')::uuid AND status IN ('active','past_due','suspended','cancelling')
 AND status<>p_status AND p_status IN ('active','past_due','suspended','cancelling');
END $$;
REVOKE ALL ON FUNCTION crm.billing_transition(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.billing_transition(text) TO sales_api;
GRANT UPDATE(plan_id,status,provider,provider_subscription_id,provider_customer_id,current_period_start,current_period_end,cancel_at,cancelled_at,last_provider_event_at,last_provider_event_id,version,updated_at) ON crm.subscriptions TO sales_api;
UPDATE crm.schema_version SET version=10 WHERE version=9;
