import assert from "node:assert/strict";
import { after, test } from "node:test";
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
const tenants = process.env.TEST_TENANTS?.split(",") ?? [];
test("fresh and recycled connections fail closed across concurrent tenants", async () => {
	assert.equal(tenants.length, 2);
	await verify(api, "sales_api");
	await verify(worker, "sales_worker");
	for (const pool of [api, worker, owner]) {
		assert.equal((await pool.query("select * from crm.probes")).rowCount, 0);
		await Promise.all(
			Array.from({ length: 20 }, async (_, i) => {
				const tenant = tenants[i % 2];
				const result = await tx(pool, tenant, (c) =>
					c.query(
						"select label,current_setting('statement_timeout') as timeout from crm.probes",
					),
				);
				assert.deepEqual(result.rows, [{ label: tenant, timeout: "5s" }]);
			}),
		);
		assert.equal((await pool.query("select * from crm.probes")).rowCount, 0);
	}
});
test("empty and malformed context, scoped interface and expiry", async () => {
	let expired: () => unknown = () => undefined;
	await tx(api, tenants[0], async (c) => {
		assert.equal("release" in c, false);
		expired = () => c.query("select 1");
		await c.query("select set_config('app.tenant_id','',true)");
		assert.equal((await c.query("select * from crm.probes")).rowCount, 0);
	});
	assert.throws(expired, /closed/);
	await assert.rejects(
		tx(api, tenants[0], async (c) => {
			await c.query("select set_config('app.tenant_id','bad',true)");
			await c.query("select * from crm.probes");
		}),
		{ code: "22P02" },
	);
});
test("foreign keys reject a parent belonging only to another tenant", async () => {
	const id = crypto.randomUUID();
	await tx(api, tenants[1], (c) =>
		c.query(
			"insert into crm.probes(tenant_id,id,label) values($1,$2,'parent')",
			[tenants[1], id],
		),
	);
	try {
		await assert.rejects(
			tx(api, tenants[0], (c) =>
				c.query("update crm.probes set parent_id=$1", [id]),
			),
			{ code: "23503" },
		);
	} finally {
		await tx(api, tenants[1], (c) =>
			c.query("delete from crm.probes where id=$1", [id]),
		);
	}
});
test("catalog refuses unsafe grants, disabled force and unscoped indexes", async () => {
	for (const [change, revert] of [
		[
			"grant truncate on crm.probes to sales_worker",
			"revoke truncate on crm.probes from sales_worker",
		],
		[
			"alter table crm.probes no force row level security",
			"alter table crm.probes force row level security",
		],
		[
			"grant select(consent_text) on crm.contacts to sales_api",
			"revoke select(consent_text) on crm.contacts from sales_api",
		],
		["create index unsafe on crm.probes(id)", "drop index crm.unsafe"],
	]) {
		await owner.query(change);
		try {
			await assert.rejects(verify(worker, "sales_worker"), /Unsafe/);
		} finally {
			await owner.query(revert);
		}
	}
	await verify(worker, "sales_worker");
});
