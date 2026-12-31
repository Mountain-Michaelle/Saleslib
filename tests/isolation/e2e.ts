import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { after, test } from "node:test";
import { chromium } from "@playwright/test";
import {
	connect,
	withTenantTransaction as tx,
	verify,
} from "@saleslib/db/gateway";

const api = connect(process.env.API_URL),
	worker = connect(process.env.WORKER_URL),
	owner = connect(process.env.MIGRATOR_URL);
after(async () => {
	await Promise.all([api.end(), worker.end(), owner.end()]);
});
const [a, b] = (process.env.TEST_TENANTS ?? "").split(",");
const id = crypto.randomUUID();
test("both runtime roles pass, owner refused", async () => {
	await verify(api, "sales_api");
	await verify(worker, "sales_worker");
	await assert.rejects(verify(owner, "sales_api"), /Unsafe/);
});
test("two tenants share record IDs without leaking rows or context", async () => {
	for (const tenant of [a, b])
		await tx(api, tenant, (c) =>
			c.query("insert into crm.probes values ($1,$2,$3)", [tenant, id, tenant]),
		);
	for (const pool of [api, worker]) {
		for (const tenant of [b, a]) {
			const result = await tx(pool, tenant, (c) =>
				c.query("select label from crm.probes"),
			);
			assert.deepEqual(result.rows, [{ label: tenant }]);
		}
		assert.equal((await pool.query("select * from crm.probes")).rowCount, 0);
	}
});
test("forged writes roll back and worker cannot delete", async () => {
	await assert.rejects(
		tx(api, a, async (c) => {
			await c.query("delete from crm.probes");
			await c.query("insert into crm.probes values ($1,$2,$3)", [
				b,
				crypto.randomUUID(),
				"invalid",
			]);
		}),
		{ code: "42501" },
	);
	assert.equal(
		(await tx(api, a, (c) => c.query("select * from crm.probes"))).rowCount,
		1,
	);
	await assert.rejects(
		tx(worker, a, (c) => c.query("delete from crm.probes")),
		{ code: "42501" },
	);
});
test("live Chromium checks readiness, failure and recovery", {
	timeout: 30000,
}, async (t) => {
	const child = spawn(process.execPath, ["apps/api/src/server.ts"], {
		stdio: ["ignore", "pipe", "inherit"],
	});
	t.after(() => {
		child.kill();
	});
	const lines = createInterface({ input: child.stdout });
	const [first] = await Promise.race([
		once(lines, "line"),
		once(child, "exit").then(() => {
			throw Error("Server exited");
		}),
	]);
	const base = `http://127.0.0.1:${JSON.parse(first).port}`;
	const browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
	});
	t.after(() => browser.close());
	const page = await browser.newPage();
	const shell = await page.goto(`${base}/sign-in`);
	assert.equal(shell?.headers()["cache-control"], "no-store");
	const entry = await page
		.locator('script[type="module"][src]')
		.first()
		.getAttribute("src");
	assert.ok(entry?.startsWith("/assets/"));
	const js = await page.request.get(base + entry, {
		headers: { "accept-encoding": "br" },
	});
	assert.equal(js.headers()["content-encoding"], "br");
	const raw = await page.request.get(base + entry, {
		headers: { "accept-encoding": "identity" },
	});
	assert.equal(raw.headers().vary, "Accept-Encoding");
	assert.deepEqual(await js.body(), await raw.body());
	assert.equal(js.status(), 200);
	assert.equal(
		js.headers()["cache-control"],
		"public, max-age=31536000, immutable",
	);
	const missing = await page.request.get(`${base}/assets/missing-12345678.js`);
	assert.equal(missing.status(), 404);
	assert.equal(missing.headers()["cache-control"], "no-store");
	async function check(path: string, status: number, body: string) {
		const r = await page.goto(base + path);
		assert.equal(r?.status(), status);
		assert.match(r?.headers()["x-request-id"] ?? "", /^[a-f0-9-]{36}$/);
		assert.deepEqual(await r?.json(), { status: body });
	}
	await check("/health/ready", 200, "ready");
	await check("/ready", 200, "ready");
	try {
		await owner.query("create policy extra on crm.probes using (true)");
		await check("/health/ready", 503, "unavailable");
		await check("/health/live", 200, "live");
		await check("/ready", 503, "unavailable");
		const live = await page.goto(`${base}/health`);
		assert.ok(live);
		assert.equal(live.status(), 200);
		assert.match((await live.json()).version, /^\d+\.\d+\.\d+$/);
	} finally {
		await owner.query("drop policy if exists extra on crm.probes");
	}
	await check("/health/ready", 200, "ready");
	await check("/ready", 200, "ready");
});
