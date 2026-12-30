import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";
import { enqueue } from "../../packages/core/daily/queue.ts";

test("API supervises restricted Resend delivery and leaves other work queued", {
	timeout: 30000,
}, async (t) => {
	assert.equal(process.env.APP_ENV, "test");
	const db = connect(process.env.MIGRATOR_URL);
	t.after(() => db.end());
	const email = `${randomUUID()}@example.org`;
	await db.query("INSERT INTO crm.pilot_access(email) VALUES($1)", [email]);
	const origin = "https://staging.example.org";
	const child = spawn(
		process.execPath,
		["--import", "./tests/authz/mock-resend.mjs", "apps/api/src/server.ts"],
		{
			stdio: ["ignore", "pipe", "inherit"],
			env: {
				...process.env,
				EMAIL_RUNNER: "api",
				SESSION_KEY: randomBytes(32).toString("hex"),
				OFFBOARD_CRON_TOKEN: randomBytes(32).toString("hex"),
				EMAIL_PROVIDER: "resend",
				RESEND_API_KEY: "simulated",
				EMAIL_FROM: "sender@example.org",
				ALLOWED_ORIGINS: origin,
			},
		},
	);
	t.after(() => {
		if (child.exitCode === null) child.kill();
	});
	const lines = createInterface({ input: child.stdout });
	const delivery: string[] = [];
	lines.on("line", (line) => {
		const event = JSON.parse(line);
		if (event.mockDelivery) delivery.push(event.mockDelivery);
	});
	const [first] = await once(lines, "line", {
		signal: AbortSignal.timeout(10000),
	});
	const base = `http://127.0.0.1:${JSON.parse(first).port}`;
	const result = await fetch(`${base}/api/v1/signup`, {
		method: "POST",
		headers: { origin, "Content-Type": "application/json", "X-CSRF": "1" },
		body: JSON.stringify({ email, name: "Email test" }),
	});
	assert.equal(result.status, 202);
	const tenant = (
		await db.query("SELECT default_tenant_id FROM crm.users WHERE email=$1", [
			email,
		])
	).rows[0].default_tenant_id;
	await tx(db, tenant, (c) =>
		enqueue(
			c,
			tenant,
			"report.redact",
			randomUUID(),
			{ id: randomUUID() },
			new Date(0),
		),
	);
	for (let i = 0; i < 100 && !delivery.includes(email); i++) await delay(100);
	assert.deepEqual(
		delivery.filter((x) => x === email),
		[email],
	);
	await delay(1200);
	const statuses = await tx(db, tenant, (c) =>
		c.query(
			"SELECT type,status,attempts FROM crm.outbox_events WHERE tenant_id=$1 ORDER BY type",
			[tenant],
		),
	);
	assert.deepEqual(statuses.rows, [
		{ type: "auth.verify", status: "done", attempts: 1 },
		{ type: "report.redact", status: "pending", attempts: 0 },
	]);
	const end = once(child, "exit", { signal: AbortSignal.timeout(8000) });
	child.kill();
	assert.equal((await end)[0], 0);
});
