import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { chromium } from "@playwright/test";
import { connect, withTenantTransaction } from "@saleslib/db/gateway";
import { TOTP } from "otpauth";

test("Google workspace enrollment and returning owner keep MFA and tenant isolation", {
	timeout: 50000,
}, async (t) => {
	const db = connect(process.env.MIGRATOR_URL);
	t.after(() => db.end());
	await db.query(readFileSync("packages/db/seeds/pilot.sql", "utf8"));
	const port = process.env.PG_MAJOR === "16" ? "44590" : "44591";
	const base = `http://127.0.0.1:${port}`;
	const email = `${randomUUID()}@gmail.com`,
		password = randomBytes(20).toString("hex");
	const child = spawn(
		process.execPath,
		["--import", "./tests/authz/google-provider.ts", "apps/api/src/server.ts"],
		{
			stdio: ["ignore", "pipe", "inherit"],
			env: {
				...process.env,
				TEST_GOOGLE_EMAIL: email,
				GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com",
				GOOGLE_CLIENT_SECRET: randomUUID(),
				SESSION_KEY: randomBytes(32).toString("hex"),
				ENCRYPTION_KEY: randomBytes(32).toString("hex"),
				ALLOWED_ORIGINS: base,
				PORT: port,
			},
		},
	);
	t.after(() => {
		child.kill();
	});
	await once(createInterface({ input: child.stdout }), "line", {
		signal: AbortSignal.timeout(10000),
	});

	const browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
	});
	t.after(() => browser.close());
	const page = await browser.newPage({ viewport: { width: 375, height: 780 } });
	page.setDefaultTimeout(6500);
	const auth = async (bad = false) => {
		await page.goto(`${base}/sign-in`);
		const start = await page.request.get(`${base}/api/v1/google/start`, {
			maxRedirects: 0,
		});
		const params = new URL(start.headers().location).searchParams;
		assert.equal(params.get("code_challenge_method"), "S256");
		await page.goto(
			`${base}/api/v1/google/callback?state=${bad ? "invalid" : params.get("state")}&code=${params.get("nonce")}`,
		);
	};
	await page.goto(`${base}/admin`);
	await page.getByText("Administrator sign in").waitFor();
	assert.equal(await page.locator("main > div").count(), 1);
	assert.equal(await page.getByText("Continue with Google").count(), 0);
	await auth(true);
	await page.getByText(/Google sign-in was cancelled/).waitFor();
	const forged = await page.request.post(`${base}/api/v1/sessions`, {
		headers: { Origin: base, "X-CSRF": "1" },
		data: { email, google: "login" },
	});
	assert.equal(forged.status(), 401);
	await auth();
	await page.getByLabel("Full name").waitFor();
	assert.equal(await page.getByLabel("Work email").inputValue(), email);
	const next = page.getByRole("button", { name: "Continue", exact: true });
	await next.click();
	await page.getByLabel("Workspace name").fill("Test sales team");
	await page.getByLabel("Company size").selectOption("11–100");
	await page.getByLabel("Job title").fill("Founder");
	await next.click();
	await page
		.getByLabel("Primary CRM goal")
		.selectOption("Track sales opportunities");
	await page.getByLabel("Saleslib password").fill(password);
	await page.getByRole("button", { name: "Create workspace" }).click();
	await page.getByText("Set up your authenticator").waitFor();

	const {
		rows: [owner],
	} = await db.query(
		"SELECT default_tenant_id AS id,google_subject FROM crm.users WHERE email=$1",
		[email],
	);
	assert.ok(owner.google_subject);
	await withTenantTransaction(db, owner.id, async (c) => {
		const {
			rows: [record],
		} = await c.query("SELECT name,onboarding FROM crm.tenants");
		assert.equal(record.name, "Test sales team");
		assert.equal(record.onboarding.size, "11–100");
		assert.equal(record.onboarding.role, "Founder");
	});
	await page.getByText("Enter a setup key instead").click();
	const otp = new TOTP({ secret: await page.locator("code").innerText() });
	await page.getByLabel("Verification code").fill(otp.generate());
	await page.getByText("Verify code").click();
	await page.getByText("Save your recovery codes").waitFor();
	const codes = await page.locator("li").allTextContents();
	await page.getByText("I’ve saved my codes").click();
	const complete = async (code: string) => {
		await page.getByLabel("Verification code").fill(code);
		const responsePromise = page.waitForResponse(
			(r) => r.url() === `${base}/api/v1/sessions` && r.status() === 201,
		);
		await page.getByText("Verify code").click();
		const response = await responsePromise;
		assert.equal((await response.json()).tenant_id, owner.id);
	};
	await complete(codes[0]);
	await page.context().clearCookies();
	await auth();
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByText("Two-step verification").waitFor();
	await complete(codes[1]);
	// Model a pre-existing password account. Email equality must not auto-link it.
	await db.query("UPDATE crm.users SET google_subject=NULL WHERE email=$1", [
		email,
	]);
	await page.context().clearCookies();
	await auth();
	await page.getByLabel("Saleslib password").fill(password);
	await page.getByRole("button", { name: "Connect and sign in" }).click();
	await page.getByText("Two-step verification").waitFor();
	const subject = async () =>
		(
			await db.query("SELECT google_subject FROM crm.users WHERE email=$1", [
				email,
			])
		).rows[0].google_subject;
	assert.equal(await subject(), null);
	await complete(codes[2]);
	assert.equal(await subject(), owner.google_subject);
});
