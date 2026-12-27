import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { hash } from "@node-rs/argon2";
import { chromium } from "@playwright/test";
import { auditPage, failure, session } from "@saleslib/contracts/v1/identity";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";
import { build } from "vite";

test("Chromium: verified login, isolation, fresh permissions, audit and revocation", {
	timeout: 60000,
}, async (t) => {
	const owner = connect(process.env.MIGRATOR_URL);
	const api = connect(process.env.API_URL);
	t.after(async () => {
		await Promise.all([owner.end(), api.end()]);
	});
	const a = randomUUID(),
		b = randomUUID(),
		user = randomUUID(),
		member = randomUUID();
	const email = "login@example.org",
		password = randomBytes(32).toString("hex");
	const hashValue = await hash(password, {
		memoryCost: 19456,
		timeCost: 2,
		parallelism: 1,
	});
	assert.match(hashValue, /^\$argon2id\$/);
	await owner.query(
		"insert into crm.users(id,email,password_hash,default_tenant_id,status,email_verified_at) values($1,$2,$3,$4,'active',now())",
		[user, email, hashValue, a],
	);
	for (const tenant of [a, b])
		await tx(owner, tenant, async (c) => {
			await c.query(
				"insert into crm.tenants(id,name,slug,status,region) values($1,'Test',$2,'active','eu')",
				[tenant, tenant],
			);
			await c.query(
				"insert into crm.memberships(tenant_id,id,user_id,role,status) values($1,$2,$3,'owner','active')",
				[tenant, tenant === a ? member : randomUUID(), user],
			);
		});
	await tx(owner, b, (c) =>
		c.query(
			"insert into crm.audit_events(tenant_id,actor_type,action,entity_type,entity_id,request_id) values($1,'system','hidden','test',$2,$3)",
			[b, user, randomUUID()],
		),
	);
	const child = spawn(process.execPath, ["apps/api/src/server.ts"], {
		stdio: ["ignore", "pipe", "inherit"],
	});
	t.after(() => {
		child.kill();
	});
	const [line] = await once(createInterface({ input: child.stdout }), "line");
	const base = `http://127.0.0.1:${JSON.parse(line).port}`;
	const browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
	});
	t.after(() => browser.close());
	const page = await browser.newPage();
	// A same-origin blank document for native browser fetch. No API request is intercepted.
	await page.route(`${base}/fixture`, (route) =>
		route.fulfill({
			contentType: "text/html",
			body: "<!doctype html><title>Session checks</title>",
		}),
	);
	await page.goto(`${base}/fixture`);
	const output = await build({
		configFile: false,
		logLevel: "error",
		build: {
			write: false,
			lib: {
				entry: "apps/web/src/shared/api-client/index.ts",
				name: "Saleslib",
				formats: ["iife"],
			},
		},
	});
	const bundle = Array.isArray(output) ? output[0] : output;
	assert.ok("output" in bundle);
	const chunk = bundle.output.find((item) => item.type === "chunk");
	assert.ok(chunk?.type === "chunk");
	await page.addScriptTag({ content: chunk.code });
	const call = (path: string, method = "GET", body?: unknown, csrf = true) =>
		page.evaluate(
			async ({ path, method, body, csrf }) => {
				const res = await fetch(`/api/v1/${path}`, {
					method,
					headers: {
						"Content-Type": "application/json",
						...(csrf ? { "X-CSRF": "1" } : {}),
					},
					body: JSON.stringify(body),
				});
				return {
					status: res.status,
					data: res.status === 204 ? null : await res.json(),
					tenant: res.headers.get("X-Tenant-Id"),
					cache: res.headers.get("Cache-Control"),
				};
			},
			{ path, method, body, csrf },
		);
	const me = "sessions/current";
	const input = { email, password };
	assert.equal((await call(me)).status, 401);
	assert.equal((await call("sessions", "POST", input, false)).status, 403);
	assert.equal(
		(await call("sessions", "POST", { ...input, tenant_id: b })).status,
		400,
	);
	const wrong = await call("sessions", "POST", {
		email,
		password: "incorrect",
	});
	assert.equal(wrong.status, 401);
	failure.parse(wrong.data);
	await owner.query("revoke insert on crm.audit_events from sales_api");
	try {
		assert.equal((await call("sessions", "POST", input)).status, 503);
		assert.equal(
			(
				await owner.query("select id from crm.sessions where user_id=$1", [
					user,
				])
			).rowCount,
			0,
		);
	} finally {
		await owner.query("grant insert on crm.audit_events to sales_api");
	}
	const ok = await call("sessions", "POST", input);
	assert.equal(ok.status, 201);
	assert.equal(session.parse(ok.data).membership_id, member);
	assert.equal(ok.tenant, a);
	assert.equal(ok.cache, "no-store");
	const [cookie] = await page.context().cookies();
	assert.ok(cookie?.secure && cookie.httpOnly && cookie.sameSite === "Lax");
	assert.equal(await page.evaluate(() => document.cookie), "");
	assert.equal((await call(`${me}?tenant_id=${b}`)).status, 400);
	assert.equal((await call(me)).tenant, a);
	const clientCheck = await page.evaluate(
		async ({ a, b }) => {
			const client = (
				window as unknown as {
					Saleslib: typeof import("../../apps/web/src/shared/api-client/index.ts");
				}
			).Saleslib;
			const current = await client.currentSession();
			const history = await client.readAudit(a);
			let rejected = false;
			try {
				await client.readAudit(b);
			} catch (error) {
				rejected =
					error instanceof Error && error.message === "tenant_mismatch";
			}
			return {
				id: current.tenant_id,
				action: history.items[0].action,
				rejected,
			};
		},
		{ a, b },
	);
	assert.deepEqual(clientCheck, {
		id: a,
		action: "session.login",
		rejected: true,
	});
	const audit = auditPage.parse((await call("audit-events")).data);
	assert.deepEqual(
		audit.items.map((i) => i.action),
		["session.login"],
	);
	await assert.rejects(
		tx(api, a, (c) => c.query("delete from crm.audit_events")),
		{ code: "42501" },
	);
	const change = (sql: string) => tx(owner, a, (c) => c.query(sql));
	await assert.rejects(change("update crm.memberships set role='rep'"), {
		code: "23514",
	});
	const replacement = randomUUID();
	await owner.query(
		"insert into crm.users(id,email,password_hash,default_tenant_id,status,email_verified_at) values($1,'backup@example.org',$2,$3,'active',now())",
		[replacement, hashValue, a],
	);
	await tx(owner, a, (c) =>
		c.query(
			"insert into crm.memberships(tenant_id,user_id,role,status) values($1,$2,'owner','active')",
			[a, replacement],
		),
	);
	await tx(owner, a, (c) =>
		c.query("update crm.memberships set role='rep' where id=$1", [member]),
	);
	assert.equal((await call("audit-events")).status, 403);
	assert.equal((await call(me)).data.role, "rep");
	await change("update crm.tenants set status='suspended'");
	assert.equal((await call(me)).status, 401);
	await change("update crm.tenants set status='active'");
	await change(
		"update crm.memberships set status='suspended' where role='rep'",
	);
	assert.equal((await call(me)).status, 401);
	await change("update crm.memberships set status='active'");
	assert.equal((await call(me)).status, 401);
	assert.equal((await call("sessions", "POST", input)).status, 201);
	const [fresh] = await page.context().cookies();
	assert.equal((await call(me, "DELETE", undefined, false)).status, 403);
	assert.equal((await call(me, "DELETE")).status, 204);
	assert.equal((await page.context().cookies()).length, 0);
	await page.context().addCookies([fresh]);
	assert.equal((await call(me)).status, 401);
	const events = await tx(owner, a, (c) =>
		c.query("select action,changes from crm.audit_events order by occurred_at"),
	);
	assert.deepEqual(
		events.rows.map((r) => r.action),
		["session.login", "session.login", "session.logout"],
	);
	assert.ok(events.rows.every((r) => Object.keys(r.changes).length === 0));
	for (let i = 0; i < 5; i++)
		assert.equal(
			(await call("sessions", "POST", { email, password: "wrong" })).status,
			401,
		);
	assert.equal((await call("sessions", "POST", input)).status, 429);
});
