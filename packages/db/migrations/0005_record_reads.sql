GRANT SELECT(tenant_id,id,owner_id,deleted_at,name,domain,industry,phone_e164) ON crm.accounts TO sales_api;
GRANT SELECT(tenant_id,id,owner_id,deleted_at,title,pipeline_id,stage_id,amount_minor,currency,expected_close_date) ON crm.deals TO sales_api;
UPDATE crm.schema_version SET version=5 WHERE version=4;
