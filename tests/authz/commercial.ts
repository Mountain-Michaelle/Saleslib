import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { test } from "node:test";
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
import { Webhook } from "standardwebhooks";
import { claim, finish } from "../../packages/core/daily/queue.ts";

test("Owner signup, verification and sign in", {
	timeout: 30000,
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
	await owner.query("INSERT INTO crm.pilot_access(email) VALUES($1)", [email]);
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
	const page = await browser.newPage();
	page.setDefaultTimeout(4500);
	await page.goto(`${base}/sign-in`);
	await page.getByText("Create workspace").click();
	await page.getByLabel("Workspace name").fill("Commercial");
	await page.getByLabel("Work email").fill(email);
	await page.getByText("Send verification link").click();
	await page.getByText("Check your inbox").waitFor();
	let link = "";
	for (let i = 0; i < 100 && !link; i++)
		if (
			!(await tick(worker, api, async (to, _, __, url) => {
				if (to === email && url) link = url;
			}))
		)
			break;
	assert.ok(link);
	await page.goto(link);
	await page.locator("input[type=password]").fill(password);
	await page.getByText("Activate workspace").click();
	await page.waitForURL(`${base}/sign-in`);
	await page.getByLabel("Work email").fill(email);
	await page.locator("input[type=password]").fill(password);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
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
	await owner.query(
		"INSERT INTO crm.operators(user_id) SELECT id FROM crm.users WHERE email=$1",
		[email],
	);
	await page.reload();
	await page
		.getByLabel("Participant email")
		.fill(`${randomUUID()}@example.org`);
	await page.getByLabel("Operator password").fill(password);
	await page.getByText("Approve pilot access").click();
	await page.getByText("Pilot access approved.").waitFor();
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
