INSERT INTO crm.plans(code,name,price_minor,currency,billing_interval,is_active)
VALUES ('test','Test',0,'NGN','month',true);
INSERT INTO crm.plan_entitlements(plan_id,key,int_value)
SELECT p.id,e.key,e.value FROM crm.plans p CROSS JOIN (VALUES
 ('seats',2),('contacts_max',5),('storage_bytes',1000000),
 ('imports_per_month',2),('exports_per_month',2),('lead_forms_max',1)
) AS e(key,value)
WHERE p.code='test';
