import { readdirSync, readFileSync } from "node:fs";

const specialKeys = new Map([
	[
		"crm.notification_preferences",
		"tenant_id,membership_id,channel,event_type",
	],
	["crm.import_rows", "tenant_id,import_job_id,row_number"],
	["crm.domain_events", "tenant_id,event_id"],
	["crm.idempotency_keys", "tenant_id,scope_kind,scope_id,endpoint,key"],
	["crm.contact_tags", "tenant_id,tag_id,contact_id"],
	["crm.account_tags", "tenant_id,tag_id,account_id"],
	["crm.deal_tags", "tenant_id,tag_id,deal_id"],
	["crm.tenant_settings", "tenant_id"],
	["crm.usage_counters", "tenant_id,metric_key,period_start"],
	["crm.team_members", "tenant_id,team_id,membership_id"],
]);
for (const file of [
	...readdirSync("packages/db/migrations")
		.filter((x) => /^\d.*sql$/.test(x))
		.map((x) => `packages/db/migrations/${x}`),
	"tests/isolation/probe.sql",
]) {
	const sql = readFileSync(file, "utf8").toLowerCase().replace(/\s+/g, " ");
	for (const [, table, body] of sql.matchAll(
		/create table ([\w.]+) ?\((.*?)\);/g,
	)) {
		if (
			[
				"maintenance_outbox",
				"offboarding_routes",
				"lead_routes",
				"pilot_access",
				"operators",
				"mfa_credentials",
				"mfa_backup_codes",
				"auth_tokens",
				"billing_events",
				"schema_version",
				"currencies",
				"plans",
				"plan_entitlements",
				"sessions",
				"users",
				"security_events",
				"login_limits",
			].some((name) => table === `crm.${name}`)
		)
			continue;
		for (const rule of [
			"tenant_id uuid not null",
			`primary key (${specialKeys.get(table) ?? "tenant_id,id"})`,
		])
			if (!body.includes(rule)) throw Error(`${table} missing ${rule}`);
		for (const rule of [
			"enable row level security",
			"force row level security",
		])
			if (!sql.includes(`alter table ${table} ${rule}`))
				throw Error(`${table} missing ${rule}`);
		if (
			!sql.includes(`create policy tenant_isolation on ${table} using (`) ||
			!sql.includes("with check (")
		)
			throw Error(`${table} missing policy`);
	}
}
