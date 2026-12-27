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

test("CRM live writes, isolation, concurrent retries, rollback and history", {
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
	async function login(id: string) {
		const context = await browser.newContext();
		const page = await context.newPage();
		page.setDefaultTimeout(6000);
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
	async function write(path: string, body: unknown, method = "POST") {
		const res = await call(path, body, method);
		assert.ok(res.status < 300, JSON.stringify({ path, ...res }));
		return res.data;
	}
	assert.equal((await peer("pipelines/samples", {})).status, 403);
	const pipeline = await write("pipelines/samples", {});
	const stages = (await call("pipeline-stages")).data.items;
	assert.equal(stages.length, 5);
	const stage = stages.find((s: { kind: string }) => s.kind === "open"),
		won = stages.find((s: { kind: string }) => s.kind === "won");
	const key = randomUUID();
	const make = () => call("accounts", { name: "Maple" }, "POST", key);
	const [one, two] = await Promise.all([make(), make()]);
	assert.equal(one.status, 201);
	assert.deepEqual(one, two);
	assert.equal(
		(await call("accounts", { name: "Different" }, "POST", key)).status,
		422,
	);
	const account = one.data.id;
	assert.equal(
		(
			await outsider(
				`accounts/${account}`,
				{ version: 1, name: "Leak" },
				"PATCH",
			)
		).status,
		404,
	);
	assert.equal(
		(await peer(`accounts/${account}`, { version: 1 }, "DELETE")).status,
		404,
	);
	assert.equal(
		(await call("contacts", { tenant_id: b, email: "a@example.org" })).status,
		422,
	);
	assert.equal((await call("contacts", {})).status, 422);
	const lead = await write("contacts", {
		first_name: "Ari",
		email: "Ari@example.org",
		account_id: account,
	});
	const contact = `contacts/${lead.id}`;
	await write(contact, { version: 1, job_title: "Director" }, "PATCH");
	assert.equal(
		(await call(contact, { version: 1, first_name: "Old" }, "PATCH")).status,
		409,
	);
	assert.equal(
		(
			await call(`${contact}/convert`, {
				version: 2,
				title: "No",
				pipeline_id: pipeline.id,
				stage_id: randomUUID(),
			})
		).status,
		422,
	);
	const deal = await write(`${contact}/convert`, {
		version: 2,
		title: "Launch",
		pipeline_id: pipeline.id,
		stage_id: stage.id,
		amount: { currency: "NGN", amount_minor: "9007199254740993" },
	});
	assert.equal(
		(await call(`accounts/${account}`, { version: 1 }, "DELETE")).status,
		409,
	);
	const dealPath = `deals/${deal.deal_id}`;
	await write(`${dealPath}/move-stage`, {
		version: 1,
		pipeline_id: pipeline.id,
		stage_id: won.id,
	});
	assert.equal((await call(`${dealPath}/overview`)).data.history.length, 2);
	const task = await write("tasks", {
		title: "Call",
		due_at: "2020-01-01T00:00:00.000Z",
		contact_id: lead.id,
	});
	assert.equal((await call("tasks?overdue=true")).data.items[0].id, task.id);
	assert.equal((await peer("tasks?overdue=true")).data.items.length, 0);
	const note = await write("activities", {
		type: "note",
		body: "Call notes",
		contact_id: lead.id,
	});
	await write(`activities/${note.id}`, { version: 1, body: "Edited" }, "PATCH");
	assert.equal(
		(
			await call(`tasks/${task.id}/assign`, {
				version: 1,
				assignee_id: rep,
			})
		).status,
		403,
	);
	const tag = await write("tags", { name: "Partner" });
	const source = (await call("lead-sources")).data.items[0];
	for (const [name, id] of Object.entries({
		accounts: account,
		contacts: lead.id,
		deals: deal.deal_id,
		tasks: task.id,
		activities: note.id,
		pipelines: pipeline.id,
		"pipeline-stages": stage.id,
		tags: tag.id,
		"lead-sources": source.id,
		"tenant-settings": a,
	})) {
		const path = `${name}/${id}`;
		assert.equal((await call(`${path}/overview`)).status, 200, path);
		assert.equal((await outsider(`${path}/overview`)).status, 404, path);
		for (const method of ["PATCH", "DELETE"])
			assert.equal(
				(await outsider(path, { version: 1 }, method)).status,
				404,
				`${path} ${method}`,
			);
		assert.equal((await outsider(name, { tenant_id: a })).status, 422, name);
	}
	for (const name of [
		"members",
		"teams",
		"pipelines",
		"pipeline-stages",
		"tags",
		"lead-sources",
		"tenant-settings",
	]) {
		const other = await outsider(name);
		assert.equal(other.status, 200, name);
		assert.ok(
			other.data.items.every(
				(row: { id: string }) => row.id === second || row.id === b,
			),
			name,
		);
	}
	for (const [path, body] of Object.entries({
		[`${contact}/convert`]: {
			title: "Leak",
			pipeline_id: pipeline.id,
			stage_id: stage.id,
		},
		[`${dealPath}/move-stage`]: {
			pipeline_id: pipeline.id,
			stage_id: stage.id,
		},
		[`${contact}/assign`]: { owner_id: second },
		[`${contact}/tag`]: { tag_id: tag.id },
		[`${contact}/untag`]: { tag_id: tag.id },
		[`${contact}/consent`]: {
			purpose: "marketing_email",
			action: "withdrawn",
			consent_text_version: "1",
		},
		[`${contact}/restore`]: {},
		...Object.fromEntries(
			["complete", "cancel", "reopen"].map((action) => [
				`tasks/${task.id}/${action}`,
				{},
			]),
		),
	}))
		assert.equal(
			(await outsider(path, { version: 1, ...body })).status,
			404,
			path,
		);
	assert.equal(
		(await call(`accounts/${account}/overview`)).data.deals.length,
		1,
	);
	await write(`${contact}/tag`, { version: 3, tag_id: tag.id });
	await write(`${contact}/consent`, {
		version: 4,
		purpose: "marketing_email",
		action: "granted",
		consent_text_version: "1",
	});
	const moved = await write(`${contact}/assign`, {
		version: 5,
		owner_id: rep,
		move_open_tasks: true,
	});
	assert.equal(moved.moved_tasks, 1);
	assert.equal((await peer(`tasks/${task.id}`)).data.assignee_id, rep);
	await write(`tasks/${task.id}/cancel`, { version: 2 });
	await write(`tasks/${task.id}/reopen`, { version: 3 });
	await write(`tasks/${task.id}/complete`, { version: 4 });
	await write(contact, { version: 6 }, "DELETE");
	await write(`${contact}/restore`, { version: 7 });
	await tx(owner, a, async (c) => {
		const count = async (table: string) =>
			(await c.query(`SELECT count(*)::int n FROM crm.${table}`)).rows[0].n;
		assert.equal(await count("deal_stage_history"), 2);
		assert.equal(await count("record_assignment_history"), 1);
		assert.equal(await count("domain_events"), await count("outbox_events"));
		assert.equal(
			(await c.query("SELECT value FROM crm.usage_counters")).rows[0].value,
			"1",
		);
	});
	await page.reload();
	const link = (name: string) => page.getByRole("link", { name, exact: true });
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const form = page.getByRole("dialog");
	const submit = async (name: string) => {
		await form.getByRole("button", { name, exact: true }).click();
		await form.waitFor({ state: "hidden", timeout: 5000 });
	};
	await page.getByText("No overdue tasks.").waitFor();
	await link("Deals").click();
	await page.getByText("Launch", { exact: true }).first().waitFor();
	await button("List").click();
	await page.getByText("Launch", { exact: true }).first().click();
	await page.getByText("Stage history").waitFor();
	await button("Move stage").click();
	await form.getByLabel("Stage", { exact: true }).selectOption(stage.id);
	await submit("Move stage");
	await link("Accounts").click();
	await button("+ Create account").click();
	await form.getByLabel("Name", { exact: true }).fill("Birch Labs");
	await submit("Create account");
	await page.getByRole("heading", { name: "Birch Labs" }).waitFor();
	await button("Edit").click();
	await form.getByLabel("Industry").fill("Design");
	await submit("Save changes");
	await page.getByText("Design", { exact: true }).waitFor();
	await button("Add task").click();
	await form.getByLabel("Title").fill("Prepare proposal");
	await submit("Create task");
	await page.getByRole("heading", { name: "Prepare proposal" }).waitFor();
	await button("Complete").click();
	await submit("Complete");
	await button("Reopen").waitFor();
	await page.getByText("Quick add", { exact: false }).first().click();
	await button("Contact").click();
	await form.getByLabel("First name").fill("Ada");
	await submit("Create contact");
	await page.getByRole("heading", { name: "Ada" }).waitFor();
	await button("Log activity").click();
	await form.getByLabel("Subject").fill("Introduction");
	await submit("Create activity");
	await page.getByRole("heading", { name: "Introduction" }).waitFor();
	await link("Settings").click();
	await link("Stages").click();
	await page.getByText("Qualified", { exact: true }).first().waitFor();
	await page.setViewportSize({ width: 360, height: 740 });
	await link("Contacts").click();
	await page.getByText("Ada", { exact: true }).first().click();
	await page.getByRole("heading", { name: "Ada" }).waitFor();
	await button("Reassign").click();
	await form.getByLabel("New owner", { exact: true }).selectOption(rep);
	await form.getByLabel("Move eligible open tasks to the new owner").check();
	await submit("Reassign");
	await page.waitForURL(`${base}/contacts`);
	assert.ok(
		(await peer("contacts")).data.items.some(
			(c: { first_name: string }) => c.first_name === "Ada",
		),
	);

	assert.ok(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
});
