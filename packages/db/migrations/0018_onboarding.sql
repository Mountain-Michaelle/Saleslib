-- Keep the submitted profile with its verification attempt until proof of ownership.
ALTER TABLE crm.auth_tokens ADD COLUMN onboarding jsonb;
ALTER TABLE crm.tenants ADD COLUMN onboarding jsonb;
ALTER TABLE crm.users ADD COLUMN google_subject text UNIQUE;
GRANT SELECT(google_subject) ON crm.users TO sales_api;

-- Only attach a first identity in the transaction that consumed the verification
-- token or created the authenticated session. Never replace an existing binding.
CREATE FUNCTION crm.link_google(address text, subject_id text, proof bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('app.tenant_id')::uuid;
BEGIN
 UPDATE crm.users u SET google_subject=subject_id
 WHERE u.email=address AND u.default_tenant_id=t AND u.google_subject IS NULL
 AND u.status='active' AND u.email_verified_at IS NOT NULL AND length(subject_id) BETWEEN 1 AND 255
 AND (EXISTS(SELECT FROM crm.auth_tokens a WHERE a.user_id=u.id AND a.token_hash=proof
       AND a.purpose='verify_email' AND a.used_at=now() AND u.email_verified_at=now())
   OR EXISTS(SELECT FROM crm.sessions s WHERE s.user_id=u.id AND s.tenant_id=t
       AND s.token_hash=proof AND s.created_at=now() AND s.revoked_at IS NULL));
 IF NOT FOUND THEN RAISE EXCEPTION 'Cannot link identity' USING ERRCODE='42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION crm.link_google(text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.link_google(text,text,bytea) TO sales_api;

CREATE OR REPLACE FUNCTION crm.can_register(address text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT NOT EXISTS(SELECT FROM crm.pilot_access WHERE email=address AND
 (bootstrap OR (promote AND (expires_at<=now() OR used_at IS NOT NULL))))
$$;
CREATE OR REPLACE FUNCTION crm.use_pilot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.status='locked' AND OLD.password_hash='pending' AND NEW.email_verified_at IS NOT NULL THEN
  UPDATE crm.pilot_access SET used_at=now() WHERE email=NEW.email AND expires_at>now() AND used_at IS NULL;
  IF NOT FOUND AND EXISTS(SELECT FROM crm.pilot_access WHERE email=NEW.email AND (bootstrap OR promote)) THEN
   RAISE EXCEPTION 'Expired administrator invitation' USING ERRCODE='22023';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION crm.apply_onboarding() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.used_at IS NULL AND NEW.used_at IS NOT NULL AND NEW.purpose='verify_email' AND NEW.onboarding IS NOT NULL THEN
  UPDATE crm.tenants t SET onboarding=NEW.onboarding-'name',name=NEW.onboarding->>'name'
  FROM crm.users u WHERE u.id=NEW.user_id AND t.tenant_id=u.default_tenant_id AND t.status='provisioning';
  NEW.onboarding:=NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION crm.apply_onboarding() FROM PUBLIC;
CREATE TRIGGER save_onboarding BEFORE UPDATE OF used_at ON crm.auth_tokens FOR EACH ROW EXECUTE FUNCTION crm.apply_onboarding();
UPDATE crm.schema_version SET version=18 WHERE version=17;
