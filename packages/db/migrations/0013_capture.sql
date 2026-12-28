CREATE TABLE crm.lead_forms (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),id uuid NOT NULL DEFAULT gen_random_uuid(),
 name text NOT NULL,public_key text NOT NULL UNIQUE,allowed_origins text[] NOT NULL,
 default_owner_id uuid NOT NULL,default_source_id uuid NOT NULL,consent_text text NOT NULL,
 is_active boolean NOT NULL DEFAULT true,rotated_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),updated_by uuid,version integer NOT NULL DEFAULT 1,
 PRIMARY KEY (tenant_id,id),
 FOREIGN KEY (tenant_id,default_owner_id) REFERENCES crm.memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,default_source_id) REFERENCES crm.lead_sources(tenant_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES crm.memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,updated_by) REFERENCES crm.memberships(tenant_id,id)
);
ALTER TABLE crm.lead_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.lead_forms FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.lead_forms USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
CREATE TABLE crm.lead_routes (
 public_key text PRIMARY KEY,tenant_id uuid NOT NULL,form_id uuid NOT NULL,
 FOREIGN KEY (tenant_id,form_id) REFERENCES crm.lead_forms(tenant_id,id)
);
CREATE FUNCTION crm.sync_route() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' THEN DELETE FROM crm.lead_routes WHERE public_key=OLD.public_key; END IF;
 IF NEW.is_active THEN INSERT INTO crm.lead_routes VALUES(NEW.public_key,NEW.tenant_id,NEW.id); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER route_change AFTER INSERT OR UPDATE OF public_key,is_active ON crm.lead_forms FOR EACH ROW EXECUTE FUNCTION crm.sync_route();
CREATE FUNCTION crm.lead_route(k text) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT tenant_id FROM crm.lead_routes WHERE public_key=k
$$;
REVOKE ALL ON FUNCTION crm.lead_route(text),crm.sync_route() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.lead_route(text) TO sales_api;
CREATE TABLE crm.lead_submissions (
 tenant_id uuid NOT NULL REFERENCES crm.tenants(tenant_id),id uuid NOT NULL DEFAULT gen_random_uuid(),
 lead_form_id uuid NOT NULL,submitted_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL CHECK(status IN ('received','accepted','rejected','failed')),
 validated_payload jsonb,resulting_contact_id uuid,processing_error_code text,idempotency_key text NOT NULL,
 source_ip_hash bytea,request_id uuid NOT NULL,processed_at timestamptz,
 PRIMARY KEY (tenant_id,id), UNIQUE(tenant_id,lead_form_id,idempotency_key),
 FOREIGN KEY (tenant_id,lead_form_id) REFERENCES crm.lead_forms(tenant_id,id),
 FOREIGN KEY (tenant_id,resulting_contact_id) REFERENCES crm.contacts(tenant_id,id)
);
ALTER TABLE crm.lead_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.lead_submissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm.lead_submissions USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON crm.lead_forms,crm.lead_submissions TO sales_api;
UPDATE crm.schema_version SET version=13 WHERE version=12;
