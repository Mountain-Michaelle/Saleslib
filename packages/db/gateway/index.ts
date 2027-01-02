import { Pool, type QueryResultRow } from "pg";
import { z } from "zod";
import { databaseOptions } from "./connection.ts";
export function connect(
	url: string | undefined,
	connectionTimeoutMillis = 8000,
) {
	const pool = new Pool({ ...databaseOptions(url), connectionTimeoutMillis });
	pool.on("error", () =>
		console.error(
			JSON.stringify({ actor: "system", error: "idle_database_connection" }),
		),
	);
	return pool;
}
export async function withTenantTransaction<T>(
	pool: Pool,
	tenant: string,
	run: (client: {
		query<R extends QueryResultRow = QueryResultRow>(
			sql: string,
			params?: unknown[],
		): Promise<import("pg").QueryResult<R>>;
	}) => Promise<T>,
) {
	z.uuid().parse(tenant);
	const client = await pool.connect();
	let destroy = false;
	let active = true;
	try {
		await client.query("BEGIN");
		await client.query(
			"SELECT set_config('app.tenant_id',$1,true),set_config('statement_timeout','5s',true)",
			[tenant],
		);
		const value = await run({
			query(sql, params) {
				if (!active) throw Error("Transaction closed");
				return client.query(sql, params);
			},
		});
		active = false;
		await client.query("COMMIT");
		return value;
	} catch (e) {
		active = false;
		try {
			await client.query("ROLLBACK");
		} catch {
			destroy = true;
		}
		throw e;
	} finally {
		active = false;
		client.release(destroy);
	}
}
export async function verify(pool: Pool, role: "sales_api" | "sales_worker") {
	const { rows } = await pool.query(
		`
 SELECT current_user=$1 AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole
 AND NOT rolcreatedb AND NOT rolreplication
 AND NOT pg_has_role('migrator','MEMBER')
 AND NOT pg_has_role(CASE WHEN current_user='sales_api' THEN 'sales_worker' ELSE 'sales_api' END::name,'MEMBER')
 AND NOT has_table_privilege('crm.schema_version','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 AND NOT EXISTS (
 SELECT FROM pg_class c JOIN pg_constraint k ON k.conrelid=c.oid
 WHERE c.relnamespace='crm'::regnamespace AND k.contype='f'
 AND k.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace='crm'::regnamespace AND relname NOT IN ('mfa_credentials','mfa_backup_codes','maintenance_outbox','offboarding_routes','lead_routes','pilot_access','operators','auth_tokens','billing_events','schema_version','plans','plan_entitlements','currencies','sessions','users','security_events','login_limits'))
 AND NOT (k.confrelid='crm.tenants'::regclass AND pg_get_constraintdef(k.oid) IN ('FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id)','FOREIGN KEY (tenant_id) REFERENCES crm.tenants(tenant_id) ON DELETE RESTRICT'))
 AND NOT (c.relname='sessions' AND pg_get_constraintdef(k.oid)='FOREIGN KEY (user_id, active_membership_id) REFERENCES crm.memberships(user_id, id)')
 AND (k.conkey[1] IS DISTINCT FROM (SELECT attnum FROM pg_attribute WHERE attrelid=c.oid AND attname='tenant_id')
 OR k.confkey[1] IS DISTINCT FROM (SELECT attnum FROM pg_attribute WHERE attrelid=k.confrelid AND attname='tenant_id')
 OR cardinality(k.conkey)<2 OR NOT k.convalidated))
 AND NOT EXISTS (
 SELECT FROM pg_class c JOIN pg_index i ON i.indrelid=c.oid
 WHERE c.relnamespace='crm'::regnamespace AND c.relname NOT IN ('mfa_credentials','mfa_backup_codes','maintenance_outbox','offboarding_routes','lead_routes','pilot_access','operators','auth_tokens','billing_events','schema_version','plans','plan_entitlements','currencies','sessions','users','security_events','login_limits')
 AND NOT (c.relname='lead_forms' AND i.indisunique AND i.indisvalid AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='public_key')
 AND NOT (c.relname='tenants' AND i.indisunique AND pg_get_indexdef(i.indexrelid,1,true)='lower(slug)' AND i.indisvalid)
 AND NOT (c.relname='outbox_events' AND i.indisvalid AND i.indnatts=2 AND pg_get_indexdef(i.indexrelid,1,true)='status' AND pg_get_indexdef(i.indexrelid,2,true)='available_at')
 AND NOT (c.relname='subscriptions' AND i.indisunique AND i.indisvalid AND i.indnatts=2
 AND pg_get_indexdef(i.indexrelid,1,true)='provider' AND pg_get_indexdef(i.indexrelid,2,true)='provider_subscription_id')
 AND NOT (c.relname='invitations' AND i.indisunique AND i.indisvalid AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='token_hash')
 AND NOT (c.relname='memberships' AND i.indisunique AND i.indisvalid AND pg_get_indexdef(i.indexrelid,1,true)='user_id' AND pg_get_indexdef(i.indexrelid,2,true)='id')
 AND (NOT i.indisvalid OR i.indkey[0] IS DISTINCT FROM (SELECT attnum FROM pg_attribute WHERE attrelid=c.oid AND attname='tenant_id')))
 AND NOT EXISTS (
 SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
 WHERE c.relnamespace='crm'::regnamespace AND c.relkind IN ('r','p')
 AND a.grantee<>c.relowner AND (a.grantee NOT IN ('sales_api'::regrole,'sales_worker'::regrole)
 OR a.is_grantable OR a.privilege_type NOT IN ('SELECT','INSERT','UPDATE','DELETE')
 OR (c.relname='probes' AND a.grantee='sales_worker'::regrole AND a.privilege_type<>'SELECT')))
 AND NOT EXISTS (
 SELECT FROM pg_class c WHERE c.relnamespace='crm'::regnamespace
 AND c.relname IN ('maintenance_outbox','offboarding_routes','lead_routes','pilot_access','operators','teams','team_members','invitations','tenants','memberships','audit_events','sessions','users','security_events','login_limits')
 AND (has_any_column_privilege('sales_worker',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
 OR has_table_privilege('sales_worker',c.oid,'DELETE,TRUNCATE,TRIGGER')
 OR has_table_privilege('sales_api',c.oid,'DELETE,TRUNCATE,TRIGGER')
 OR (c.relname='maintenance_outbox' AND has_any_column_privilege('sales_api',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')) OR (c.relname='invitations' AND has_any_column_privilege('sales_api',c.oid,'SELECT'))
 OR (c.relname IN ('teams','team_members','invitations') AND has_any_column_privilege('sales_api',c.oid,'INSERT,UPDATE,REFERENCES'))
 OR (c.relname IN ('audit_events','security_events','memberships','tenants') AND has_any_column_privilege('sales_api',c.oid,'UPDATE'))
 OR (c.relname IN ('memberships','tenants','users') AND has_any_column_privilege('sales_api',c.oid,'INSERT'))))
 AND NOT has_schema_privilege('crm','CREATE')
 AND NOT EXISTS (
 SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
 WHERE c.relnamespace='crm'::regnamespace AND a.grantee<>c.relowner
 AND c.relname IN ('problem_reports','lead_forms','lead_submissions','mfa_credentials','mfa_backup_codes','auth_tokens','billing_events','email_suppressions','notification_preferences','notifications','files','import_jobs','import_rows','export_jobs','idempotency_keys','domain_events','outbox_events','plans','plan_entitlements','tags','contact_tags','account_tags','deal_tags','subscriptions','usage_counters','tenant_settings','teams','team_members','invitations','currencies','lead_sources','accounts','contacts','pipelines','pipeline_stages','deals','tasks','activities','record_assignment_history','deal_stage_history','contact_consent_events')
 AND NOT (a.grantee='sales_api'::regrole AND ((c.relname IN ('lead_forms','lead_submissions','notification_preferences','notifications','files','import_jobs','import_rows','export_jobs') AND a.privilege_type IN ('SELECT','INSERT','UPDATE'))
 OR (c.relname='usage_counters' AND a.privilege_type IN ('SELECT','INSERT'))
 OR (c.relname='outbox_events' AND a.privilege_type='SELECT')
 OR (c.relname IN ('domain_events','outbox_events') AND a.privilege_type IN ('INSERT'))
 OR (c.relname IN ('contacts') AND a.privilege_type IN ('INSERT','UPDATE'))
 OR (c.relname IN ('plans','plan_entitlements','subscriptions','currencies','tenant_settings') AND a.privilege_type IN ('SELECT'))
 OR (c.relname IN ('problem_reports','mfa_credentials','mfa_backup_codes','auth_tokens','billing_events','email_suppressions','deal_stage_history','record_assignment_history','contact_consent_events') AND a.privilege_type IN ('SELECT','INSERT'))
 OR (c.relname IN ('account_tags','deal_tags','contact_tags') AND a.privilege_type IN ('SELECT','INSERT','DELETE'))
 OR (c.relname IN ('accounts','deals','tasks','activities','pipelines','tags','lead_sources','idempotency_keys') AND a.privilege_type IN ('SELECT','INSERT','UPDATE'))
 OR (c.relname IN ('pipeline_stages') AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')))))
 AND NOT EXISTS (
 SELECT FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid CROSS JOIN LATERAL aclexplode(a.attacl) g
 WHERE c.relnamespace='crm'::regnamespace AND g.grantee<>c.relowner
 AND c.relname IN ('problem_reports','lead_forms','lead_submissions','mfa_credentials','mfa_backup_codes','auth_tokens','billing_events','email_suppressions','notification_preferences','notifications','files','import_jobs','import_rows','export_jobs','idempotency_keys','domain_events','outbox_events','plans','plan_entitlements','tags','contact_tags','account_tags','deal_tags','subscriptions','usage_counters','tenant_settings','teams','team_members','invitations','currencies','lead_sources','accounts','contacts','pipelines','pipeline_stages','deals','tasks','activities','record_assignment_history','deal_stage_history','contact_consent_events')
 AND NOT (g.grantee='sales_worker'::regrole AND c.relname='outbox_events' AND NOT g.is_grantable AND
 ((g.privilege_type='SELECT' AND a.attname IN ('tenant_id','id','type','schema_version','status','attempts','max_attempts','available_at','claimed_by','lease_until','last_error_kind','last_error_at','dedupe_key','created_at','completed_at','dead_at')) OR
 (g.privilege_type='UPDATE' AND a.attname IN ('status','attempts','available_at','claimed_by','lease_until','last_error_kind','last_error_at','completed_at','dead_at'))))
 AND NOT (g.grantee='sales_api'::regrole AND NOT g.is_grantable AND (
 (g.privilege_type='UPDATE' AND ((c.relname='problem_reports' AND a.attname='note') OR (c.relname='mfa_credentials' AND a.attname IN ('verified_at','revoked_at','last_step')) OR (c.relname='mfa_backup_codes' AND a.attname='used_at') OR (c.relname='auth_tokens' AND a.attname='used_at') OR
 (c.relname='billing_events' AND a.attname IN ('resolved_reference','checkout_url','checkout_id','tenant_id','status','attempts','processed_at')) OR
 (c.relname='subscriptions' AND a.attname IN ('plan_id','status','provider','provider_subscription_id','provider_customer_id','current_period_start','current_period_end','cancel_at','cancelled_at','last_provider_event_at','last_provider_event_id','version','updated_at')) OR
 (c.relname='usage_counters' AND a.attname IN ('value','updated_at')) OR
 (c.relname='tenant_settings' AND a.attname IN ('timezone','locale','default_currency','labels','business_hours','updated_at','updated_by','version'))))
 OR (g.privilege_type='SELECT' AND (
 (c.relname='usage_counters' AND a.attname IN ('tenant_id','metric_key','value'))
 OR (c.relname='plan_entitlements' AND a.attname IN ('plan_id','key','int_value'))
 OR (c.relname='subscriptions' AND a.attname IN ('tenant_id','plan_id','status'))
 OR (c.relname='teams' AND a.attname='name')
 OR (c.relname='contacts' AND a.attname IN ('search_name','team_id','account_id','phone_e164','whatsapp_e164','job_title','source_id','version','created_by','created_at','updated_at','last_contacted_at','consent_marketing','consent_at','unsubscribed_at'))
 OR
 (c.relname='tasks' AND a.attname IN ('tenant_id','id','deleted_at','account_id','contact_id','deal_id','created_by','assignee_id','title','status','priority','due_at'))
 OR (c.relname='activities' AND a.attname IN ('tenant_id','id','deleted_at','account_id','contact_id','deal_id','subject','type','status','timeline_at'))
 OR (c.relname='accounts' AND a.attname IN ('tenant_id','id','owner_id','deleted_at','name','domain','industry','phone_e164'))
 OR (c.relname='deals' AND a.attname IN ('tenant_id','id','owner_id','deleted_at','title','pipeline_id','stage_id','amount_minor','currency','expected_close_date'))
 OR (c.relname='contacts' AND a.attname IN ('tenant_id','id','owner_id','first_name','last_name','email','lifecycle_status','deleted_at'))
 OR (c.relname='teams' AND a.attname IN ('tenant_id','id','deleted_at'))
 OR (c.relname='team_members' AND a.attname IN ('tenant_id','team_id','membership_id')))))))
 AND (SELECT array_agg(version) FROM crm.schema_version)=
 CASE WHEN to_regclass('crm.problem_reports') IS NULL THEN ARRAY[13] WHEN to_regprocedure('crm.claim_check(bytea)') IS NULL THEN ARRAY[14] WHEN to_regclass('crm.maintenance_outbox') IS NULL THEN ARRAY[15] WHEN to_regprocedure('crm.change_member_role(bytea,uuid,integer,text,uuid)') IS NULL THEN ARRAY[16] WHEN to_regprocedure('crm.apply_onboarding()') IS NULL THEN ARRAY[17] WHEN to_regprocedure('crm.prepare_signup(bytea,jsonb)') IS NULL THEN ARRAY[18] ELSE ARRAY[19] END
 AND NOT EXISTS (
 SELECT FROM pg_class c WHERE relnamespace='crm'::regnamespace AND relkind IN ('r','p')
 AND (relowner <> 'migrator'::regrole OR (relname NOT IN ('mfa_credentials','mfa_backup_codes','maintenance_outbox','offboarding_routes','lead_routes','pilot_access','operators','auth_tokens','billing_events','schema_version','plans','plan_entitlements','currencies','sessions','users','security_events','login_limits') AND (
 NOT relrowsecurity OR NOT relforcerowsecurity
 OR NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND contype='p'
 AND pg_get_constraintdef(k.oid)=CASE
 WHEN c.relname='notification_preferences' THEN 'PRIMARY KEY (tenant_id, membership_id, channel, event_type)' WHEN c.relname='import_rows' THEN 'PRIMARY KEY (tenant_id, import_job_id, row_number)' WHEN c.relname='domain_events' THEN 'PRIMARY KEY (tenant_id, event_id)'
 WHEN c.relname='idempotency_keys' THEN 'PRIMARY KEY (tenant_id, scope_kind, scope_id, endpoint, key)'
 WHEN c.relname='contact_tags' THEN 'PRIMARY KEY (tenant_id, tag_id, contact_id)'
 WHEN c.relname='account_tags' THEN 'PRIMARY KEY (tenant_id, tag_id, account_id)'
 WHEN c.relname='deal_tags' THEN 'PRIMARY KEY (tenant_id, tag_id, deal_id)'
 WHEN c.relname='tenant_settings' THEN 'PRIMARY KEY (tenant_id)'
 WHEN c.relname='usage_counters' THEN 'PRIMARY KEY (tenant_id, metric_key, period_start)'
 WHEN c.relname='team_members' THEN 'PRIMARY KEY (tenant_id, team_id, membership_id)' ELSE 'PRIMARY KEY (tenant_id, id)' END)
 OR (SELECT count(*) FROM pg_policy WHERE polrelid=c.oid)<>CASE WHEN c.relname='outbox_events' THEN 2 ELSE 1 END
 OR (c.relname='outbox_events' AND NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=c.oid AND polname='claim_metadata' AND polroles=ARRAY['sales_worker'::regrole::oid] AND polcmd='*' AND pg_get_expr(polqual,polrelid)='true' AND pg_get_expr(polwithcheck,polrelid)='true'))
 OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=c.oid AND polname='tenant_isolation'
 AND polcmd='*' AND pg_get_expr(polqual,polrelid)=pg_get_expr(polwithcheck,polrelid)
 AND pg_get_expr(polqual,polrelid)=$2)
 OR has_table_privilege(c.oid,'TRUNCATE,TRIGGER,REFERENCES')
 )))) AS safe FROM pg_roles WHERE rolname=current_user`,
		[
			role,
			"(tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)",
		],
	);
	if (rows[0]?.safe !== true) throw Error("Unsafe database configuration");
}

export type Database = Pool;
export type TenantQuery = Parameters<
	Parameters<typeof withTenantTransaction>[2]
>[0];

export { databaseOptions };
export async function verifyStartup(api: Database, worker: Database) {
	const results = await Promise.allSettled([
		verify(api, "sales_api"),
		verify(worker, "sales_worker"),
	]);
	for (const [i, r] of results.entries()) {
		if (r.status === "fulfilled") continue;
		const key = i === 0 ? "API_URL" : "WORKER_URL";
		const hint =
			r.reason?.code === "28P01"
				? "Authentication failed. Check the role and password."
				: r.reason?.message === "Unsafe database configuration"
					? "Check the database role, grants, tenant policies and schema migrations."
					: "Check the PostgreSQL hostname, network, TLS, database and credentials.";
		console.error(`Startup database check failed for ${key}. ${hint}`);
	}
	if (results.some((r) => r.status === "rejected")) process.exit(1);
}
