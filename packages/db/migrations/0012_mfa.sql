CREATE TABLE crm.mfa_credentials (
 id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES crm.users(id),kind text NOT NULL CHECK(kind='totp'),
 secret_encrypted text NOT NULL,key_id text NOT NULL,verified_at timestamptz,revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),last_step bigint
);
CREATE UNIQUE INDEX active_totp ON crm.mfa_credentials(user_id,kind) WHERE revoked_at IS NULL;
CREATE TABLE crm.mfa_backup_codes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES crm.users(id),
 code_hash bytea NOT NULL,used_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,code_hash)
);
GRANT SELECT,INSERT ON crm.mfa_credentials,crm.mfa_backup_codes TO sales_api;
GRANT UPDATE(verified_at,revoked_at,last_step) ON crm.mfa_credentials TO sales_api;
GRANT UPDATE(used_at) ON crm.mfa_backup_codes TO sales_api;
CREATE FUNCTION crm.reset_password(p_user uuid,p_hash bytea,p_secret text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM crm.users WHERE id=p_user AND default_tenant_id=current_setting('app.tenant_id')::uuid AND status='active' AND email_verified_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE crm.auth_tokens SET used_at=now() WHERE user_id=p_user AND purpose='reset_password' AND token_hash=p_hash AND expires_at>now() AND used_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE crm.auth_tokens SET used_at=now() WHERE user_id=p_user AND purpose='reset_password' AND used_at IS NULL;
 UPDATE crm.users SET password_hash=p_secret,version=version+1,updated_at=now() WHERE id=p_user;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION crm.reset_password(uuid,bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.reset_password(uuid,bytea,text) TO sales_api;
-- Pilot access is separate from team invitations and cannot confer platform roles.
CREATE TABLE crm.pilot_access(
 email text PRIMARY KEY CHECK(email=lower(btrim(email))),expires_at timestamptz NOT NULL DEFAULT now()+interval '14 days',
 granted_by uuid REFERENCES crm.users(id),used_at timestamptz
);
CREATE FUNCTION crm.can_register(address text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM crm.pilot_access WHERE email=address AND expires_at>now() AND used_at IS NULL)
$$;
CREATE FUNCTION crm.approve_pilot(m uuid,address text,request uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid;
BEGIN
 IF NOT crm.is_operator(m) THEN RAISE EXCEPTION 'Operator required' USING ERRCODE='42501'; END IF;
 SELECT user_id INTO STRICT actor FROM crm.memberships WHERE id=m;
 INSERT INTO crm.pilot_access(email,granted_by) VALUES(address,actor)
 ON CONFLICT(email) DO UPDATE SET expires_at=excluded.expires_at,granted_by=actor WHERE pilot_access.used_at IS NULL;
 INSERT INTO crm.security_events(type,user_id,request_id) VALUES('pilot.approved',actor,request);
END $$;
CREATE FUNCTION crm.use_pilot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.status='locked' AND OLD.password_hash='pending' AND NEW.email_verified_at IS NOT NULL THEN
 UPDATE crm.pilot_access SET used_at=now() WHERE email=NEW.email AND expires_at>now() AND used_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Expired pilot access' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pilot_activated BEFORE UPDATE OF email_verified_at ON crm.users FOR EACH ROW EXECUTE FUNCTION crm.use_pilot();
REVOKE ALL ON FUNCTION crm.can_register(text),crm.approve_pilot(uuid,text,uuid),crm.use_pilot() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.can_register(text),crm.approve_pilot(uuid,text,uuid) TO sales_api;
-- The application supplies a verified operator session, never a target membership.
CREATE FUNCTION crm.review_job(p_hash bytea,p_job uuid,p_action text,p_reason text,p_request uuid,p_dead timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid; target uuid:=current_setting('app.tenant_id')::uuid; state text;
BEGIN
 SELECT u.id INTO actor FROM crm.sessions s JOIN crm.users u ON u.id=s.user_id JOIN crm.operators o ON o.user_id=u.id
 WHERE s.token_hash=p_hash AND s.revoked_at IS NULL AND s.expires_at>now() AND s.mfa_verified_at IS NOT NULL AND u.status='active' AND u.email_verified_at IS NOT NULL;
 IF actor IS NULL OR p_action NOT IN ('replay','resolve') OR length(btrim(p_reason)) NOT BETWEEN 5 AND 400 THEN RETURN false; END IF;
 SELECT status INTO state FROM crm.tenants WHERE tenant_id=target FOR SHARE;
 IF state IS NULL OR (p_action='replay' AND state<>'active') THEN RETURN false; END IF;
 UPDATE crm.outbox_events SET status=CASE WHEN p_action='replay' THEN 'pending' ELSE 'resolved' END,
 attempts=CASE WHEN p_action='replay' THEN 0 ELSE attempts END,available_at=now(),dead_at=NULL,claimed_by=NULL,lease_until=NULL,
 completed_at=CASE WHEN p_action='resolve' THEN now() END
 WHERE tenant_id=target AND id=p_job AND status='dead' AND date_trunc('milliseconds',dead_at)=p_dead;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO crm.audit_events(tenant_id,actor_type,action,entity_type,entity_id,changes,request_id)
 VALUES(target,'support','job.'||p_action,'outbox_event',p_job,jsonb_build_object('operator',actor,'reason',p_reason),p_request);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION crm.review_job(bytea,uuid,text,text,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.review_job(bytea,uuid,text,text,uuid,timestamptz) TO sales_api;
UPDATE crm.schema_version SET version=12 WHERE version=11;
