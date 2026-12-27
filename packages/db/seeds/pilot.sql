-- Inactive sample offers only. Never reprice an existing offer or subscription.
WITH sample(monthly_minor,annual_discount_percent) AS (VALUES (1000::bigint,20)),
offers(code,name,billing_interval,price_minor) AS (
 SELECT 'pilot','Pilot monthly','month',monthly_minor FROM sample
 UNION ALL
 SELECT 'pilot_annual','Pilot annual','year',
  round(monthly_minor*12*(100-annual_discount_percent)/100.0)::bigint FROM sample
)
INSERT INTO crm.plans(code,name,currency,billing_interval,price_minor,is_active)
SELECT code,name,'USD',billing_interval,price_minor,false FROM offers
ON CONFLICT(code) DO NOTHING;

INSERT INTO crm.plan_entitlements(plan_id,key,int_value)
SELECT p.id,e.key,e.value FROM crm.plans p CROSS JOIN (VALUES
 ('seats',10),('contacts_max',25000),('storage_bytes',1000000000),
 ('imports_per_month',10),('exports_per_month',20),('lead_forms_max',5)
) AS e(key,value)
WHERE p.currency='USD' AND (p.code,p.billing_interval) IN (('pilot','month'),('pilot_annual','year'))
ON CONFLICT(plan_id,key) DO NOTHING;
