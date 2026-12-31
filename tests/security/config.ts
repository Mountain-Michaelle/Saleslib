import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { readConfig } from "@saleslib/config";
import { databaseOptions } from "../../packages/db/gateway/connection.ts";

test("Neon pooled URL retains encoded credentials and verified TLS", () => {
	const config = databaseOptions(
		"postgresql://sales_api:p%40ss%23%25@ep-example-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
	);
	assert.equal(config.password, "p@ss#%");
	assert.equal(config.enableChannelBinding, true);
	assert.deepEqual(config.ssl, { host: config.host, rejectUnauthorized: true });
});
test("Supabase transaction endpoint preserves role suffix and port", () => {
	const config = databaseOptions(
		"postgres://sales_worker.project:example@aws-0.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1",
	);
	assert.equal(config.port, 6543);
	assert.equal(config.max, 1);
	assert.equal(config.user, "sales_worker.project");
	assert.ok(config.ssl);
});
test("loopback PostgreSQL supports plain TCP and TLS, invalid URLs fail without exposing secrets", () => {
	assert.equal(
		databaseOptions("postgres://api:example@[::1]/sales").ssl,
		false,
	);
	for (const value of [
		"postgres://api:example@remote/db?sslmode=disable",
		"postgres://api:example@remote/db?sslmode=no-verify",
		"postgres://api:example@remote/db?host=localhost",
		"example",
		"postgres://api@localhost/db",
	]) {
		assert.throws(() => databaseOptions(value), {
			message: /^Invalid PostgreSQL configuration\.[^:]+$/,
		});
	}
});
test("staging requires distinct keys, HTTPS origins, release and provider configuration", () => {
	const variables = { APP_ENV: "staging", PORT: "3000" };
	assert.throws(() => readConfig(variables));
	const complete = {
		...variables,
		SESSION_KEY: "a".repeat(64),
		ENCRYPTION_KEY: "b".repeat(64),
		ALLOWED_ORIGINS: "https://example.org",
		EMAIL_FROM: "app@example.org",
		EMAIL_API_KEY: "test",
		CRM_R2_ENDPOINT:
			"https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
		CRM_R2_BUCKET: "test",
		CRM_R2_ACCESS_KEY_ID: "test",
		CRM_R2_SECRET_ACCESS_KEY: "test",
		BUILD_SHA: "a".repeat(40),
	};
	assert.equal(readConfig(complete).PORT, 3000);
	assert.throws(() => readConfig({ ...complete, ALLOWED_ORIGINS: "*" }));
	assert.throws(() =>
		readConfig({ ...complete, SESSION_KEY: complete.ENCRYPTION_KEY }),
	);
});
test("Render uses its assigned port and commit, keeping development on loopback", () => {
	const values = {
		APP_ENV: "staging",
		PORT: "10000",
		RENDER_GIT_COMMIT: "c".repeat(40),
		SESSION_KEY: "a".repeat(64),
		ENCRYPTION_KEY: "b".repeat(64),
		ALLOWED_ORIGINS: "https://saleslib.onrender.com",
		CRM_R2_ENDPOINT:
			"https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
		CRM_R2_BUCKET: "saleslib-crm",
		CRM_R2_ACCESS_KEY_ID: "example",
		CRM_R2_SECRET_ACCESS_KEY: "example",
		EMAIL_FROM: "app@example.org",
		RESEND_API_KEY: "example",
	};
	assert.equal(readConfig(values).hostname, "0.0.0.0");
	assert.equal(
		readConfig({ APP_ENV: "test", PORT: "0" }).hostname,
		"127.0.0.1",
	);
	assert.throws(() => readConfig({ ...values, PORT: "0" }), /PORT invalid/);
	assert.throws(
		() => readConfig({ ...values, ENCRYPTION_KEY: "A".repeat(64) }),
		/different from SESSION_KEY/,
	);
});
test("API and worker startup report all actionable issues and redact credentials", () => {
	for (const service of ["api", "worker"]) {
		const result = spawnSync(
			process.execPath,
			[`apps/${service}/src/server.ts`],
			{
				encoding: "utf8",
				timeout: 10000,
				env: {
					APP_ENV: "staging",
					PORT: "bad",
					SESSION_KEY: "private-canary",
					API_URL:
						"postgres://user:private-canary@example.org/db?sslmode=disable",
					EMAIL_PROVIDER: "resend",
					EMAIL_FROM: "private-canary",
					DB_POOL_MAX: "0",
					CRM_R2_ENDPOINT: "private-canary",
					ALLOWED_ORIGINS: "https://private-canary/path",
				},
			},
		);
		assert.equal(result.status, 1, result.stderr);
		for (const issue of [
			"API_URL invalid",
			"WORKER_URL missing",
			"DB_POOL_MAX invalid",
			"CRM_R2_ENDPOINT invalid",
			"CRM_R2_BUCKET missing",
			"EMAIL_FROM invalid",
			"EMAIL_API_KEY missing",
		])
			assert.ok(result.stderr.includes(issue), result.stderr);
		if (service === "api")
			for (const issue of [
				"PORT invalid",
				"SESSION_KEY invalid",
				"ENCRYPTION_KEY missing",
				"BUILD_SHA missing",
				"ALLOWED_ORIGINS invalid",
			])
				assert.ok(result.stderr.includes(issue), result.stderr);
		else {
			assert.doesNotMatch(result.stderr, /PORT/);
			assert.match(result.stderr, /SESSION_KEY invalid/);
			assert.match(result.stderr, /ALLOWED_ORIGINS invalid/);
		}
		assert.doesNotMatch(
			result.stdout + result.stderr,
			/private-canary|file:\/\/|postgres:\/\//,
		);
	}
});
test("Staging email child requires delivery settings without access to object storage", () => {
	const sender = {
		APP_ENV: "staging",
		EMAIL_PROVIDER: "resend",
		EMAIL_FROM: "sender@example.org",
		RESEND_API_KEY: "test",
		SESSION_KEY: "a".repeat(64),
		ALLOWED_ORIGINS: "https://example.org",
	};
	assert.doesNotThrow(() => readConfig(sender, "email"));
	for (const key of Object.keys(sender).slice(1))
		assert.throws(
			() => readConfig({ ...sender, [key]: undefined }, "email"),
			new RegExp(key === "RESEND_API_KEY" ? "EMAIL_API_KEY" : key),
		);
	assert.throws(
		() => readConfig({ ...sender, EMAIL_RUNNER: "invalid" }, "email"),
		/EMAIL_RUNNER/,
	);
});

