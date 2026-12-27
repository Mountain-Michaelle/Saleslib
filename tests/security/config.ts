import assert from "node:assert/strict";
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
		R2_ENDPOINT: "https://example.org",
		R2_BUCKET: "test",
		R2_ACCESS_KEY_ID: "test",
		R2_SECRET_ACCESS_KEY: "test",
		BUILD_SHA: "a".repeat(40),
	};
	assert.equal(readConfig(complete).PORT, 3000);
	assert.throws(() => readConfig({ ...complete, ALLOWED_ORIGINS: "*" }));
	assert.throws(() =>
		readConfig({ ...complete, SESSION_KEY: complete.ENCRYPTION_KEY }),
	);
});
