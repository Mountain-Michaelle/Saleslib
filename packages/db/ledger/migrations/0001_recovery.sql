-- Install once in the independent recovery database, never the CRM database.
CREATE SCHEMA recovery;
REVOKE ALL ON SCHEMA recovery FROM PUBLIC;
CREATE TABLE recovery.holds(tenant_id uuid PRIMARY KEY);
CREATE TABLE recovery.deletions(
 tenant_id uuid PRIMARY KEY,entity_type text NOT NULL DEFAULT 'workspace' CHECK(entity_type='workspace'),
 recorded_at timestamptz NOT NULL DEFAULT now(),reason text NOT NULL DEFAULT 'cancellation',
 legal_hold boolean NOT NULL DEFAULT false CHECK(NOT legal_hold)
);
CREATE FUNCTION recovery.lock_hold() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text,0));
 RETURN NEW;
END $$;
CREATE TRIGGER serialize_hold BEFORE INSERT OR UPDATE ON recovery.holds FOR EACH ROW EXECUTE FUNCTION recovery.lock_hold();
