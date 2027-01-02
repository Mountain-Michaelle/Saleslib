import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { chromium } from "@playwright/test";
import {
	connect,
	withTenantTransaction as tx,
	verify,
} from "@saleslib/db/gateway";

let phase = "credential validation";
function secret(name: string) {
	const value = process.env[name];
	delete process.env[name];
	if (!value) {
		phase = `missing ${name}`;
		throw Error("Missing credential");
	}
	return value;
}
const roles = ["migrator", "sales_api", "sales_worker"] as const;
type Role = (typeof roles)[number];
type Pool = ReturnType<typeof connect>;
async function transaction(
	pool: Pool,
	run: (
		query: (sql: string, args?: string[]) => Promise<Record<string, string>[]>,
	) => Promise<void>,
) {
	const c = await pool.connect();
	try {
		await c.query("BEGIN");
		await c.query(
			"SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s'",
		);
		await run(async (sql, args) => (await c.query(sql, args)).rows);
		await c.query("COMMIT");
	} catch (error) {
		await c.query("ROLLBACK");
		throw error;
	} finally {
		c.release();
	}
}

async function bootstrap(admin: Pool, passwords: Record<Role, string>) {
	await transaction(admin, async (query) => {
		phase = "staging role and schema inventory";
		await query("SELECT pg_advisory_xact_lock(hashtext('saleslib:stage0'))");
		const existing = await query(
			"SELECT rolname FROM pg_roles WHERE rolname IN ('migrator','sales_api','sales_worker')",
		);
		const [schema] = await query(
			"SELECT nspowner::regrole::text AS owner FROM pg_namespace WHERE nspname='crm'",
		);
		if (existing.length || schema) {
			assert.equal(existing.length, 3);
			assert.equal(schema?.owner, "migrator");
			return;
		}
		// Only initialize an empty staging target. Never reset existing passwords.
		for (const role of roles) {
			phase = `create ${role}`;
			const [ddl] = await query(
				"SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', $1::text,$2::text) AS stmt",
				[role, passwords[role]],
			);
			await query(ddl.stmt);
		}
		phase = "create restricted schema";
		await query("GRANT migrator TO CURRENT_USER");
		await query("CREATE SCHEMA crm AUTHORIZATION migrator");
		await query("REVOKE migrator FROM CURRENT_USER");
	});
}
async function migrate(owner: Pool) {
	await transaction(owner, async (query) => {
		await query("SELECT pg_advisory_xact_lock(hashtext('saleslib:stage0'))");
		const [schema] = await query(
			"SELECT to_regclass('crm.schema_version') AS name",
		);
		if (!schema.name)
			await query(
				readFileSync("packages/db/migrations/0001_schema_version.sql", "utf8"),
			);
		const current = await query("SELECT version::text FROM crm.schema_version");
		assert.equal(current.length, 1);
		const steps = [
			"0002_identity",
			"0003_teams",
			"0004_records",
			"0005_record_reads",
			"0006_configuration",
			"0007_work_reads",
			"0008_crm_writes",
			"0009_daily",
			"0010_commercial",
			"0011_offers",
			"0012_mfa",
			"0013_capture",
			"0014_reports",
			"0015_lifecycle",
			"0016_scheduler",
			"0017_admin",
			"0018_onboarding",
			"0019_email_first",
		];
		const version = Number(current[0].version);
		assert.ok(
			Number.isInteger(version) && version >= 1 && version <= steps.length + 1,
		);
		for (const file of steps.slice(version - 1)) {
			await query(readFileSync(`packages/db/migrations/${file}.sql`, "utf8"));
		}
		const rows = await query("SELECT version::text FROM crm.schema_version");
		assert.deepEqual(rows, [{ version: "19" }]);
		await query(readFileSync("packages/db/seeds/pilot.sql", "utf8"));
	});
}

