-- Only a valid, unused workspace verification proof can supply its own profile.
-- crm.activate_owner consumes it and applies the profile in this same transaction.
CREATE FUNCTION crm.prepare_signup(proof bytea, details jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE crm.auth_tokens a SET onboarding=details FROM crm.users u
 WHERE a.user_id=u.id AND u.default_tenant_id=current_setting('app.tenant_id')::uuid
 AND u.status='locked' AND u.password_hash='pending' AND u.email_verified_at IS NULL
 AND a.token_hash=proof AND a.purpose='verify_email' AND a.expires_at>now()
 AND a.used_at IS NULL AND a.onboarding->>'pending'='true'
 AND length(btrim(details->>'name')) BETWEEN 1 AND 100;
 RETURN FOUND;
END $$;

-- Platform administrators must retain the password-based console claim.
CREATE FUNCTION crm.google_owner_allowed(address text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT NOT EXISTS(SELECT FROM crm.pilot_access WHERE email=address AND (bootstrap OR promote))
$$;
REVOKE ALL ON FUNCTION crm.prepare_signup(bytea,jsonb),crm.google_owner_allowed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.prepare_signup(bytea,jsonb),crm.google_owner_allowed(text) TO sales_api;
UPDATE crm.schema_version SET version=19 WHERE version=18;
