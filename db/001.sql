GRANT USAGE ON SCHEMA crm TO sales_api, sales_worker;
CREATE TABLE crm.schema_version (version integer PRIMARY KEY);
INSERT INTO crm.schema_version VALUES (1);
GRANT SELECT ON crm.schema_version TO sales_api, sales_worker;
