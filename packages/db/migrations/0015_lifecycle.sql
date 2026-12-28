ALTER TABLE crm.export_jobs DROP CONSTRAINT export_jobs_kind_check,
 ADD CONSTRAINT export_jobs_kind_check CHECK(kind IN ('contacts','accounts','deals','workspace'));
ALTER TABLE crm.pilot_access ADD COLUMN bootstrap boolean NOT NULL DEFAULT false,
 ADD COLUMN claim_hash text, ADD COLUMN claim_token uuid, ADD COLUMN promote boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX one_bootstrap ON crm.pilot_access(bootstrap) WHERE bootstrap;
CREATE FUNCTION crm.claim_check(h bytea) RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p.claim_token=a.id AND p.expires_at>now() THEN p.claim_hash ELSE 'expired' END
 FROM crm.auth_tokens a JOIN crm.users u ON u.id=a.user_id JOIN crm.pilot_access p ON p.email=u.email
 WHERE a.token_hash=h AND p.bootstrap AND p.used_at IS NULL
$$;
CREATE FUNCTION crm.claim_operator() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.used_at IS NULL AND NEW.used_at IS NOT NULL AND NEW.promote THEN
 IF NEW.bootstrap AND NOT EXISTS(SELECT FROM crm.auth_tokens WHERE id=NEW.claim_token AND used_at=now() AND purpose='verify_email') THEN RAISE EXCEPTION 'Invalid claim'; END IF;
 INSERT INTO crm.operators(user_id) SELECT id FROM crm.users WHERE email=NEW.email;
 INSERT INTO crm.security_events(type,user_id,request_id) SELECT 'operator.claimed',id,gen_random_uuid() FROM crm.users WHERE email=NEW.email;
 NEW.claim_hash:=NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER grant_claim BEFORE UPDATE OF used_at ON crm.pilot_access FOR EACH ROW EXECUTE FUNCTION crm.claim_operator();
