import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { hash } from "@node-rs/argon2";
import { chromium } from "@playwright/test";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";

test("Lead capture in Chromium, isolation, consent and abuse controls", {
	timeout: 100000,
}, async (t) => {
	const owner = connect(process.env.MIGRATOR_URL);
	t.after(() => owner.end());
	const a = randomUUID(),
		b = randomUUID(),
		actor = randomUUID(),
		rep = randomUUID(),
		second = randomUUID();
	const password = randomBytes(32).toString("hex");
	const value = await hash(password, {
		memoryCost: 19456,
		timeCost: 2,
		parallelism: 1,
	});
	await owner.query(readFileSync("packages/db/seeds/pilot.sql", "utf8"));
	for (const tenant of [a, b])
		await tx(owner, tenant, async (c) => {
			await c.query(
				"insert into crm.tenants(id,name,slug,status,region) values($1,'North Studio',$1::uuid::text,'active','eu')",
				[tenant],
			);
			for (const id of tenant === a ? [actor, rep] : [second]) {
				await c.query(
					"insert into crm.users(id,email,password_hash,default_tenant_id,status,email_verified_at) values($1,$2,$3,$4,'active',now())",
					[id, `${id}@example.org`, value, tenant],
				);
				await c.query(
					"insert into crm.memberships(tenant_id,id,user_id,role,status) values($1,$2,$2,$3,'active')",
					[tenant, id, id === rep ? "rep" : "owner"],
				);
			}
			await c.query(
				"insert into crm.subscriptions(tenant_id,plan_id,status) select $1,id,'trialing' from crm.plans where code='pilot'",
				[tenant],
			);
			await c.query(
				"insert into crm.usage_counters(tenant_id,metric_key,period_start,value) values($1,'contacts','epoch',0)",
				[tenant],
			);
			await c.query(
				"insert into crm.tenant_settings(tenant_id,timezone,locale,default_currency) values($1,'Africa/Lagos','en-NG','NGN')",
				[tenant],
			);
		});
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
	const stale = await browser.newPage();
	await stale.route("**/api/v1/**", (route) =>
		route.continue({
			headers: { ...route.request().headers(), "x-client-version": "0.9.0" },
		}),
	);
	await stale.goto(`${base}/sign-in`);
	await stale
		.getByRole("button", { name: "Reload to update" })
		.waitFor({ timeout: 5000 });
	await stale.close();
	async function login(id: string) {
		const context = await browser.newContext();
		const page = await context.newPage();
		page.setDefaultTimeout(9500);
		await page.goto(`${base}/sign-in`);
		await page.getByLabel("Work email").fill(`${id}@example.org`);
		await page.locator("input[type=password]").fill(password);
		await page.getByRole("button", { name: "Sign in", exact: true }).click();
		await page.getByRole("button", { name: "Sign out" }).waitFor();
		const call = (
			path: string,
			body?: unknown,
			method = body ? "POST" : "GET",
			key: string = randomUUID(),
		) =>
			page.evaluate(
				async ({ path, method, key, body }) => {
					const res = await fetch(`/api/v1/${path}`, {
						method,
						headers: {
							"Content-Type": "application/json",
							"Idempotency-Key": key,
							"X-CSRF": "1",
						},
						body: JSON.stringify(body),
					});
					return { status: res.status, data: await res.json() };
				},
				{ path, method, key, body },
			);
		return { page, call };
	}
	const { page, call } = await login(actor);
	const peer = (await login(rep)).call;
	const outsider = (await login(second)).call;
	assert.equal((await peer("lead-forms")).status, 403);
	assert.equal((await call("pipelines/samples", {})).status, 201);
	await page.getByRole("link", { name: "Lead forms" }).click();
	await page.getByText("New form").click();
	await page.getByLabel("Form name").fill("Sales demo");
	const site = "https://example.org";
	await page.getByLabel(/Allowed sites/).fill(site);
	await page
		.getByLabel("Consent statement")
		.fill("Contact me about my enquiry.");
	await page.getByText("Save form").click();
	await page.getByText("Website embed", { exact: true }).click();
	await page.locator("pre").waitFor();
	const html = await page.locator("pre").textContent();
	assert.ok(html?.startsWith("<form>"));
	assert.ok(html);
	const form = (await call("lead-forms")).data.items[0];
	assert.ok(form.public_key);
	assert.deepEqual((await outsider("lead-forms")).data.items, []);
	const path = `${base}/public/v1/leads?key=${form.public_key}`;
	const submit = (data: object, key: string = randomUUID(), origin = site) =>
		page.request.post(path, {
			headers: { "Idempotency-Key": key, Origin: origin },
			data,
		});
	const data = {
		email: "visitor@example.org",
		phone: "+1 (312) 555-0123",
		consent: true,
	};
	for (const extra of [
		{ tenant_id: b },
		{ owner_id: rep },
		{ website: "spam" },
		{ consent: false },
		{ role: "admin" },
	])
		assert.equal((await submit({ ...data, ...extra })).status(), 400);
	assert.equal(
		(await submit(data, randomUUID(), "https://not.example.org")).status(),
		403,
	);
	assert.equal(
		(await submit({ ...data, first_name: "A".repeat(9000) })).status(),
		413,
	);
	const key = randomUUID();
	const pair = await Promise.all([submit(data, key), submit(data, key)]);
	for (const res of pair) assert.equal(res.status(), 202);
	assert.equal((await submit(data)).status(), 202);
	const visitor = await browser.newPage();
	await visitor
		.context()
		.grantPermissions(["local-network-access"], { origin: site });
	visitor.setDefaultTimeout(7500);
	await visitor.route(`${site}/`, (route) =>
		route.fulfill({ contentType: "text/html", body: html }),
	);
	await visitor.goto(site);
	await visitor.getByLabel("Email").fill("browser@example.org");
	await visitor.getByRole("checkbox").check();
	await visitor.getByText("Submit").click();
	await visitor.getByText(/Thank you/).waitFor();
	await tx(owner, a, async (c) => {
		assert.equal((await c.query("SELECT 1 FROM crm.contacts")).rowCount, 2);
		assert.equal(
			(
				await c.query(
					"SELECT 1 FROM crm.contacts WHERE owner_id=$1 AND phone_e164='+13125550123'",
					[actor],
				)
			).rowCount,
			1,
		);
		assert.equal(
			(
				await c.query(
					"SELECT 1 FROM crm.contact_consent_events WHERE source='form'",
				)
			).rowCount,
			3,
		);
		assert.equal(
			(
				await c.query(
					"SELECT 1 FROM crm.lead_submissions WHERE status='rejected'",
				)
			).rowCount,
			5,
		);
	});
	assert.equal(
		(await call("lead-forms", { id: form.id, version: 1, action: "disable" }))
			.status,
		200,
	);
	assert.equal((await submit(data)).status(), 403);
	assert.equal(
		(await call("lead-forms", { id: form.id, version: 2, action: "enable" }))
			.status,
		200,
	);
	assert.equal(
		(await call("lead-forms", { id: form.id, version: 3, action: "rotate" }))
			.status,
		200,
	);
	assert.equal((await submit(data)).status(), 403);
	let status = 0;
	for (let n = 0; n < 35 && status !== 429; n++)
		status = (await submit(data)).status();
	assert.equal(status, 429);
	await page.getByText("Report a problem").click();
	await page.getByLabel("What happened?").fill("Test issue from the sandbox");
	await page.getByLabel(/Include my note/).check();
	await page.getByText("Submit report").click();
	await page.getByText(/Report saved/).waitFor();
	assert.equal(
		await tx(
			owner,
			a,
			async (c) =>
				(
					await c.query(
						"SELECT 1 FROM crm.problem_reports WHERE screen='lead-forms' AND note IS NOT NULL",
					)
				).rowCount,
		),
		1,
	);
	assert.equal(
		await tx(
			owner,
			b,
			async (c) =>
				(await c.query("SELECT 1 FROM crm.problem_reports")).rowCount,
		),
		0,
	);
	await owner.query(
		"UPDATE crm.login_limits SET attempts=300,expires_at=now()+interval '60 seconds' WHERE key=convert_to('tenant/api/'||$1::text,'UTF8')",
		[a],
	);
	assert.equal((await peer("contacts")).status, 429);
	assert.equal((await outsider("contacts")).status, 200);
	await page.getByText("Service status").click();
	await page.getByText("API and database checks passed.").waitFor();
});
