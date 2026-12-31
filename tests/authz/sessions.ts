import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { hash } from "@node-rs/argon2";
import { chromium } from "@playwright/test";
import { contactPage } from "@saleslib/contracts/v1/contacts";
import { auditPage, failure, session } from "@saleslib/contracts/v1/identity";
import {
	listRecords,
	requireTaskDestination,
	taskMoveOffer,
} from "@saleslib/core/crm";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";
import { build } from "vite";
import { checkPublicSite } from "./public-site.ts";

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
	const team = randomUUID();
	const invite = (email: string) =>
		tx(owner, a, (c) =>
			c.query(
				"insert into crm.invitations(tenant_id,team_id,email,role,token_hash) values($1,$2,$3,'rep',$4) returning expires_at-created_at=interval '14 days' as valid",
				[a, team, email, randomBytes(32)],
			),
		);
	await tx(owner, a, async (c) => {
		await c.query(
			"insert into crm.teams(tenant_id,id,name) values($1,$2,'East')",
			[a, team],
		);
		await c.query(
			"insert into crm.team_members(tenant_id,team_id,membership_id) values($1,$2,$3)",
			[a, team, member],
		);
	});
	assert.equal((await invite("new@example.org")).rows[0].valid, true);
	await assert.rejects(invite("NEW@example.org"), { code: "23505" });
	await assert.rejects(
		tx(owner, a, (c) =>
			c.query("insert into crm.teams(tenant_id,name) values($1,'east')", [a]),
		),
		{ code: "23505" },
	);
	for (const table of ["teams", "team_members", "invitations"]) {
		assert.equal(
			(await tx(owner, b, (c) => c.query(`select * from crm.${table}`)))
				.rowCount,
			0,
		);
		await assert.rejects(
			tx(api, a, (c) => c.query(`select * from crm.${table}`)),
			{ code: "42501" },
		);
	}
	await assert.rejects(
		tx(owner, b, (c) =>
			c.query(
				"insert into crm.team_members(tenant_id,team_id,membership_id) select tenant_id,$1,id from crm.memberships",
				[team],
			),
		),
		{ code: "23503" },
	);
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
	await checkPublicSite(browser, base);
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
	assert.equal((await call("contacts")).status, 401);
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
	await tx(owner, b, (c) =>
		c.query(
			"insert into crm.contacts(id,tenant_id,owner_id,first_name,lifecycle_status) select '00000000-0000-4000-8000-000000000001',tenant_id,id,'Hidden','new' from crm.memberships",
		),
	);
	for (let i = 0; i < 10; i++)
		await tx(owner, a, (c) =>
			c.query(
				"insert into crm.contacts(tenant_id,owner_id,first_name,lifecycle_status) select $1,$2,'Contact '||n,'new' from generate_series($3::int,$4::int) n",
				[a, member, i * 5000 + 1, i * 5000 + 5000],
			),
		);
	await tx(owner, a, (c) =>
		c.query(
			"insert into crm.contacts(id,tenant_id,owner_id,first_name,lifecycle_status) select '00000000-0000-4000-8000-000000000002',tenant_id,id,'Private','new' from crm.memberships where user_id=$1",
			[replacement],
		),
	);
	const first = contactPage.parse((await call("contacts")).data);
	assert.equal(first.items.length, 50);
	assert.equal(first.items[0].first_name, "Private");
	assert.ok(first.next_cursor);
	const nextPage = contactPage.parse(
		(await call(`contacts?cursor=${first.next_cursor}&limit=200`)).data,
	);
	assert.equal(nextPage.items.length, 200);
	assert.ok(nextPage.items.every((r) => r.id > first.items[49].id));
	for (const params of [
		"lifecycle_status=other",
		"lifecycle_status=new&lifecycle_status=lost",
		"limit=201",
		"cursor=bad",
		"limit=0",
		"limit=1&limit=2",
		`tenant_id=${b}`,
	])
		assert.equal((await call(`contacts?${params}`)).status, 400);
	const owned = randomUUID(),
		privateId = randomUUID(),
		deleted = randomUUID(),
		foreign = randomUUID();
	for (const tenant of [a, b]) {
		await tx(owner, tenant, async (c) => {
			const pipe = randomUUID(),
				stage = randomUUID();
			await c.query(
				"insert into crm.pipelines(tenant_id,id,name,is_default) values($1,$2,'Sales',true)",
				[tenant, pipe],
			);
			await c.query(
				"insert into crm.pipeline_stages(tenant_id,id,pipeline_id,name,position,kind,probability) values($1,$2,$3,'Open',1,'open',10)",
				[tenant, stage, pipe],
			);
			for (const id of tenant === a ? [owned, privateId, deleted] : [foreign]) {
				const {
					rows: [person],
				} = await c.query("select id from crm.memberships where user_id=$1", [
					id === privateId ? replacement : user,
				]);
				const args = [
					tenant,
					id,
					person.id,
					id === deleted ? new Date() : null,
				];
				await c.query(
					"insert into crm.accounts(tenant_id,id,owner_id,deleted_at,name) values($1,$2,$3,$4,'Company')",
					args,
				);
				await c.query(
					"insert into crm.deals(tenant_id,id,owner_id,deleted_at,title,pipeline_id,stage_id,stage_changed_at,amount_minor,currency,expected_close_date) values($1,$2,$3,$4,'Sale',$5,$6,now(),9007199254740993,'NGN','2028-04-03')",
					[...args, pipe, stage],
				);
				await c.query(
					"insert into crm.tasks(tenant_id,id,assignee_id,deleted_at,title,status,priority,source,assigned_at,account_id) values($1,$2,$3,$4,'Check','open','normal','user',now(),$2)",
					args,
				);
				await c.query(
					"insert into crm.activities(tenant_id,id,account_id,deal_id,deleted_at,type,direction,status,completed_at,source) values($1,$2,$2,$3,$4,'note','none','completed',now(),'user')",
					[tenant, id, id === privateId ? owned : id, args[3]],
				);
			}
		});
	}
	const collections = ["accounts", "deals", "activities", "tasks"] as const;
	async function checkScope(scope: "all" | "own" | "none") {
		for (const name of collections) {
			const res = await call(name);
			assert.equal(res.status, 200);
			assert.equal(res.tenant, a);
			assert.match(res.cache ?? "", /no-store/);
			const ids =
				scope === "all" ? [owned, privateId] : scope === "own" ? [owned] : [];
			assert.deepEqual(
				res.data.items.map((row: { id: string }) => row.id),
				ids.sort(),
			);
			for (const id of [privateId, owned, deleted, foreign]) {
				const detail = await call(`${name}/${id}`);
				if (ids.includes(id)) {
					assert.equal(detail.status, 200);
					assert.equal(detail.data.id, id);
					if (name === "deals") {
						assert.equal(detail.data.expected_close_date, "2028-04-03");
						assert.deepEqual(detail.data.amount, {
							amount_minor: "9007199254740993",
							currency: "NGN",
						});
					}
				} else {
					assert.equal(detail.status, 404);
					assert.equal(detail.data.error.code, "not_found");
				}
			}
		}
	}
	await checkScope("all");
	for (const name of collections) {
		const { items, next_cursor } = (await call(`${name}?limit=1`)).data;
		assert.equal(items.length, 1);
		assert.equal(next_cursor, items[0].id);
		const second = (await call(`${name}?cursor=${next_cursor}`)).data;
		assert.equal(second.next_cursor, null);
		assert.equal(second.items.length, 1);
		assert.notEqual(items[0].id, second.items[0].id);
	}
	for (const name of [...collections, "contacts"]) {
		for (const path of [name, `${name}/${owned}`])
			assert.equal((await call(`${path}?tenant_id=${b}`)).status, 400);
		assert.equal((await call(`${name}/invalid`)).status, 400);
	}
	assert.equal(
		(await call("contacts/00000000-0000-4000-8000-000000000001")).status,
		404,
	);
	assert.deepEqual(
		(await call(`contacts/${first.items[0].id}`)).data,
		first.items[0],
	);
	for (const collection of [
		"contacts",
		"accounts",
		"deals",
		"activities",
		"tasks",
	] as const)
		for (const size of [1, 200]) {
			let count = 0;
			await tx(api, a, (c) =>
				listRecords(
					{
						query: (sql, args) => {
							count++;
							return c.query(sql, args);
						},
					},
					session.parse(ok.data),
					undefined,
					size,
					collection,
				),
			);
			assert.equal(count, 2);
		}
	await tx(owner, a, (c) =>
		c.query("update crm.memberships set role='manager' where id=$1", [member]),
	);
	assert.equal(
		contactPage.parse((await call("contacts")).data).items.length,
		50,
	);
	assert.ok(
		contactPage
			.parse((await call("contacts")).data)
			.items.every((r) => r.first_name?.startsWith("Contact ")),
	);
	await checkScope("own");
	assert.equal((await call(`contacts/${first.items[0].id}`)).status, 404);
	await tx(owner, a, (c) =>
		c.query("update crm.memberships set role='read_only' where id=$1", [
			member,
		]),
	);
	await checkScope("own");
	await change("delete from crm.team_members");
	await checkScope("none");
	await tx(owner, a, (c) =>
		c.query("update crm.tasks set created_by=$1 where id=$2", [
			member,
			privateId,
		]),
	);
	assert.equal((await call(`tasks/${privateId}`)).status, 200);
	assert.deepEqual(
		(await call("tasks")).data.items.map((r: { id: string }) => r.id),
		[privateId],
	);
	await change("update crm.tasks set created_by=null");
	assert.equal(
		contactPage.parse((await call("contacts")).data).items.length,
		0,
	);
	await tx(owner, a, (c) =>
		c.query("update crm.memberships set role='rep' where id=$1", [member]),
	);
	assert.equal((await call("audit-events")).status, 403);
	assert.equal((await call(me)).data.role, "rep");
	assert.ok(
		contactPage
			.parse((await call("contacts")).data)
			.items.every((row) => row.first_name?.startsWith("Contact ")),
	);
	await checkScope("own");
	await tx(api, a, (c) =>
		requireTaskDestination(c, a, member, { account_id: owned, deal_id: owned }),
	);
	for (const id of [privateId, deleted, foreign])
		await assert.rejects(
			tx(api, a, (c) =>
				requireTaskDestination(c, a, member, {
					account_id: owned,
					deal_id: id,
				}),
			),
			/Assignment denied/,
		);
	const {
		rows: [newOwner],
	} = await tx(owner, a, (c) =>
		c.query("select id from crm.memberships where user_id=$1", [replacement]),
	);
	const offer = () =>
		tx(api, a, (c) =>
			taskMoveOffer(c, a, newOwner.id, "account", owned, newOwner.id),
		);
	assert.equal(await offer(), null);
	await tx(owner, a, (c) =>
		c.query("update crm.accounts set owner_id=$1 where id=$2", [
			newOwner.id,
			owned,
		]),
	);
	assert.deepEqual(await offer(), { assignee_id: newOwner.id, open_tasks: 1 });
	assert.equal((await call(`tasks/${owned}`)).data.assignee_id, member);
	await tx(owner, a, (c) =>
		c.query(
			"update crm.tasks set status='done',completed_at=now(),completed_by=$1 where id=$2",
			[member, owned],
		),
	);
	assert.equal(await offer(), null);
	await change("update crm.tenants set status='suspended'");
	for (const name of [...collections, "contacts"])
		for (const path of [name, `${name}/${owned}`])
			assert.equal((await call(path)).status, 401);
	assert.equal((await call(me)).status, 401);
	assert.equal((await call("contacts")).status, 401);
	await change("update crm.tenants set status='active'");
	await change(
		"update crm.memberships set status='suspended' where role='rep'",
	);
	assert.equal((await call(me)).status, 401);
	assert.equal((await call("contacts")).status, 401);
	await change("update crm.memberships set status='active'");
	assert.equal((await call(me)).status, 401);
	assert.equal((await call("contacts")).status, 401);
	assert.equal((await call("sessions", "POST", input)).status, 201);
	const [fresh] = await page.context().cookies();
	assert.equal((await call(me, "DELETE", undefined, false)).status, 403);
	assert.equal((await call(me, "DELETE")).status, 204);
	assert.equal((await page.context().cookies()).length, 0);
	await page.context().addCookies([fresh]);
	assert.equal((await call(me)).status, 401);
	assert.equal((await call("contacts")).status, 401);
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
	const context = await browser.newContext({ colorScheme: "dark" });
	const ui = await context.newPage();
	ui.setDefaultTimeout(5000);
	ui.on("pageerror", (error) => console.error(error.message));
	const response = await ui.goto(`${base}/sign-in`);
	assert.match(
		response?.headers()["content-security-policy"] ?? "",
		/frame-ancestors 'none'/,
	);
	const button = (name: string) =>
		ui.getByRole("button", { name, exact: true });
	const accessible = async () => {
		const results = await new AxeBuilder({ page: ui })
			.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
			.analyze();
		assert.deepEqual(
			results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
			[],
		);
	};
	await button("Sign in").waitFor();
	const background = () =>
		ui.evaluate(
			() => getComputedStyle(document.documentElement).backgroundColor,
		);
	assert.equal(await background(), "rgb(10, 10, 10)");
	await accessible();
	await ui.emulateMedia({ colorScheme: "light" });
	assert.equal(await background(), "rgb(255, 255, 255)");
	await button("Dark").click();
	await ui.reload();
	await button("Light").waitFor();
	assert.equal(await background(), "rgb(10, 10, 10)");
	await button("Light").click();
	assert.deepEqual(
		await button("Sign in").evaluate((el) => {
			const css = getComputedStyle(el);
			return [css.backgroundColor, css.color];
		}),
		["rgb(18, 18, 18)", "rgb(255, 255, 255)"],
	);
	await ui.setViewportSize({ width: 360, height: 740 });
	assert.ok(
		await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
	);
	await button("Sign in").click();
	await ui.getByText("Enter a valid work email.").waitFor();
	await accessible();
	await ui.getByLabel("Work email").fill(email);
	await ui.locator("input[type=password]").fill(password);
	await button("Sign in").click();
	await ui.getByRole("timer").waitFor();
	const deadline = () =>
		ui.evaluate(() => sessionStorage.getItem("saleslib.login.retryAt"));
	const until = await deadline();
	assert.ok(until);
	await ui.reload();
	await ui.getByRole("timer").waitFor();
	assert.equal(await deadline(), until);
	assert.ok(await button("Sign in").isDisabled());
	await button("Use another account").click();
	await ui.getByLabel("Work email").fill("backup@example.org");
	await button("Show password").click();
	await button("Hide password").click();
	await ui.locator("input[type=password]").fill(password);
	await button("Sign in").click();
	await ui.getByText("Signed in", { exact: true }).first().waitFor();
	await accessible();
	let calls = 0;
	ui.on("request", (request) => {
		if (
			request.url().includes("/api/v1/contacts") &&
			!request.url().includes("limit=5&")
		)
			calls++;
	});
	await ui.getByRole("link", { name: "Contacts" }).click();
	const list = ui.getByRole("region", { name: "Contacts" });
	await list.getByRole("listitem").first().waitFor();
	assert.ok((await list.getByRole("listitem").count()) < 25);
	assert.equal(calls, 1);
	await accessible();
	await list.focus();
	await ui.keyboard.press("End");
	await ui.waitForFunction(
		() => document.querySelector('li[aria-posinset="50"]') !== null,
		null,
		{ timeout: 5000 },
	);
	await button("Next").click();
	await button("Previous").waitFor();
	await list.getByRole("listitem").first().waitFor();
	assert.equal(calls, 2);
	await button("Previous").click();
	const filter = ui.getByRole("combobox", { name: "Lifecycle status" });
	await filter.selectOption("qualified");
	await ui.getByText("No contacts to show.").waitFor();
	await filter.selectOption("new");
	await list.getByRole("link").first().waitFor();
	assert.equal(new URL(ui.url()).search, "?lifecycle_status=new");
	await list.focus();
	await ui.keyboard.press("End");
	await ui.waitForFunction(
		() => !!document.querySelector('li[aria-posinset="50"]'),
	);
	const link = list.locator('li[aria-posinset="50"] a');
	const href = await link.getAttribute("href");
	assert.ok(href);
	await link.click();
	const details = ui.getByRole("region", { name: "Contact details" });
	await details.getByText(/Lifecycle status/).waitFor();
	assert.equal(ui.url(), base + href);
	await accessible();
	const offset = await list.evaluate((el) => el.scrollTop);
	assert.ok(offset > 0);
	await new Promise((resolve) => setTimeout(resolve, 5100));
	const refreshed = ui.waitForResponse(
		(r) => r.url().endsWith("/api/v1/contacts?lifecycle_status=new"),
		{ timeout: 5000 },
	);
	await ui.evaluate(() => {
		window.dispatchEvent(new Event("visibilitychange"));
		window.dispatchEvent(new Event("visibilitychange"));
	});
	await refreshed;
	assert.equal(await list.evaluate((el) => el.scrollTop), offset);
	assert.equal(await filter.inputValue(), "new");
	assert.equal(ui.url(), base + href);
	await ui.reload();
	await details.getByText(/Lifecycle status/).waitFor();
	await ui.getByRole("link", { name: "Close details" }).click();
	assert.equal(new URL(ui.url()).pathname, "/contacts");
	await filter.selectOption("");
	await ui.getByRole("link", { name: "Workspace" }).click();
	const second = await context.newPage();
	await second.goto(`${base}/workspace`);
	await second
		.getByText("Audit log", { exact: true })
		.first()
		.waitFor({ timeout: 5000 });
	await button("Sign out").click();
	for (const tab of [ui, second]) {
		await tab
			.getByRole("heading", { name: "Sign in to Saleslib" })
			.waitFor({ timeout: 5000 });
		assert.equal(await tab.getByText("Audit log", { exact: true }).count(), 0);
	}
	await context.close();
});
