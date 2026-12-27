GRANT SELECT(tenant_id,id,deleted_at,account_id,contact_id,deal_id,created_by,assignee_id,title,status,priority,due_at) ON crm.tasks TO sales_api;
GRANT SELECT(tenant_id,id,deleted_at,account_id,contact_id,deal_id,subject,type,status,timeline_at) ON crm.activities TO sales_api;
UPDATE crm.schema_version SET version=7 WHERE version=6;
