import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { chromium } from "@playwright/test";
import { tick } from "@saleslib/core/daily";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";
import { TOTP } from "otpauth";
import { onboard, profile } from "./onboarding.ts";

test("Authenticator enrollment, recovery and replay prevention", {
	timeout: 65000,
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
	process.env.ENCRYPTION_KEY = randomBytes(32).toString("hex");
	delete process.env.SIGNUP_EMAILS;
	delete process.env.TRIAL_DAYS;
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
	page.setDefaultTimeout(8000);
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
	await page.goto(link);
	await profile(page, email);
	await page.locator("input[type=password]").fill(password);
	await page.getByText("Activate workspace").click();
	await page.waitForURL(`${base}/sign-in`);
	await page.getByLabel("Work email").fill(email);
	await page.locator("input[type=password]").fill(password);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByText("Enter a setup key instead").click();
	const secret = await page.locator("code").innerText();
	const otp = new TOTP({ secret });
	const first = otp.generate();
	await page.getByLabel("Verification code").fill(first);
	await page.getByText("Verify code").click();
	await page.getByText("Save your recovery codes").waitFor();
	const codes = await page.locator("li").allTextContents();
	assert.equal(codes.length, 10);
	const headers = { Origin: base, "X-CSRF": "1" };
	const attempt = (code: string) =>
		page.request.post(`${base}/api/v1/sessions`, {
			headers,
			data: { email, password, code },
		});
	assert.equal(
		(await page.request.get(`${base}/api/v1/sessions/current`)).status(),
		401,
	);
	// Repeating a valid password challenge must not use any of the five failure slots.
	for (let i = 0; i < 6; i++) {
		const challenge = await page.request.post(`${base}/api/v1/sessions`, {
			headers: { Origin: base, "X-CSRF": "1" },
			data: { email, password },
		});
		assert.equal(challenge.status(), 202);
	}
	assert.equal((await attempt(first)).status(), 401);
	await page.getByText("I’ve saved my codes").click();
	await page.getByText("Two-step verification").waitFor();
	assert.equal(await page.locator("form input").count(), 1);
	assert.equal(await page.getByLabel("Verification code").isVisible(), true);
	for (let i = 0; i < 4; i++)
		assert.equal((await attempt("invalid")).status(), 401);
	const key = createHash("sha256").update(`email:${email}`).digest();
	await owner.query(
		"UPDATE crm.login_limits SET expires_at=now()+interval '4 seconds' WHERE key=$1",
		[key],
	);
	const blocked = await attempt("invalid");
	assert.equal(blocked.status(), 429);
	assert.ok(Number(blocked.headers()["retry-after"]) <= 4);
	await page.getByLabel("Verification code").fill("invalid");
	await page.getByText("Verify code").click();
	await page.getByRole("timer").waitFor();
	assert.equal(await page.getByText("Verify code").isDisabled(), true);
	await page
		.locator('button[type="submit"]:enabled')
		.waitFor({ timeout: 6500 });
	assert.equal(await page.getByRole("timer").count(), 0);
	await page.getByLabel("Verification code").fill(codes[0]);
	await page.getByText("Verify code").click();
	await page.getByRole("button", { name: "Sign out" }).waitFor();
	assert.equal((await attempt(codes[0])).status(), 401);
	const ops = `${base}/api/v1/operations`;
	assert.equal((await page.request.get(ops)).status(), 403);
	const operator = (
		await owner.query(
			"SELECT id,default_tenant_id t FROM crm.users WHERE email=$1",
			[email],
		)
	).rows[0];
	await owner.query("INSERT INTO crm.operators(user_id) VALUES($1)", [
		operator.id,
	]);
	const dead = randomUUID();
	await tx(owner, operator.t, (c) =>
		c.query(
			"INSERT INTO crm.outbox_events(tenant_id,id,type,status,attempts,max_attempts,payload,dead_at,last_error_kind) VALUES($1,$2,'rehearsal','dead',5,5,$3,now(),'retry')",
			[operator.t, dead, { secret: "never-display" }],
		),
	);
	const meta = async () => {
		const r = await page.request.get(ops);
		assert.equal(r.status(), 200);
		const list = await r.json();
		assert.deepEqual(
			list.traffic.map((s: { group: string }) => s.group),
			["read", "write", "search", "public"],
		);
		assert.ok(list.traffic[1].count > 0);
		assert.ok(Number(list.ready) >= 0);
		assert.ok(!JSON.stringify(list).includes("never-display"));
		return list.jobs.find((j: { id: string }) => j.id === dead);
	};
	const job = await meta();
	const decide = (action: string, dead_at: string) =>
		page.request.post(ops, {
			headers: { ...headers, "Idempotency-Key": randomUUID() },
			data: {
				id: dead,
				tenant_id: operator.t,
				action,
				reason: "Test repair verified",
				dead_at,
			},
		});
	assert.equal((await decide("replay", job.dead_at)).status(), 200);
	assert.equal((await decide("replay", job.dead_at)).status(), 409);
	await tx(owner, operator.t, (c) =>
		c.query(
			"UPDATE crm.outbox_events SET status='dead',dead_at=now() WHERE id=$1 AND status='pending'",
			[dead],
		),
	);
	await page.getByRole("link", { name: "Billing" }).click();
	await page.getByText("Active contacts").waitFor();
	assert.equal(await page.getByText("API performance").count(), 0);
	await page.goto(`${base}/admin`);
	await page.getByRole("heading", { name: "API performance" }).waitFor();
	await page.getByText(/rehearsal ·/).click();
	const details = page.locator("details").filter({ hasText: "rehearsal" });
	await details.getByLabel("Job action").selectOption("resolve");
	await details.getByLabel("Reason").fill("Rehearsal complete");
	await details.getByText("Record decision").click();
	await page.getByText("Job resolved.").waitFor();
	assert.equal(await meta(), undefined);
	assert.equal(
		await tx(
			owner,
			operator.t,
			async (c) =>
				(
					await c.query(
						"SELECT id FROM crm.audit_events WHERE entity_id=$1 AND action IN ('job.resolve','job.replay')",
						[dead],
					)
				).rowCount,
		),
		2,
	);
	const row = (
		await owner.query(
			"SELECT secret_encrypted FROM crm.mfa_credentials m JOIN crm.users u ON u.id=m.user_id WHERE u.email=$1 AND m.verified_at IS NOT NULL",
			[email],
		)
	).rows[0];
	assert.ok(!row.secret_encrypted.includes(secret));
	const notices: string[] = [];
	for (let i = 0; i < 100; i++)
		if (
			!(await tick(worker, api, async (to, event) => {
				if (to === email) notices.push(event);
			}))
		)
			break;
	assert.ok(notices.includes("mfa_enrolled"));
	assert.ok(notices.includes("mfa_recovery"));
	const recovery = await browser.newPage();
	recovery.setDefaultTimeout(6500);
	await recovery.goto(`${base}/sign-in`);
	await recovery.getByText("Forgot password?").click();
	await recovery.getByLabel("Work email").fill(email);
	await recovery.getByText("Send reset link").click();
	await recovery.getByText("Check your email").waitFor();
	let reset = "";
	await tick(worker, api, async (to, event, _key, url) => {
		if (to === email && event === "auth.reset" && url) reset = url;
	});
	assert.ok(reset);
	const next = randomBytes(25).toString("hex");
	await recovery.goto(reset);
	await recovery.locator("input[type=password]").fill(next);
	await recovery.getByText("Save new password").click();
	await recovery.waitForURL(`${base}/sign-in`);
	assert.equal(
		(await page.request.get(`${base}/api/v1/sessions/current`)).status(),
		401,
	);
	assert.equal(
		(
			await recovery.request.post(`${base}/api/v1/reset`, {
				headers,
				data: { token: new URL(reset).hash.slice(1), password: next },
			})
		).status(),
		400,
	);
	const challenge = await recovery.request.post(`${base}/api/v1/sessions`, {
		headers,
		data: { email, password: next },
	});
	assert.equal(challenge.status(), 202);
	assert.deepEqual(await challenge.json(), { challenge: "verify" });
	await tick(worker, api, async (to, event) => {
		if (to === email) notices.push(event);
	});
	assert.ok(notices.includes("password_reset"));
});
