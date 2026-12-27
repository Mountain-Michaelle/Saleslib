import { readdirSync, readFileSync } from "node:fs";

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
				"schema_version",
				"currencies",
				"sessions",
				"users",
				"security_events",
				"login_limits",
			].some((name) => table === `crm.${name}`)
		)
			continue;
		for (const rule of [
			"tenant_id uuid not null",
			table === "crm.team_members"
				? "primary key (tenant_id,team_id,membership_id)"
				: "primary key (tenant_id,id)",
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
