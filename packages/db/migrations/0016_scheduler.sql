-- Global timer outbox, containing no tenant identifiers, input payloads or secrets.
CREATE TABLE crm.maintenance_outbox (
 run_day date PRIMARY KEY,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','completed','failed')),
 attempts integer NOT NULL DEFAULT 0,
 lease uuid, available_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON crm.maintenance_outbox FROM PUBLIC,sales_api,sales_worker;
CREATE FUNCTION crm.schedule_offboarding() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
 INSERT INTO crm.maintenance_outbox(run_day) VALUES(today) ON CONFLICT DO NOTHING;
 RETURN (SELECT state FROM crm.maintenance_outbox WHERE run_day=today);
END $$;
CREATE FUNCTION crm.claim_offboarding() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE token uuid;
BEGIN
 UPDATE crm.maintenance_outbox SET state='failed',lease=NULL
 WHERE state IN ('running','queued') AND attempts>=3 AND available_at<=now();
 UPDATE crm.maintenance_outbox SET state='running',lease=gen_random_uuid(),
 attempts=attempts+1,available_at=now()+interval '30 minutes'
 WHERE run_day=(now() AT TIME ZONE 'UTC')::date AND state IN ('queued','running')
 AND available_at<=now() AND attempts<3 RETURNING lease INTO token;
 RETURN token;
END $$;
CREATE FUNCTION crm.finish_offboarding(token uuid,ok boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE crm.maintenance_outbox SET state=CASE WHEN ok THEN 'completed' WHEN attempts>=3 THEN 'failed' ELSE 'queued' END,
 lease=NULL,available_at=now()+interval '5 minutes' WHERE lease=token AND state='running';
 IF NOT FOUND THEN RAISE EXCEPTION 'Expired maintenance lease'; END IF;
END $$;
REVOKE ALL ON FUNCTION crm.schedule_offboarding(),crm.claim_offboarding(),crm.finish_offboarding(uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.schedule_offboarding() TO sales_api;
GRANT EXECUTE ON FUNCTION crm.claim_offboarding(),crm.finish_offboarding(uuid,boolean) TO sales_worker;
UPDATE crm.schema_version SET version=16 WHERE version=15;