// One explicit staging backfill. Inventory uses the same read access as pg_dump.
// All writes run under the restricted migrator with a transaction-local tenant.
async function stagingTrials(adminUrl: string, owner: Pool) {
	phase = "staging trial inventory";
	const inventory = connect(adminUrl);
	try {
		const ids: string[] = [];
		await transaction(inventory, async (query) => {
			// Fail if RLS would silently return a partial inventory.
			await query("SET LOCAL row_security=off");
			for (const row of await query(
				"SELECT tenant_id FROM crm.tenants WHERE status='active' ORDER BY tenant_id",
			))
				ids.push(row.tenant_id);
		});
		phase = "staging pilot trials";
		let added = 0;
		for (const id of ids)
			await tx(owner, id, async (c) => {
				const locked = await c.query(
					"SELECT tenant_id FROM crm.tenants WHERE tenant_id=$1 AND status='active' FOR UPDATE",
					[id],
				);
				if (!locked.rowCount) return;
				const result = await c.query(
					`INSERT INTO crm.subscriptions(tenant_id,plan_id,status)
 SELECT $1,id,'trialing' FROM crm.plans WHERE code='pilot'
 AND NOT EXISTS(SELECT FROM crm.subscriptions WHERE tenant_id=$1)
 RETURNING id`,
					[id],
				);
				if (!result.rowCount) return;
				await c.query(
					`INSERT INTO crm.usage_counters(tenant_id,metric_key,period_start,value)
 SELECT $1::uuid,'seats','epoch'::timestamptz,count(*) FROM crm.memberships WHERE tenant_id=$1 AND status='active'
 UNION ALL SELECT $1::uuid,'contacts','epoch'::timestamptz,count(*) FROM crm.contacts WHERE tenant_id=$1 AND deleted_at IS NULL
 ON CONFLICT DO NOTHING`,
					[id],
				);
				added++;
			});
		console.log(
			"Active staging workspaces",
			ids.length,
			"new pilot trials",
			added,
		);
	} finally {
		await inventory.end();
	}
}
async function isolation(owner: Pool, api: Pool, worker: Pool) {
	const table = `crm.stage0_${crypto.randomUUID().replaceAll("-", "")}`;
	const fixture = readFileSync("tests/isolation/probe.sql", "utf8").replaceAll(
		"crm.probes",
		table,
	);
	await transaction(owner, async (query) => {
		await query(fixture);
	});
	try {
		await verify(api, "sales_api");
		await verify(worker, "sales_worker");
		const tenants = [crypto.randomUUID(), crypto.randomUUID()];
		const id = crypto.randomUUID();
		for (const tenant of tenants)
			await tx(api, tenant, (c) =>
				c.query(
					`INSERT INTO ${table}(tenant_id,id,label) VALUES($1,$2,$1::uuid::text)`,
					[tenant, id],
				),
			);
		for (const pool of [api, worker]) {
			await Promise.all(
				Array.from({ length: 8 }, (_, i) => {
					const tenant = tenants[i % 2];
					return tx(pool, tenant, async (c) => {
						assert.deepEqual(
							(await c.query(`SELECT label FROM ${table}`)).rows,
							[{ label: tenant }],
						);
					});
				}),
			);
			assert.equal((await pool.query(`SELECT * FROM ${table}`)).rowCount, 0);
		}
		await assert.rejects(
			tx(api, tenants[0], (c) =>
				c.query(
					`INSERT INTO ${table}(tenant_id,id,label) VALUES ($1,$2,'forged')`,
					[tenants[1], crypto.randomUUID()],
				),
			),
			{ code: "42501" },
		);
		await assert.rejects(
			tx(worker, tenants[0], (c) => c.query(`DELETE FROM ${table}`)),
			{ code: "42501" },
		);
	} finally {
		await owner.query(`DROP TABLE ${table}`);
	}
}
async function browserCheck(api: string, worker: string) {
	const child = spawn(process.execPath, ["apps/api/src/server.ts"], {
		env: {
			APP_ENV: "test",
			PORT: "0",
			API_URL: api,
			WORKER_URL: worker,
			BUILD_SHA: process.env.GITHUB_SHA,
		},
		stdio: ["ignore", "pipe", "ignore"],
	});
	try {
		const lines = createInterface({ input: child.stdout });
		const [line] = await Promise.race([
			once(lines, "line"),
			once(child, "exit").then(() => {
				throw Error("API startup");
			}),
		]);
		const browser = await chromium.launch({
			executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
		});
		try {
			const page = await browser.newPage();
			for (const [route, state] of [
				["health", "live"],
				["ready", "ready"],
			]) {
				const response = await page.goto(
					`http://127.0.0.1:${JSON.parse(line).port}/${route}`,
				);
				assert.ok(response);
				assert.equal(response.status(), 200);
				assert.equal((await response.json()).status, state);
			}
		} finally {
			await browser.close();
		}
	} finally {
		child.kill();
	}
}
async function main() {
	const url = new URL(secret("NEON_ADMIN_URL").trim());
	const passwords = {
		migrator: secret("MIGRATOR_PASSWORD"),
		sales_api: secret("SALES_API_PASSWORD"),
		sales_worker: secret("SALES_WORKER_PASSWORD"),
	};
	assert.equal(new Set(Object.values(passwords)).size, 3);
	const local = process.argv[2] === "--local-rehearsal";
	if (local) assert.equal(url.hostname, "127.0.0.1");
	else {
		assert.match(url.hostname, /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/);
		url.hostname = url.hostname.replace(/-pooler\./, ".");
	}
	function runtime(role: Role, pooled = false) {
		const target = new URL(url);
		target.username = role;
		target.password = encodeURIComponent(passwords[role]);
		if (pooled) target.hostname = target.hostname.replace(".", "-pooler.");
		return target.href;
	}
	phase = "admin connection";
	const admin = connect(url.href, 30000);
	try {
		await bootstrap(admin, passwords);
		phase = "search extensions";
		await admin.query(
			"CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;",
		);
		await admin.query(
			"CREATE EXTENSION IF NOT EXISTS btree_gin WITH SCHEMA public;",
		);
	} finally {
		await admin.end();
	}
	phase = "schema migration";
	const owner = connect(runtime("migrator"));
	try {
		await migrate(owner);
		if (process.env.STAGING_TRIALS === "true")
			await stagingTrials(url.href, owner);
		for (const pooled of local ? [false] : [false, true]) {
			phase = pooled ? "pooled isolation" : "direct isolation";
			const api = connect(runtime("sales_api", pooled)),
				worker = connect(runtime("sales_worker", pooled));
			try {
				await isolation(owner, api, worker);
			} finally {
				await Promise.all([api.end(), worker.end()]);
			}
			console.log(phase, "passed");
		}
	} finally {
		await owner.end();
	}
	phase = "Chromium API probes";
	await browserCheck(
		runtime("sales_api", !local),
		runtime("sales_worker", !local),
	);
	console.log("Chromium health and readiness passed");
}
main().catch((error) => {
	const code =
		typeof error?.code === "string" && /^[A-Z0-9_]{5,30}$/.test(error.code)
			? error.code
			: /timeout|timed out/i.test(error?.message ?? "")
				? "timeout"
				: "configuration";
	console.error(`::error::Stage 0 failed during ${phase} (${code})`);
	process.exitCode = 1;
});