test("Dedicated console binds root and privileged endpoints to the configured host", async () => {
	const { Hono } = await import("hono");
	const { adminHost, hostGuard } = await import(
		"../../apps/api/src/admin-host.ts"
	);
	const host = "84f3c11db9ff.example.org";
	const publicHost = "crm.example.org";
	assert.throws(() => adminHost({ APP_ENV: "production" }), /ADMIN_HOST/);
	assert.throws(() => adminHost({ ADMIN_HOST: "*.example.org" }), /ADMIN_HOST/);
	const app = new Hono();
	app.use(
		hostGuard(
			adminHost({
				ADMIN_HOST: host,
				ALLOWED_ORIGINS: `https://${publicHost},https://${host}`,
			}),
		),
	);
	app.all("*", (c) => c.text("ok"));
	async function status(h: string, path: string, origin?: string) {
		return (
			await app.request(`https://${h}${path}`, {
				headers: {
					host: h,
					"X-Forwarded-Host": host,
					...(origin ? { Origin: origin } : {}),
				},
			})
		).status;
	}
	for (const path of ["/admin", "/admin/", "/admin/orders"]) {
		assert.equal(await status(host, path), 404);
		assert.equal(await status(publicHost, path), 404);
	}
	for (const path of [
		"/api/v1/operations",
		"/api/v1/platform/members",
		"/api/v1/platform/role",
		"/api/v1/billing/pricing",
		"/api/v1/billing/approve",
	]) {
		assert.equal(await status(publicHost, path), 404);
		assert.equal(await status(host, path), 200);
		assert.equal(await status(host, path, "https://crm.example.org"), 404);
	}
	assert.equal(await status(host, "/"), 200);
	assert.equal(await status(host, "/orders"), 404);
	assert.equal(await status(host, "/billing"), 404);
	assert.equal(await status(publicHost, "/billing"), 200);
});
