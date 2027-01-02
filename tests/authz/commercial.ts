import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "@playwright/test";
import { changeUsage } from "@saleslib/core/authz";
import {
	bind,
	type Provider,
	processCheckout,
	receive,
} from "@saleslib/core/billing";
import { tick } from "@saleslib/core/daily";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";
import { TOTP } from "otpauth";
import { Webhook } from "standardwebhooks";
import { claim, finish } from "../../packages/core/daily/queue.ts";
import { onboard, profile } from "./onboarding.ts";

test("Owner signup, verification and sign in", {
	timeout: 70000,
}, async (t) => {
	const owner = connect(process.env.MIGRATOR_URL),
		api = connect(process.env.API_URL),
		worker = connect(process.env.WORKER_URL);
	t.after(async () => {
		await Promise.all([owner.end(), api.end(), worker.end()]);
	});
	await owner.query(readFileSync("packages/db/seeds/pilot.sql", "utf8"));
	const email = `${randomUUID()}@example.org`,
		password = randomBytes(30).toString("hex");

	process.env.ENCRYPTION_KEY = randomBytes(32).toString("hex");
	process.env.SESSION_KEY = randomBytes(32).toString("hex");
	delete process.env.SIGNUP_EMAILS;
	delete process.env.TRIAL_DAYS;
	process.env.STRIPE_SECRET_KEY = `sk_test_${randomBytes(20).toString("hex")}`;
	process.env.STRIPE_WEBHOOK_SECRET = randomBytes(24).toString("hex");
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
	process.env.ALLOWED_ORIGINS = base;
	const page = await (await browser.newContext()).newPage();
	page.setDefaultTimeout(4500);
	await page.goto(`${base}/sign-in`);
	await page.getByText("Create workspace").click();
	await onboard(page, email);
	let link = "";
	for (let i = 0; i < 100 && !link; i++)
		if (
			!(await tick(worker, api, async (to, _, __, url) => {
				if (to === email && url) link = url;
			}))
		)
			break;
	assert.ok(link);
	const checkLink = () =>
		page.request.post(`${base}/api/v1/signup/verify`, {
			headers: { Origin: base, "X-CSRF": "1" },
			data: { token: new URL(link).hash.slice(1) },
		});
	const expiry = (offset: string) =>
		owner.query(
			"UPDATE crm.auth_tokens a SET expires_at=now()+$2::interval FROM crm.users u WHERE a.user_id=u.id AND u.email=$1",
			[email, offset],
		);
	await expiry("-1 second");
	assert.equal((await checkLink()).status(), 400);
	await expiry("30 minutes");
	assert.equal((await checkLink()).status(), 200);
	await page.goto(link);
	await profile(page, email);
	assert.equal(
		await page
			.locator("input[type=password]")
			.evaluate((field: HTMLInputElement) => field.validity.valueMissing),
		true,
	);
	await page.locator("input[type=password]").fill(password);
	await page.getByText("Activate workspace").click();
	await page.waitForURL(`${base}/sign-in`);
	assert.equal((await checkLink()).status(), 400);
	await page.getByLabel("Work email").fill(email);
	await page.locator("input[type=password]").fill(password);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByText("Enter a setup key instead").click();
	const secret = await page.locator("code").innerText();
	const otp = new TOTP({ secret });
	const totp = otp.generate();
	await page.getByLabel("Verification code").fill(totp);
	await page.getByText("Verify code").click();
	await page.getByText("Save your recovery codes").waitFor();
	const codes = await page.locator("li").allTextContents();
	assert.equal(codes.length, 10);
	await page.getByText("I’ve saved my codes").click();
	await page.getByLabel("Verification code").fill(codes[0]);
	await page.getByText("Verify code").click();
	await page.getByRole("button", { name: "Sign out" }).waitFor();

	await page.getByRole("link", { name: "Billing" }).click();
	await page.getByText("Active contacts").waitFor();
	await page.getByText("Trialing").waitFor();
	const headers = {
		Origin: base,
		"X-CSRF": "1",
		"Idempotency-Key": randomUUID(),
	};
	const replay = await page.request.post(`${base}/api/v1/activate`, {
		headers,
		data: {
			password,
			token: new URL(link).hash.slice(1),
			timezone: "UTC",
			locale: "en",
			currency: "USD",
		},
	});
	assert.equal(replay.status(), 400);
	const price = { monthly: 1200, discount: 15, password, revision: 0 };
	const postPrice = () =>
		page.request.post(`${base}/api/v1/billing/pricing`, {
			headers,
			data: price,
		});
	assert.equal((await postPrice()).status(), 403);
	await page.goto(`${base}/admin`);
	await page.getByText("Access restricted").waitFor();
	assert.equal(
		(await page.request.get(`${base}/api/v1/platform/members`)).status(),
		403,
	);
	await owner.query(
		"INSERT INTO crm.operators(user_id) SELECT id FROM crm.users WHERE email=$1",
		[email],
	);
	await page.goto(`${base}/billing`);
	await page.getByText("Active contacts").waitFor();
	assert.equal(await page.getByText("Platform pricing").count(), 0);
	await page.getByRole("link", { name: "Admin", exact: true }).click();
	await page.getByText("Worker queue").waitFor();
	for (const theme of ["Dark", "Light"]) {
		await page.getByRole("button", { name: theme, exact: true }).click();
		const result = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa", "wcag21aa"])
			.analyze();
		assert.deepEqual(
			result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
			[],
		);
	}
	await page.setViewportSize({ width: 390, height: 844 });
	assert.ok(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
	await page.setViewportSize({ width: 1250, height: 900 });
	await page.getByRole("link", { name: "Roles", exact: true }).click();
	await page.getByText("Workspace permissions").waitFor();
	const manager = page.getByRole("row").filter({ hasText: "Manager" });
	await manager.waitFor();
	assert.deepEqual(await manager.locator("td").allTextContents(), [
		"team",
		"team",
		"team",
		"No",
		"No",
		"No",
	]);
	await page.getByRole("link", { name: "Grant access" }).click();
	await page
		.getByLabel("Participant email")
		.fill(`${randomUUID()}@example.org`);
	await page.getByLabel("Operator password").fill(password);
	await page.getByText("Approve pilot access").click();
	await page.getByText("Pilot access approved.").waitFor();
	await page.getByRole("link", { name: "Pricing" }).click();
	await page.getByLabel("Monthly price (USD)").fill("12");
	await page.getByLabel("Annual discount (%)").fill("15");
	await page.getByLabel("Confirm password").fill(password);
	await page.getByText("Publish pricing").click();
	await page.getByText("Prices published for new purchases.").waitFor();
	assert.equal((await postPrice()).status(), 409);
	const annual = await owner.query(
		"SELECT price_minor FROM crm.plans WHERE revision=1 AND billing_interval='year'",
	);
	assert.equal(Number(annual.rows[0].price_minor), 12240);
	const tenant = (
		await owner.query(
			"SELECT default_tenant_id FROM crm.users WHERE email=$1",
			[email],
		)
	).rows[0].default_tenant_id;
	const staff = randomUUID();
	await tx(owner, tenant, async (c) => {
		assert.equal(
			(
				await c.query(
					"SELECT trial_ends_at BETWEEN now()+interval '6 days 23 hours' AND now()+interval '7 days' AS valid FROM crm.subscriptions",
				)
			).rows[0].valid,
			true,
		);
	});
	await tx(owner, tenant, async (c) => {
		await c.query(
			"INSERT INTO crm.users(id,email,password_hash,default_tenant_id,status,email_verified_at) VALUES($1,$2,'test',$3,'active',now())",
			[staff, `${staff}@example.org`, tenant],
		);
		await c.query(
			"INSERT INTO crm.memberships(tenant_id,id,user_id,role,status) VALUES($1,$2,$2,'rep','active')",
			[tenant, staff],
		);
		await c.query(
			"INSERT INTO crm.sessions(user_id,tenant_id,active_membership_id,token_hash,expires_at) VALUES($1,$2,$1,$3,now()+interval '1 hour')",
			[staff, tenant, randomBytes(32)],
		);
	});
	await page.getByRole("link", { name: "Members" }).click();
	await page.getByLabel("Search this page").fill(staff);
	await page.getByRole("button", { name: "Edit role" }).click();
	await page.getByLabel("New role").selectOption("manager");
	await page.getByLabel("Operator password").fill(password);
	await page.getByRole("button", { name: "Save role" }).click();
	await page.getByText(/Role updated/).waitFor();
	await tx(owner, tenant, async (c) => {
		assert.equal(
			(await c.query("SELECT role FROM crm.memberships WHERE id=$1", [staff]))
				.rows[0].role,
			"manager",
		);
		assert.equal(
			(
				await c.query(
					"SELECT FROM crm.sessions WHERE user_id=$1 AND revoked_at IS NULL",
					[staff],
				)
			).rowCount,
			0,
		);
		assert.equal(
			(
				await c.query(
					"SELECT FROM crm.audit_events WHERE action='member.role_changed' AND entity_id=$1",
					[staff],
				)
			).rowCount,
			1,
		);
	});
	await tx(api, tenant, async (c) => {
		const actor = (
			await c.query(
				"SELECT active_membership_id id, token_hash FROM crm.sessions WHERE tenant_id=$1 AND revoked_at IS NULL AND mfa_verified_at IS NOT NULL",
				[tenant],
			)
		).rows[0];
		for (const [target, version, role] of [
			[actor.id, 1, "rep"],
			[staff, 1, "admin"],
			[staff, 2, "owner"],
			[randomUUID(), 1, "admin"],
		]) {
			const result = await c.query(
				"SELECT crm.change_member_role($1,$2,$3,$4,$5) ok",
				[actor.token_hash, target, version, role, randomUUID()],
			);
			assert.equal(result.rows[0].ok, false);
		}
	});
	await page.getByRole("link", { name: "Audit log" }).click();
	await page.getByText("member.role_changed").waitFor();
	await page.goto(`${base}/billing`);
	await tx(owner, tenant, async (c) => {
		await c.query(
			"UPDATE crm.subscriptions SET trial_ends_at=now()-interval '1 second'",
		);
		await c.query(
			"UPDATE crm.outbox_events SET available_at=now() WHERE type='billing.trial'",
		);
	});
	for (let i = 0; i < 100; i++) if (!(await tick(worker, api))) break;
	await page.reload();
	await page.getByText(/Workspace is read-only/).waitFor();
	await page.getByText("Expired", { exact: false }).waitFor();
	const blocked = await page.request.post(`${base}/api/v1/contacts`, {
		headers,
		data: { first_name: "Denied" },
	});
	assert.equal(blocked.status(), 403);
	const checkout = () =>
		page.request.post(`${base}/api/v1/billing/checkout`, {
			headers,
			data: { code: "pilot_month_1" },
		});
	const first = await checkout();
	assert.equal(first.status(), 200);
	const { id } = await first.json();
	assert.equal((await (await checkout()).json()).id, id);
	const job = await claim(worker);
	assert.ok(job && job.type === "billing.checkout");
	let calls = 0;
	const fake = {
		checkout: {
			sessions: {
				create: async (_: unknown, opts: { idempotencyKey: string }) => {
					assert.equal(opts.idempotencyKey, id);
					if (!calls++) throw Error("Network timeout after provider success");
					return {
						status: "open",
						id: `cs_${id}`,
						client_reference_id: id,
						url: "https://checkout.stripe.com/test",
					};
				},
			},
		},
	} as unknown as Parameters<typeof processCheckout>[3];
	await assert.rejects(processCheckout(api, job, id, fake));
	await processCheckout(api, job, id, fake);
	await finish(worker, job, "done");
	await page.goto(`${base}/billing`);
	await page.getByText("Payment processing").waitFor();
	await page.getByText(/Workspace is read-only/).waitFor();
	await tx(owner, tenant, (c) =>
		c.query(
			"UPDATE crm.outbox_events SET status='resolved' WHERE type='billing.checkout' AND status='pending'",
		),
	);
	const stamp = Math.floor(Date.now() / 1000);
	const event = JSON.stringify({
		id: randomUUID(),
		created: stamp,
		type: "customer.subscription.updated",
		livemode: false,
		data: { object: { object: "subscription", id: `sub_${id}` } },
	});
	const post = async (time: number) => {
		const signature = createHmac(
			"sha256",
			process.env.STRIPE_WEBHOOK_SECRET as string,
		)
			.update(`${time}.${event}`)
			.digest("hex");
		return page.request.post(`${base}/public/v1/webhooks/stripe`, {
			headers: { "stripe-signature": `t=${time},v1=${signature}` },
			data: event,
		});
	};
	assert.equal((await post(stamp - 500)).status(), 400);
	assert.equal((await post(stamp)).status(), 204);
	assert.equal((await post(stamp)).status(), 204);
});

test("Signed billing events, retries, ordering, plan changes and missed delivery", async (t) => {
	const owner = connect(process.env.MIGRATOR_URL),
		api = connect(process.env.API_URL),
		worker = connect(process.env.WORKER_URL);
	t.after(async () => {
		await Promise.all([owner.end(), api.end(), worker.end()]);
	});
	const tenant = randomUUID(),
		id = randomUUID(),
		reference = randomUUID(),
		plan = `paid-${id}`;
	await owner.query(
		"INSERT INTO crm.plans(code,name,currency,billing_interval,price_minor,is_active) VALUES($1,'Test','USD','month',1200,true)",
		[plan],
	);
	await owner.query(
		"INSERT INTO crm.plan_entitlements(plan_id,key,int_value) SELECT id,'contacts_max',50000 FROM crm.plans WHERE code=$1",
		[plan],
	);
	await tx(owner, tenant, async (c) => {
		await c.query(
			"INSERT INTO crm.tenants(id,name,slug,status,region) VALUES($1,'Billing',$1::uuid::text,'active','eu')",
			[tenant],
		);
		await c.query(
			"INSERT INTO crm.users(id,email,password_hash,status,default_tenant_id) VALUES($1,$2,'disabled','locked',$1)",
			[tenant, `${tenant}@example.org`],
		);
		await c.query(
			"INSERT INTO crm.memberships(tenant_id,id,user_id,role,status) VALUES($1,$1,$1,'owner','active')",
			[tenant],
		);
		await c.query(
			"INSERT INTO crm.subscriptions(tenant_id,id,plan_id,status) SELECT $1,$2,id,'trialing' FROM crm.plans WHERE code='pilot'",
			[tenant, id],
		);
	});
	await tx(api, tenant, (c) => bind(c, tenant, id, "test", reference));
	const hook = new Webhook(`whsec_${randomBytes(32).toString("base64")}`);
	let snapshot: Awaited<ReturnType<Provider["fetchSubscription"]>> = {
		reference,
		plan,
		status: "active",
		start: new Date("2026-01-01Z"),
		end: new Date("2026-02-01Z"),
		asOf: new Date("2026-01-02Z"),
	};
	let timeout = false;
	let kind = "subscription.updated";
	const provider: Provider = {
		name: "test",
		verify(raw, h) {
			const data = hook.verify(raw, Object.fromEntries(h)) as {
				id: string;
				reference: string;
				at: string;
			};
			return { ...data, type: kind, at: new Date(data.at) };
		},
		async fetchSubscription() {
			if (timeout) throw Error("timeout");
			return snapshot;
		},
	};
	async function deliver(key: string, at: string) {
		const now = new Date(),
			raw = JSON.stringify({ id: key, reference, at });
		return receive(
			api,
			provider,
			raw,
			new Headers({
				"webhook-id": key,
				"webhook-signature": hook.sign(key, now, raw),
				"webhook-timestamp": String(Math.floor(now.getTime() / 1000)),
			}),
		);
	}
	const drain = async () => {
		for (let i = 0; i < 50; i++)
			if (!(await tick(worker, api, undefined, provider))) break;
	};
	const read = async () =>
		tx(
			api,
			tenant,
			async (c) =>
				(
					await c.query(
						"SELECT t.status,s.version,s.current_period_start,e.int_value FROM crm.subscriptions s JOIN crm.tenants t USING(tenant_id) JOIN crm.plan_entitlements e ON e.plan_id=s.plan_id WHERE e.key='contacts_max'",
					)
				).rows[0],
		);
	assert.equal(await receive(api, provider, "{}", new Headers()), 400);
	await drain();
	assert.equal(Number((await read()).int_value), 50000);
	const key = randomUUID();
	snapshot = { ...snapshot, status: "past_due", asOf: new Date("2026-01-06Z") };
	timeout = true;
	assert.equal(await deliver(key, "2026-01-05Z"), 204);
	await drain();
	assert.equal((await read()).status, "active");
	timeout = false;
	await tx(owner, tenant, (c) =>
		c.query(
			"UPDATE crm.outbox_events SET available_at=now() WHERE status='failed'",
		),
	);
	await drain();
	assert.equal((await read()).status, "past_due");
	const version = (await read()).version;
	assert.equal(await deliver(key, "2026-01-05Z"), 204);
	await deliver(randomUUID(), "2026-01-03Z");
	await drain();
	assert.equal((await read()).version, version);
	snapshot = {
		...snapshot,
		status: "active",
		start: snapshot.end,
		end: new Date("2026-03-01Z"),
		asOf: new Date("2026-02-02Z"),
	};
	await tx(owner, tenant, (c) =>
		c.query(
			"UPDATE crm.outbox_events SET available_at=now() WHERE type='billing.reconcile' AND status='pending'",
		),
	);
	await drain();
	const recovered = await read();
	assert.equal(recovered.status, "active");
	assert.deepEqual(recovered.current_period_start, snapshot.start);
	await tx(owner, tenant, (c) =>
		c.query(
			"INSERT INTO crm.usage_counters(tenant_id,metric_key,period_start,value) VALUES($1,'contacts','epoch',25000)",
			[tenant],
		),
	);
	await tx(api, tenant, (c) => changeUsage(c, tenant, "contacts", 1));
	for (kind of ["charge.refunded", "charge.dispute.created"]) {
		snapshot.asOf = new Date("2026-02-05Z");
		assert.equal(
			await deliver(
				randomUUID(),
				kind === "charge.refunded" ? "2026-02-03Z" : "2026-02-04Z",
			),
			204,
		);
		await drain();
		assert.equal((await read()).status, "active");
	}
	kind = "subscription.updated";
	snapshot = {
		...snapshot,
		asOf: new Date("2026-02-08Z"),
		plan: "unknown",
		status: "past_due",
	};
	const failedKey = randomUUID();
	await deliver(failedKey, "2026-02-07Z");
	await drain();
	assert.equal((await read()).status, "active");
	snapshot.plan = plan;
	await tx(owner, tenant, (c) =>
		c.query(
			"UPDATE crm.outbox_events SET available_at=now() WHERE status='failed'",
		),
	);
	await drain();
	assert.equal((await read()).status, "past_due");
	assert.equal(
		(
			await api.query(
				"SELECT status FROM crm.billing_events WHERE provider='test' AND provider_event_id=$1",
				[failedKey],
			)
		).rows[0].status,
		"processed",
	);
});