CREATE FUNCTION crm.invite_operator(m uuid,address text,request uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT crm.is_operator(m) OR EXISTS(SELECT FROM crm.users WHERE lower(email)=address) THEN RAISE EXCEPTION 'Invalid invitation' USING ERRCODE='22023'; END IF;
 PERFORM crm.approve_pilot(m,address,request);
 UPDATE crm.pilot_access SET promote=true,expires_at=now()+interval '24 hours' WHERE email=address AND used_at IS NULL AND NOT bootstrap;
 INSERT INTO crm.security_events(type,user_id,request_id) SELECT 'operator.invited',user_id,request FROM crm.memberships WHERE id=m;
END $$;
REVOKE ALL ON FUNCTION crm.claim_check(bytea),crm.claim_operator(),crm.invite_operator(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.claim_check(bytea),crm.invite_operator(uuid,text,uuid) TO sales_api;
UPDATE crm.schema_version SET version=15 WHERE version=14;
CREATE FUNCTION crm.workspace_export(m uuid) RETURNS TABLE(section text,doc jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM crm.memberships WHERE id=m AND status='active' AND role='owner') THEN RAISE EXCEPTION 'Owner required' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT 'tenants'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.tenants x
 UNION ALL
 SELECT 'tenant_settings'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.tenant_settings x
 UNION ALL
 SELECT 'memberships'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.memberships x
 UNION ALL
 SELECT 'teams'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.teams x
 UNION ALL
 SELECT 'team_members'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.team_members x
 UNION ALL
 SELECT 'invitations'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.invitations x
 UNION ALL
 SELECT 'contacts'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.contacts x
 UNION ALL
 SELECT 'accounts'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.accounts x
 UNION ALL
 SELECT 'deals'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.deals x
 UNION ALL
 SELECT 'tasks'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.tasks x
 UNION ALL
 SELECT 'activities'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.activities x
 UNION ALL
 SELECT 'pipelines'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.pipelines x
 UNION ALL
 SELECT 'pipeline_stages'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.pipeline_stages x
 UNION ALL
 SELECT 'lead_sources'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.lead_sources x
 UNION ALL
 SELECT 'tags'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.tags x
 UNION ALL
 SELECT 'contact_tags'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.contact_tags x
 UNION ALL
 SELECT 'account_tags'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.account_tags x
 UNION ALL
 SELECT 'deal_tags'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.deal_tags x
 UNION ALL
 SELECT 'contact_consent_events'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.contact_consent_events x
 UNION ALL
 SELECT 'deal_stage_history'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.deal_stage_history x
 UNION ALL
 SELECT 'record_assignment_history'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.record_assignment_history x
 UNION ALL
 SELECT 'lead_forms'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.lead_forms x
 UNION ALL
 SELECT 'lead_submissions'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.lead_submissions x
 UNION ALL
 SELECT 'subscriptions'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.subscriptions x
 UNION ALL
 SELECT 'usage_counters'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.usage_counters x
 UNION ALL
 SELECT 'audit_events'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.audit_events x
 UNION ALL
 SELECT 'files'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.files x
 UNION ALL
 SELECT 'import_jobs'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.import_jobs x
 UNION ALL
 SELECT 'import_rows'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.import_rows x
 UNION ALL
 SELECT 'export_jobs'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.export_jobs x
 UNION ALL
 SELECT 'notifications'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.notifications x
 UNION ALL
 SELECT 'notification_preferences'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.notification_preferences x
 UNION ALL
 SELECT 'problem_reports'::text,to_jsonb(x)-ARRAY['token_hash','object_key','public_key','source_ip_hash','idempotency_key','ip','provider_customer_id','provider_subscription_id','last_provider_event_id','checksum_sha256'] FROM crm.problem_reports x
 UNION ALL SELECT 'member_emails',jsonb_build_object('membership_id',x.id,'email',u.email) FROM crm.memberships x JOIN crm.users u ON u.id=x.user_id;
END $$;
REVOKE ALL ON FUNCTION crm.workspace_export(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.workspace_export(uuid) TO sales_api;

-- Global routing identifiers only. No business data or runtime table grants.
CREATE TABLE crm.offboarding_routes (workspace uuid PRIMARY KEY, changed_at timestamptz NOT NULL);
CREATE FUNCTION crm.route_offboarding() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.status='cancelling' THEN
 INSERT INTO crm.offboarding_routes VALUES(NEW.id,NEW.status_changed_at)
 ON CONFLICT(workspace) DO UPDATE SET changed_at=excluded.changed_at;
 ELSIF NEW.status<>'purged' THEN DELETE FROM crm.offboarding_routes WHERE workspace=NEW.id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER route_offboarding AFTER INSERT OR UPDATE OF status ON crm.tenants FOR EACH ROW EXECUTE FUNCTION crm.route_offboarding();
CREATE FUNCTION crm.purge_candidates(days integer) RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT workspace FROM crm.offboarding_routes WHERE days>=30 AND changed_at<=now()-make_interval(days=>days) ORDER BY changed_at
$$;
CREATE FUNCTION crm.freeze_workspace(t uuid,days integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM set_config('app.tenant_id',t::text,true);
 IF days IS NULL OR days<30 OR NOT EXISTS(SELECT FROM crm.offboarding_routes WHERE workspace=t) THEN RETURN false; END IF;
 PERFORM 1 FROM crm.tenants WHERE id=t AND (status='purged' OR
 (status='cancelling' AND status_changed_at<=now()-make_interval(days=>days))) FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM crm.subscriptions WHERE status IN ('active','past_due','trialing')) OR EXISTS(SELECT FROM crm.outbox_events WHERE status='claimed' AND lease_until>now()) THEN RETURN false; END IF;
 UPDATE crm.tenants SET status='purged',version=version+1 WHERE id=t AND status='cancelling';
 DELETE FROM crm.sessions WHERE tenant_id=t;
 RETURN true;
END $$;
CREATE FUNCTION crm.purge_objects(t uuid) RETURNS SETOF text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM set_config('app.tenant_id',t::text,true);
 IF NOT EXISTS(SELECT FROM crm.tenants WHERE id=t AND status='purged') THEN RAISE EXCEPTION 'Workspace not frozen'; END IF;
 RETURN QUERY SELECT object_key FROM crm.files WHERE tenant_id=t;
END $$;
CREATE FUNCTION crm.finish_purge(t uuid,removed text[]) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE person record;
BEGIN
 PERFORM set_config('app.tenant_id',t::text,true);
 PERFORM 1 FROM crm.tenants WHERE id=t AND status='purged' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Workspace not frozen'; END IF;
 IF removed IS NULL OR EXISTS(SELECT object_key FROM crm.files EXCEPT SELECT unnest(removed)) THEN RAISE EXCEPTION 'Outstanding objects'; END IF;
 DELETE FROM crm.sessions WHERE tenant_id=t;
 DELETE FROM crm.lead_routes WHERE tenant_id=t;
 DELETE FROM crm.billing_events WHERE tenant_id=t;
 DELETE FROM crm.problem_reports WHERE tenant_id=t;
 DELETE FROM crm.lead_submissions WHERE tenant_id=t;
 DELETE FROM crm.lead_forms WHERE tenant_id=t;
 DELETE FROM crm.import_rows WHERE tenant_id=t;
 DELETE FROM crm.export_jobs WHERE tenant_id=t;
 DELETE FROM crm.import_jobs WHERE tenant_id=t;
 DELETE FROM crm.files WHERE tenant_id=t;
 DELETE FROM crm.email_suppressions WHERE tenant_id=t;
 DELETE FROM crm.notifications WHERE tenant_id=t;
 DELETE FROM crm.notification_preferences WHERE tenant_id=t;
 DELETE FROM crm.audit_events WHERE tenant_id=t;
 DELETE FROM crm.idempotency_keys WHERE tenant_id=t;
 DELETE FROM crm.domain_events WHERE tenant_id=t;
 DELETE FROM crm.outbox_events WHERE tenant_id=t;
 DELETE FROM crm.deal_stage_history WHERE tenant_id=t;
 DELETE FROM crm.record_assignment_history WHERE tenant_id=t;
 DELETE FROM crm.contact_consent_events WHERE tenant_id=t;
 DELETE FROM crm.contact_tags WHERE tenant_id=t;
 DELETE FROM crm.account_tags WHERE tenant_id=t;
 DELETE FROM crm.deal_tags WHERE tenant_id=t;
 DELETE FROM crm.tags WHERE tenant_id=t;
 DELETE FROM crm.activities WHERE tenant_id=t;
 DELETE FROM crm.tasks WHERE tenant_id=t;
 DELETE FROM crm.deals WHERE tenant_id=t;
 DELETE FROM crm.contacts WHERE tenant_id=t;
 DELETE FROM crm.accounts WHERE tenant_id=t;
 DELETE FROM crm.pipeline_stages WHERE tenant_id=t;
 DELETE FROM crm.pipelines WHERE tenant_id=t;
 DELETE FROM crm.lead_sources WHERE tenant_id=t;
 DELETE FROM crm.subscriptions WHERE tenant_id=t;
 DELETE FROM crm.usage_counters WHERE tenant_id=t;
 DELETE FROM crm.tenant_settings WHERE tenant_id=t;
 DELETE FROM crm.invitations WHERE tenant_id=t;
 DELETE FROM crm.team_members WHERE tenant_id=t;
 DELETE FROM crm.teams WHERE tenant_id=t;
 DELETE FROM crm.memberships WHERE tenant_id=t;
 -- The FK to shared memberships prevents removal of a cross-workspace identity.
 FOR person IN SELECT id,email FROM crm.users WHERE default_tenant_id=t AND NOT EXISTS(SELECT FROM crm.operators WHERE user_id=crm.users.id) FOR UPDATE LOOP
 BEGIN
 DELETE FROM crm.auth_tokens WHERE user_id=person.id;
 DELETE FROM crm.mfa_backup_codes WHERE user_id=person.id;
 DELETE FROM crm.mfa_credentials WHERE user_id=person.id;
 UPDATE crm.security_events SET user_id=NULL,ip=NULL,user_agent=NULL,details='{}' WHERE user_id=person.id;
 DELETE FROM crm.pilot_access WHERE email=person.email AND NOT bootstrap;
 DELETE FROM crm.users WHERE id=person.id;
 EXCEPTION WHEN foreign_key_violation THEN
 -- Roll back the entire identity cleanup when another workspace still depends on it.
 NULL;
 END;
 END LOOP;
 DELETE FROM crm.tenants WHERE tenant_id=t;
 DELETE FROM crm.offboarding_routes WHERE workspace=t;
END $$;
REVOKE ALL ON FUNCTION crm.route_offboarding(),crm.purge_candidates(integer),crm.freeze_workspace(uuid,integer),crm.purge_objects(uuid),crm.finish_purge(uuid,text[]) FROM PUBLIC;

CREATE FUNCTION crm.invite_staff(m uuid,address text,chosen text,token uuid,h bytea,request uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('app.tenant_id')::uuid; u uuid:=gen_random_uuid();
BEGIN
 IF chosen NOT IN ('admin','rep') OR NOT crm.is_operator(m) OR NOT EXISTS(SELECT FROM crm.memberships WHERE id=m AND role IN ('owner','admin') AND status='active') OR NOT EXISTS(SELECT FROM crm.tenants WHERE status='active') THEN RETURN false; END IF;
 INSERT INTO crm.users(id,email,password_hash,status,default_tenant_id) VALUES(u,address,'invited','locked',t) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
 SELECT id INTO u FROM crm.users WHERE email=address AND default_tenant_id=t AND status='locked' AND password_hash='invited' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE crm.invitations SET revoked_at=now() WHERE email=address AND revoked_at IS NULL AND accepted_at IS NULL;
 END IF;
 INSERT INTO crm.invitations(tenant_id,id,email,role,token_hash,created_by,expires_at) VALUES(t,token,address,chosen,h,m,now()+interval '24 hours');
 INSERT INTO crm.auth_tokens(id,user_id,token_hash,purpose,expires_at) VALUES(token,u,h,'verify_email',now()+interval '24 hours');
 INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id) VALUES(t,'user',m,'member.invited','invitation',token,request);
 RETURN true;
END $$;
CREATE FUNCTION crm.accept_staff(h bytea,secret text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('app.tenant_id')::uuid; inv crm.invitations; u uuid; m uuid:=gen_random_uuid();
BEGIN
 SELECT i.* INTO inv FROM crm.invitations i JOIN crm.memberships x ON x.id=i.created_by AND x.tenant_id=i.tenant_id
 WHERE i.token_hash=h AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>now()
 AND x.role IN ('owner','admin') AND x.status='active' AND crm.is_operator(x.id) AND i.role IN ('admin','rep') FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM crm.tenants WHERE id=t AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE crm.users SET password_hash=secret,email_verified_at=now(),status='active' WHERE email=inv.email AND default_tenant_id=t AND password_hash='invited' AND status='locked' RETURNING id INTO u;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE crm.auth_tokens SET used_at=now() WHERE id=inv.id AND user_id=u AND token_hash=h AND purpose='verify_email' AND used_at IS NULL AND expires_at>now();
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid invitation'; END IF;
 UPDATE crm.invitations SET accepted_at=now() WHERE id=inv.id;
 INSERT INTO crm.memberships(tenant_id,id,user_id,role,status,invited_by,joined_at) VALUES(t,m,u,inv.role,'active',inv.created_by,now());
 INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id) VALUES(t,'user',m,'member.joined','invitation',inv.id,gen_random_uuid());
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION crm.invite_staff(uuid,text,text,uuid,bytea,uuid),crm.accept_staff(bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.invite_staff(uuid,text,text,uuid,bytea,uuid),crm.accept_staff(bytea,text) TO sales_api;
CREATE OR REPLACE FUNCTION crm.approve_pilot(m uuid,address text,request uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid;
BEGIN
 IF NOT crm.is_operator(m) THEN RAISE EXCEPTION 'Operator required' USING ERRCODE='42501'; END IF;
 SELECT user_id INTO STRICT actor FROM crm.memberships WHERE id=m;
 INSERT INTO crm.pilot_access(email,granted_by) VALUES(address,actor)
 ON CONFLICT(email) DO UPDATE SET expires_at=excluded.expires_at,granted_by=actor,promote=false WHERE pilot_access.used_at IS NULL AND NOT pilot_access.bootstrap;
 IF NOT FOUND THEN RAISE EXCEPTION 'Already registered' USING ERRCODE='22023'; END IF;
 INSERT INTO crm.security_events(type,user_id,request_id) VALUES('pilot.approved',actor,request);
END $$;
