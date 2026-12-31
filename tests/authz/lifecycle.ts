import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { chromium } from "@playwright/test";
import { tick } from "@saleslib/core/daily";
import { processMaintenance } from "@saleslib/core/maintenance";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";
import {
	bootstrap,
	claimReport,
	firstAdminStatus,
} from "../../infra/createsuperuser.ts";
import { offboard, preview } from "../../infra/offboard.ts";
import { activate, verification } from "../../packages/core/identity/signup.ts";

test("Single operator claim, hold, retention, file cleanup and deletion replay", async (t) => {
	const db = connect(process.env.MIGRATOR_URL),
		api = connect(process.env.API_URL),
		ledger = connect(process.env.TEST_LEDGER);
	const folder = mkdtempSync(join(tmpdir(), "offboard-"));
	t.after(async () => {
		rmSync(folder, { recursive: true, force: true });
		await Promise.all([db.end(), api.end(), ledger.end()]);
	});
	process.env.TEST_CSV_DIRECTORY = folder;
	process.env.SESSION_KEY = randomBytes(32).toString("hex");
	await db.query(readFileSync("packages/db/seeds/pilot.sql", "utf8"));
	await ledger.query(
		readFileSync("packages/db/ledger/migrations/0001_recovery.sql", "utf8"),
	);
	const email = `${randomUUID()}@example.org`,
		password = randomBytes(24).toString("hex");
	assert.equal(await firstAdminStatus(db), "available");
	await bootstrap(db, email, password);
	assert.equal(await firstAdminStatus(db), "pending");
	assert.equal((await claimReport(db, email))?.job, "pending");
	assert.equal(await claimReport(db, "unrelated@example.org"), null);
	await assert.rejects(bootstrap(db, `${randomUUID()}@example.org`, password));
	const row = (
		await db.query(
			"SELECT default_tenant_id t,claim_token,expires_at>now()+interval '23 hours' valid FROM crm.users JOIN crm.pilot_access USING(email) WHERE email=$1",
			[email],
		)
	).rows[0];
	assert.ok(row.valid);
	const input = {
		token: verification(row.claim_token),
		password,
		timezone: "UTC",
		locale: "en",
		currency: "USD",
	};
	assert.equal(
		await activate(api, { ...input, password: randomUUID() }, "127.0.0.1"),
		400,
	);
	const cronToken = randomBytes(32).toString("hex");
	process.env.OFFBOARD_CRON_TOKEN = cronToken;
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
	const worker = connect(process.env.WORKER_URL);
	t.after(() => worker.end());
	let link = "";
	for (let i = 0; i < 50 && !link; i++)
		if (
			!(await tick(worker, api, async (to, _, __, url) => {
				if (to === email && url) link = url;
			}))
		)
			break;
	assert.ok(link.includes("?claim=first#"));
	await page.goto(link);
	await page.locator("input[type=password]").fill(password);
	await page.getByRole("button", { name: "Claim access" }).click();
	await page.waitForURL(`${base}/sign-in`);
	assert.equal(await firstAdminStatus(db), "active");
	const report = await claimReport(db, email);
	assert.ok(report?.claimed && report.verified && report.job === "done");
	assert.ok(!JSON.stringify(report).includes(email));
	assert.equal(await activate(api, input, "127.0.0.1"), 400);
	assert.equal(
		(
			await db.query(
				"SELECT FROM crm.operators JOIN crm.users ON user_id=id WHERE email=$1",
				[email],
			)
		).rowCount,
		1,
	);
	const actor = await tx(
		db,
		row.t,
		async (c) =>
			(await c.query("SELECT id FROM crm.memberships WHERE role='owner'"))
				.rows[0].id,
	);
	for (const role of ["rep", "admin"]) {
		const address = `${randomUUID()}@example.org`;
		await tx(api, row.t, async (c) => {
			const { approve } = await import("../../packages/core/billing/offers.ts");
			const { context } = await import(
				"../../packages/core/crm/transaction.ts"
			);
			await approve(
				await context(
					c,
					{ tenant_id: row.t, membership_id: actor },
					randomUUID(),
				),
				randomUUID(),
				{ email: address, access: role },
			);
		});
		const invite = (
			await db.query(
				"SELECT a.id FROM crm.auth_tokens a JOIN crm.users u ON u.id=a.user_id WHERE u.email=$1",
				[address],
			)
		).rows[0];
		const body = { ...input, token: verification(invite.id) };
		assert.equal(await activate(api, body, "127.0.0.1"), 201);
		assert.equal(await activate(api, body, "127.0.0.1"), 400);
		assert.equal(
			await tx(
				db,
				row.t,
				async (c) =>
					(
						await c.query(
							"SELECT m.role FROM crm.memberships m JOIN crm.users u ON m.user_id=u.id WHERE u.email=$1",
							[address],
						)
					).rows[0].role,
			),
			role,
		);
	}
	const id = row.t,
		key = randomUUID(),
		other = randomUUID();
	await tx(db, other, (c) =>
		c.query(
			"INSERT INTO crm.tenants(id,name,slug,status,region) VALUES($1,'Other',$1::uuid::text,'provisioning','eu')",
			[other],
		),
	);
	await tx(db, id, async (c) => {
		await c.query(
			"INSERT INTO crm.files(tenant_id,created_by,uploaded_by,object_key,original_name,size_bytes,checksum_sha256) SELECT tenant_id,id,id,$1,'a.csv',1,'abc' FROM crm.memberships WHERE role='owner'",
			[key],
		);
		await c.query("UPDATE crm.subscriptions SET status='cancelled'");
		await c.query(
			"UPDATE crm.tenants SET status='cancelling',status_changed_at=now()",
		);
	});
	writeFileSync(join(folder, key), "a");
	await assert.rejects(api.query("SELECT crm.freeze_workspace($1,30)", [id]));
	assert.equal((await offboard(db, ledger, 30)).purged, 0);
	await tx(db, id, (c) =>
		c.query(
			"UPDATE crm.tenants SET status='cancelling',status_changed_at=now()-interval '31 days'",
		),
	);
	await ledger.query("INSERT INTO recovery.holds VALUES($1)", [id]);
	assert.deepEqual(await preview(db, ledger, 30), {
		dryRun: true,
		retentionDays: 30,
		candidates: 1,
		held: 1,
	});
	const endpoint = `${base}/internal/v1/cron/offboarding`;
	const headers = { Authorization: `Bearer ${cronToken}` };
	assert.equal((await page.request.post(endpoint)).status(), 401);
	assert.equal(
		(
			await page.request.post(endpoint, {
				headers: { Authorization: `Bearer ${randomBytes(32).toString("hex")}` },
			})
		).status(),
		401,
	);
	assert.equal(
		(await page.request.post(`${endpoint}?live=1`, { headers })).status(),
		400,
	);
	assert.equal(
		(
			await page.request.post(endpoint, { headers, data: { mode: "live" } })
		).status(),
		400,
	);
	assert.equal((await page.request.get(endpoint, { headers })).status(), 404);
	await assert.rejects(api.query("SELECT crm.claim_offboarding()"));
	await assert.rejects(worker.query("SELECT crm.schedule_offboarding()"));
	assert.equal(
		(await db.query("SELECT FROM crm.maintenance_outbox")).rowCount,
		0,
	);
	const responses = await Promise.all([
		page.request.post(endpoint, { headers }),
		page.request.post(endpoint, { headers }),
	]);
	assert.ok(responses.every((r) => r.status() === 202));
	assert.equal(
		(await db.query("SELECT FROM crm.maintenance_outbox")).rowCount,
		1,
	);
	const results = await Promise.all([
		processMaintenance(worker, db, ledger, 30, "preview"),
		processMaintenance(worker, db, ledger, 30, "preview"),
	]);
	assert.equal(results.filter(Boolean).length, 1);
	assert.deepEqual(results.find(Boolean), {
		dryRun: true,
		retentionDays: 30,
		candidates: 1,
		held: 1,
	});
	assert.deepEqual(
		await (await page.request.post(endpoint, { headers })).json(),
		{ state: "completed" },
	);
	assert.equal((await offboard(db, ledger, 30)).skipped, 1);
	assert.ok(existsSync(join(folder, key)));
	await ledger.query("DELETE FROM recovery.holds WHERE tenant_id=$1", [id]);
	assert.equal((await preview(db, ledger, 30)).held, 0);
	assert.equal(
		(await ledger.query("SELECT FROM recovery.deletions")).rowCount,
		0,
	);
	assert.ok(existsSync(join(folder, key)));
	assert.equal((await offboard(db, ledger, 30)).purged, 1);
	assert.ok(!existsSync(join(folder, key)));
	assert.equal(
		(
			await db.query(
				"SELECT FROM crm.users WHERE default_tenant_id=$1 AND email<>$2",
				[id, email],
			)
		).rowCount,
		0,
	);
	const count = (x: string) =>
		tx(db, x, async (c) => (await c.query("SELECT FROM crm.tenants")).rowCount);
	assert.equal(await count(id), 0);
	await tx(db, id, (c) =>
		c.query(
			"INSERT INTO crm.tenants(id,name,slug,status,region) VALUES($1,'Restored',$1::uuid::text,'provisioning','eu')",
			[id],
		),
	);
	assert.equal((await offboard(db, ledger, 30, true)).purged, 1);
	assert.equal((await offboard(db, ledger, 30, true)).purged, 0);
	assert.equal(await count(id), 0);
	assert.equal(await count(other), 1);
});
