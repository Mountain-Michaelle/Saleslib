-- Platform roles are provisioned independently of workspace memberships.
CREATE TABLE crm.operators(user_id uuid PRIMARY KEY REFERENCES crm.users(id), granted_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION crm.is_operator(m uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM crm.memberships x JOIN crm.operators o USING(user_id) JOIN crm.users u ON u.id=x.user_id WHERE x.tenant_id=current_setting('app.tenant_id')::uuid AND x.id=m AND x.status='active' AND u.status='active' AND u.email_verified_at IS NOT NULL)
$$;
CREATE FUNCTION crm.publish_offer(m uuid, amount integer, discount integer, expected integer, request uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rev integer; actor uuid;
BEGIN
 IF NOT crm.is_operator(m) OR amount NOT BETWEEN 100 AND 8000000 OR discount NOT BETWEEN 0 AND 90 THEN RAISE EXCEPTION 'Invalid offer' USING ERRCODE='22023'; END IF;
 SELECT user_id INTO STRICT actor FROM crm.memberships WHERE id=m;
 LOCK TABLE crm.plans IN SHARE ROW EXCLUSIVE MODE;
 SELECT max(revision)+1 INTO rev FROM crm.plans;
 IF rev IS DISTINCT FROM expected+1 THEN RETURN NULL; END IF;
 WITH offers AS (
 INSERT INTO crm.plans(code,name,currency,billing_interval,price_minor,is_active,revision,annual_discount_percent)
 SELECT 'pilot_'||period||'_'||rev,'Pilot '||label,'USD',period,price,true,rev,discount FROM
 (VALUES ('month','monthly',amount),('year','annual',round(amount::numeric*12*(100-discount)/100)::integer)) p(period,label,price)
 RETURNING id)
 INSERT INTO crm.plan_entitlements(plan_id,key,int_value,bool_value)
 SELECT o.id,e.key,e.int_value,e.bool_value FROM offers o CROSS JOIN crm.plan_entitlements e JOIN crm.plans p ON p.id=e.plan_id WHERE p.code='pilot';
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing pilot limits'; END IF;
 INSERT INTO crm.security_events(user_id,type,request_id,details) VALUES(actor,'pricing.published',request,jsonb_build_object('revision',rev,'monthly_minor',amount,'annual_discount',discount));
 RETURN rev;
END $$;
REVOKE ALL ON FUNCTION crm.is_operator(uuid),crm.publish_offer(uuid,integer,integer,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.is_operator(uuid),crm.publish_offer(uuid,integer,integer,integer,uuid) TO sales_api;
ALTER TABLE crm.billing_events ADD COLUMN resolved_reference text, ADD COLUMN checkout_url text, ADD COLUMN checkout_id text;
GRANT UPDATE(resolved_reference,checkout_url,checkout_id) ON crm.billing_events TO sales_api;
UPDATE crm.schema_version SET version=11 WHERE version=10;
