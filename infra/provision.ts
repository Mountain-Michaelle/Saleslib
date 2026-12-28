import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, hkdfSync } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect, type Database } from "@saleslib/db/gateway";

import { preview } from "./offboard.ts";

let phase = "configuration";
function required(name: string) {
	phase = `missing or invalid ${name}`;
	const value = process.env[name]?.trim();
	delete process.env[name];
	assert(value);
	return value;
}
function endpoint(name: string) {
	const url = new URL(required(name));
	assert(url.username && url.password && url.pathname.length > 1);
	if (process.argv.includes("--local-rehearsal"))
		assert.equal(url.hostname, "127.0.0.1");
	else {
		assert.match(url.hostname, /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/);
		url.hostname = url.hostname.replace(/-pooler\./, ".");
	}
	return url;
}
async function transaction(
	db: Database,
	fn: (
		q: (sql: string, args?: string[]) => Promise<Record<string, string>[]>,
	) => Promise<void>,
) {
	const c = await db.connect();
	try {
		await c.query(
			"BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='9s'; SET LOCAL search_path=pg_catalog",
		);
		await c.query(
			"SELECT pg_advisory_xact_lock(hashtext('saleslib:maintenance:v1'))",
		);
		await fn(async (sql, args) => (await c.query(sql, args)).rows);
		await c.query("COMMIT");
	} catch (e) {
		await c.query("ROLLBACK");
		throw e;
	} finally {
		c.release();
	}
}
type Query = Parameters<Parameters<typeof transaction>[1]>[0];
async function migrate(q: Query) {
	phase = "LEDGER_ADMIN_URL independent database check";
	assert.equal(
		(await q("SELECT FROM pg_namespace WHERE nspname='crm'")).length,
		0,
	);
	const dir = "packages/db/ledger/migrations";
	const files = readdirSync(dir)
		.filter((x) => x.endsWith(".sql"))
		.sort();
	const exists = (
		await q(
			"SELECT FROM pg_namespace WHERE nspname='recovery' AND nspowner=current_user::regrole",
		)
	).length;
	phase = "ledger migration history and ownership";
	const history = exists
		? await q(
				"SELECT version,digest FROM recovery.schema_history ORDER BY version",
			)
		: [];
	assert(history.length <= files.length);
	for (const [i, file] of files.entries()) {
		assert(file.startsWith(`${String(i + 1).padStart(4, "0")}_`));
		const sql = readFileSync(`${dir}/${file}`, "utf8");
		const digest = createHash("sha256").update(sql).digest("hex");
		phase = `ledger migration ${file}`;
		if (history[i]) {
			assert.equal(Number(history[i].version), i + 1);
			assert.equal(history[i].digest, digest);
			continue;
		}
		await q(sql);
		if (i === 0)
			await q(
				"CREATE TABLE recovery.schema_history(version integer PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
			);
		await q(
			"INSERT INTO recovery.schema_history(version,digest) VALUES($1,$2)",
			[String(i + 1), digest],
		);
	}
	assert.equal(
		(
			await q(
				"SELECT FROM pg_trigger WHERE tgrelid='recovery.holds'::regclass AND tgname='serialize_hold' AND tgenabled='O'",
			)
		).length,
		1,
	);
}
const functions = [
	"purge_candidates(integer)",
	"freeze_workspace(uuid,integer)",
	"purge_objects(uuid)",
	"finish_purge(uuid,text[])",
].map((x) => `crm.${x}`);
async function login(
	q: Query,
	user: string,
	password: string,
	rotate: boolean,
) {
	phase = `${user} privilege inventory`;
	const existing = await q("SELECT FROM pg_roles WHERE rolname=$1", [user]);
	if (existing.length) {
		assert.equal(
			(
				await q(
					"SELECT FROM pg_roles r WHERE rolname=$1 AND rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit) AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid) AND NOT EXISTS(SELECT FROM pg_database WHERE datdba=r.oid)",
					[user],
				)
			).length,
			1,
		);
	}
	if (!existing.length || rotate) {
		phase = `${user} role provisioning`;
		const stmt = existing.length
			? "ALTER ROLE %I PASSWORD %L"
			: "CREATE ROLE %I LOGIN NOINHERIT PASSWORD %L";
		const [ddl] = await q("SELECT format($1,$2::text,$3::text) stmt", [
			stmt,
			user,
			password,
		]);
		await q(ddl.stmt);
	}
}
async function main() {
	const crm = endpoint("NEON_ADMIN_URL"),
		ledger = endpoint("LEDGER_ADMIN_URL");
	phase = "independent LEDGER_ADMIN_URL required";
	assert(crm.host !== ledger.host || crm.pathname !== ledger.pathname);
	const master = required("MIGRATOR_PASSWORD");
	assert(master.length >= 24);
	const recipient = required("AGE_RECIPIENT");
	assert.match(recipient, /^age1[a-z0-9]+$/);
	const version = process.env.OFFBOARD_KEY_VERSION || "1";
	phase = "OFFBOARD_KEY_VERSION";
	assert.match(version, /^[1-9][0-9]{0,8}$/);
	const rotate = process.argv.includes("--rotate");
	function runtime(url: URL, user: string) {
		const result = new URL(url);
		result.username = user;
		result.password = Buffer.from(
			hkdfSync(
				"sha256",
				master,
				url.host + url.pathname,
				`saleslib/maintenance/${user}/${version}`,
				32,
			),
		).toString("hex");
		return result;
	}
	const off = runtime(crm, "sales_offboard"),
		book = runtime(ledger, "sales_ledger");
	const owner = new URL(crm);
	owner.username = "migrator";
	owner.password = encodeURIComponent(master);
	phase = "encrypt Render environment using AGE_RECIPIENT";
	const encrypted = execFileSync("age", ["-r", recipient], {
		input: `OFFBOARD_URL=${off.href}\nDELETION_LEDGER_URL=${book.href}\n`,
		env: { PATH: process.env.PATH },
		stdio: ["pipe", "pipe", "ignore"],
	});
	async function use(
		url: URL,
		label: string,
		fn: (db: Database) => Promise<void>,
	) {
		phase = label;
		const db = connect(url.href, 30000);
		try {
			await fn(db);
		} finally {
			await db.end();
		}
	}
	await use(owner, "MIGRATOR_PASSWORD and CRM schema preflight", async (db) => {
		assert(
			(await db.query("SELECT version FROM crm.schema_version")).rows[0]
				.version >= 15,
		);
		assert.equal(
			(await db.query("SELECT FROM pg_namespace WHERE nspname='recovery'"))
				.rowCount,
			0,
		);
	});
	await use(ledger, "LEDGER_ADMIN_URL connection", (db) =>
		transaction(db, async (q) => {
			await migrate(q);
			await login(q, book.username, book.password, rotate);
			phase = "ledger grants";
			await q(
				"GRANT USAGE ON SCHEMA recovery TO sales_ledger; GRANT SELECT ON recovery.holds,recovery.deletions TO sales_ledger; GRANT INSERT(tenant_id) ON recovery.deletions TO sales_ledger",
			);
		}),
	);
	await use(crm, "NEON_ADMIN_URL connection", (db) =>
		transaction(db, (q) => login(q, off.username, off.password, rotate)),
	);
	await use(owner, "migration role grants", (db) =>
		transaction(db, async (q) => {
			await q(
				`GRANT USAGE ON SCHEMA crm TO sales_offboard; GRANT EXECUTE ON FUNCTION ${functions.join(",")} TO sales_offboard`,
			);
		}),
	);
	for (const [url, schema] of [
		[book, "recovery"],
		[off, "crm"],
	] as const) {
		await use(
			url,
			`${url.username} restricted login and permissions`,
			async (db) => {
				const bad = await db.query(
					`SELECT FROM pg_class c WHERE relnamespace=$1::regnamespace AND relkind IN ('r','p') AND (
 has_table_privilege(c.oid,'TRUNCATE,DELETE,TRIGGER,REFERENCES') OR has_any_column_privilege(c.oid,'UPDATE,REFERENCES')
 OR (has_any_column_privilege(c.oid,'SELECT') AND NOT ($1::text='recovery' AND relname IN ('holds','deletions')))
 OR EXISTS(SELECT FROM pg_attribute a WHERE attrelid=c.oid AND attnum>0 AND NOT attisdropped AND has_column_privilege(c.oid,attnum,'INSERT') AND NOT ($1::text='recovery' AND relname='deletions' AND attname='tenant_id')))`,
					[schema],
				);
				assert.equal(bad.rowCount, 0);
				assert.equal(
					(
						await db.query("SELECT has_schema_privilege($1,'CREATE') unsafe", [
							schema,
						])
					).rows[0].unsafe,
					false,
				);
				if (schema === "crm") {
					for (const f of functions)
						assert(
							(
								await db.query(
									"SELECT has_function_privilege($1,'EXECUTE') ok",
									[f],
								)
							).rows[0].ok,
						);
					await db.query("SELECT count(*) FROM crm.purge_candidates(30)");
				} else {
					await db.query(
						"SELECT * FROM recovery.holds,recovery.deletions LIMIT 0",
					);
					assert(
						(
							await db.query(
								"SELECT has_column_privilege('recovery.deletions','tenant_id','INSERT') ok",
							)
						).rows[0].ok,
					);
				}
				console.log(`${url.username} restricted access verified`);
			},
		);
	}
	phase = "read-only offboarding preview";
	const db = connect(off.href),
		log = connect(book.href);
	try {
		console.log(
			await preview(db, log, Number(process.env.OFFBOARD_RETENTION_DAYS || 30)),
		);
	} finally {
		await Promise.all([db.end(), log.end()]);
	}
	phase = "write encrypted Render environment";
	writeFileSync("offboarding.env.age", encrypted, { mode: 0o600 });
	console.log("Independent ledger provisioned. No workspace purge executed.");
}
main().catch((e) => {
	const code = /^[A-Z0-9]{5}$/.test(e.code) ? e.code : "validation";
	console.error(`Provisioning failed during ${phase} (${code}).`);
	process.exitCode = 1;
});
