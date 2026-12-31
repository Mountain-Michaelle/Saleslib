-- Only an MFA-verified platform operator administering their own workspace
-- may change another non-owner member. Runtime roles retain SELECT only.
CREATE FUNCTION crm.change_member_role(h bytea, target uuid, expected integer, chosen text, request uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('app.tenant_id')::uuid; actor uuid; previous text;
BEGIN
 SELECT m.id INTO actor FROM crm.sessions s JOIN crm.memberships m
 ON m.tenant_id=s.tenant_id AND m.id=s.active_membership_id AND m.user_id=s.user_id
 WHERE s.token_hash=h AND s.tenant_id=t AND s.expires_at>now() AND s.revoked_at IS NULL
 AND s.mfa_verified_at IS NOT NULL AND m.status='active' AND m.role IN ('owner','admin')
 AND crm.is_operator(m.id) AND EXISTS(SELECT FROM crm.tenants WHERE tenant_id=t AND status='active')
 FOR SHARE OF m,s;
 IF actor IS NULL OR actor=target OR chosen NOT IN ('admin','manager','rep','read_only') THEN RETURN false; END IF;
 SELECT role INTO previous FROM crm.memberships WHERE tenant_id=t AND id=target AND status='active'
 AND role<>'owner' AND version=expected AND NOT crm.is_operator(id) FOR UPDATE;
 IF previous IS NULL OR previous=chosen THEN RETURN false; END IF;
 UPDATE crm.memberships SET role=chosen,version=version+1,updated_at=now(),updated_by=actor
 WHERE tenant_id=t AND id=target;
 UPDATE crm.sessions SET revoked_at=now(),revoked_reason='role changed'
 WHERE tenant_id=t AND active_membership_id=target AND revoked_at IS NULL;
 INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id,changes)
 VALUES(t,'user',actor,'member.role_changed','membership',target,request,jsonb_build_object('from',previous,'to',chosen));
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION crm.change_member_role(bytea,uuid,integer,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.change_member_role(bytea,uuid,integer,text,uuid) TO sales_api;
UPDATE crm.schema_version SET version=17 WHERE version=16;
