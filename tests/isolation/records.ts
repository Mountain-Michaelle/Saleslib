import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { changeUsage } from "@saleslib/core/authz";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";

test("CRM constraints reject mismatched records and preserve precision and history", async (t) => {
	const owner = connect(process.env.MIGRATOR_URL);
	t.after(() => owner.end());
	const a = randomUUID(),
		b = randomUUID(),
		member = randomUUID(),
		other = randomUUID();
	const run = (sql: string, values: unknown[] = [], tenant = a) =>
		tx(owner, tenant, (c) => c.query(sql, values));
	for (const id of [a, b])
		await run(
			"insert into crm.tenants(id,name,slug,status,region) values($1,'Test',$1::uuid::text,'provisioning','eu')",
			[id],
			id,
		);
	const user = randomUUID();
	await owner.query(
		"insert into crm.users(id,email,password_hash,status,default_tenant_id) values($1,$2,'unused','disabled',$3)",
		[user, `${user}@example.org`, a],
	);
	for (const [id, m] of [
		[a, member],
		[b, other],
	])
		await run(
			"insert into crm.memberships(tenant_id,id,user_id,role,status) values($1,$2,$3,'owner','active')",
			[id, m, user],
			id,
		);
	const account = randomUUID(),
		another = randomUUID(),
		contact = randomUUID();
	const accountSql =
		"insert into crm.accounts(tenant_id,id,owner_id,name) values($1,$2,$3,'Test')";
	await run(accountSql, [a, account, member]);
	await run(accountSql, [a, another, member]);
	await assert.rejects(run(accountSql, [a, randomUUID(), other]), {
		code: "23503",
	});
	await assert.rejects(run(accountSql, [b, randomUUID(), other]), {
		code: "42501",
	});
	const insertContact =
		"insert into crm.contacts(tenant_id,id,owner_id,account_id,first_name,last_name,email,lifecycle_status) values($1,$2,$3,$4,'Ada','James','ada@example.org','new') returning search_name";
	assert.equal(
		(await run(insertContact, [a, contact, member, account])).rows[0]
			.search_name,
		"ada james",
	);
	await run(insertContact, [a, randomUUID(), member, null]);
	const foreign = randomUUID();
	await run(insertContact, [b, foreign, other, null], b);
	const pipe = randomUUID(),
		next = randomUUID(),
		stage = randomUUID();
	const pipeline =
		"insert into crm.pipelines(tenant_id,id,name,is_default) values($1,$2,'Test',$3)";
	await run(pipeline, [a, pipe, true]);
	await assert.rejects(run(pipeline, [a, next, true]), { code: "23505" });
	await run(pipeline, [a, next, false]);
	const stages =
		"insert into crm.pipeline_stages(tenant_id,id,pipeline_id,name,kind,position,probability) values($1,$2,$3,'Test','open',1,$4)";
	await assert.rejects(run(stages, [a, stage, pipe, 101]), { code: "23514" });
	await run(stages, [a, stage, pipe, 50]);
	await assert.rejects(run(stages, [a, randomUUID(), pipe, 0]), {
		code: "23505",
	});
	const deal = (p: string, acct: string | null, person: string | null) =>
		run(
			"insert into crm.deals(tenant_id,pipeline_id,stage_id,owner_id,title,stage_changed_at,account_id,contact_id,amount_minor,currency) values($1,$2,$3,$4,'Test',now(),$5,$6,9007199254740993,'NGN') returning amount_minor",
			[a, p, stage, member, acct, person],
		);
	await assert.rejects(deal(next, null, null), { code: "23503" });
	await assert.rejects(deal(pipe, another, contact), { code: "23503" });
	await assert.rejects(deal(pipe, null, foreign), { code: "23503" });
	await deal(pipe, null, contact);
	assert.equal(
		(await deal(pipe, account, contact)).rows[0].amount_minor,
		"9007199254740993",
	);
	await assert.rejects(
		run("delete from crm.pipeline_stages where id=$1", [stage]),
		{ code: "23503" },
	);
	const activity =
		"insert into crm.activities(tenant_id,type,direction,status,source,contact_id,scheduled_at,completed_at) values($1,'call','outbound',$2,'user',$3,$4,$5) returning timeline_at";
	await assert.rejects(run(activity, [a, "planned", contact, null, null]), {
		code: "23514",
	});
	await assert.rejects(
		run(activity, [a, "completed", null, null, new Date()]),
		{ code: "23514" },
	);
	const now = new Date();
	assert.deepEqual(
		(await run(activity, [a, "completed", contact, new Date(0), now])).rows[0]
			.timeline_at,
		now,
	);
	await assert.rejects(
		run(
			"insert into crm.tasks(tenant_id,title,status,priority,source,assignee_id,assigned_at) values($1,'Task','open','high','user',$2,now())",
			[a, other],
		),
		{ code: "23503" },
	);
	await assert.rejects(
		run(
			"insert into crm.record_assignment_history(tenant_id,account_id,contact_id,changed_at,request_id) values($1,$2,$3,now(),$4)",
			[a, account, contact, randomUUID()],
		),
		{ code: "23514" },
	);
	for (const table of [
		"deals",
		"activities",
		"accounts",
		"pipelines",
		"pipeline_stages",
	]) {
		assert.ok((await run(`select id from crm.${table}`)).rows.length);
		assert.equal((await run(`select id from crm.${table}`, [], b)).rowCount, 0);
	}
	const plan = randomUUID(),
		tag = randomUUID();
	await run("insert into crm.tags(tenant_id,id,name) values($1,$2,'Pilot')", [
		a,
		tag,
	]);
	await assert.rejects(
		run("insert into crm.tags(tenant_id,name) values($1,'pilot')", [a]),
		{ code: "23505" },
	);
	await run(
		"insert into crm.contact_tags(tenant_id,tag_id,contact_id) values($1,$2,$3)",
		[a, tag, contact],
	);
	await assert.rejects(
		run(
			"insert into crm.contact_tags(tenant_id,tag_id,contact_id) values($1,$2,$3)",
			[a, tag, foreign],
		),
		{ code: "23503" },
	);
	await run("update crm.tags set deleted_at=now() where id=$1", [tag]);
	await run("insert into crm.tags(tenant_id,name) values($1,'pilot')", [a]);
	assert.equal((await run("select * from crm.contact_tags")).rowCount, 1);
	const settings =
		"insert into crm.tenant_settings(tenant_id,timezone,default_currency,locale) values($1,'Africa/Lagos','NGN','en-NG')";
	await run(settings, [a]);
	await assert.rejects(run(settings, [a]), { code: "23505" });
	assert.equal(
		(
			await run(
				"select to_char(timestamptz '2026-01-01 23:30:00+00' at time zone timezone,'YYYY-MM-DD') as day from crm.tenant_settings",
			)
		).rows[0].day,
		"2026-01-02",
	);
	await run(
		"insert into crm.plans(id,code,name,price_minor,currency,billing_interval,is_active) values($1,$1::uuid::text,'Test',0,'NGN','month',true)",
		[plan],
	);
	const subscribe =
		"insert into crm.subscriptions(tenant_id,plan_id,status) values($1,$2,'trialing')";
	await run(subscribe, [a, plan]);
	await assert.rejects(run(subscribe, [a, plan]), { code: "23505" });
	for (const metric of ["seats", "contacts"] as const) {
		const change = (delta: 1 | -1) =>
			tx(owner, a, (c) => changeUsage(c, a, metric, delta));
		await run(
			"insert into crm.usage_counters(tenant_id,metric_key,period_start,value) values($1,$2,'epoch',0)",
			[a, metric],
		);
		await assert.rejects(change(1), /denied/);
		await run(
			"insert into crm.plan_entitlements(plan_id,key,int_value) values($1,$2,1)",
			[plan, metric === "contacts" ? "contacts_max" : metric],
		);
		const race = await Promise.allSettled([change(1), change(1)]);
		assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
		assert.equal(
			(
				await run("select value from crm.usage_counters where metric_key=$1", [
					metric,
				])
			).rows[0].value,
			"1",
		);
		await change(-1);
		await assert.rejects(change(-1), /denied/);
		await assert.rejects(
			tx(owner, a, async (c) => {
				await changeUsage(c, a, metric, 1);
				throw Error("rollback");
			}),
			/rollback/,
		);
		assert.equal(
			(
				await run("select value from crm.usage_counters where metric_key=$1", [
					metric,
				])
			).rows[0].value,
			"0",
		);
	}
	const pilot = readFileSync("packages/db/seeds/pilot.sql", "utf8");
	await owner.query(pilot);
	const offers = await run(
		"select currency,billing_interval,price_minor,is_active from crm.plans where code in ('pilot','pilot_annual') order by billing_interval",
	);
	assert.deepEqual(offers.rows, [
		{
			currency: "USD",
			billing_interval: "month",
			price_minor: "1000",
			is_active: false,
		},
		{
			currency: "USD",
			billing_interval: "year",
			price_minor: "9600",
			is_active: false,
		},
	]);
	await run("update crm.plans set price_minor=9876 where code='pilot_annual'");
	await owner.query(pilot);
	assert.equal(
		(await run("select price_minor from crm.plans where code='pilot_annual'"))
			.rows[0].price_minor,
		"9876",
	);
	await owner.query(readFileSync("packages/db/seeds/test.sql", "utf8"));
	for (const code of ["pilot", "pilot_annual", "test"]) {
		const entries = await run(
			"select e.key,e.int_value from crm.plan_entitlements e join crm.plans p on p.id=e.plan_id where p.code=$1",
			[code],
		);
		assert.equal(entries.rowCount, 6);
		assert.deepEqual(
			Object.fromEntries(entries.rows.map((r) => [r.key, Number(r.int_value)])),
			code === "test"
				? {
						seats: 2,
						contacts_max: 5,
						storage_bytes: 1000000,
						imports_per_month: 2,
						exports_per_month: 2,
						lead_forms_max: 1,
					}
				: {
						seats: 10,
						contacts_max: 25000,
						storage_bytes: 1000000000,
						imports_per_month: 10,
						exports_per_month: 20,
						lead_forms_max: 5,
					},
		);
	}
	await run(
		"update crm.subscriptions set plan_id=(select id from crm.plans where code='test')",
	);
	for (const metric of ["seats", "contacts"] as const) {
		const {
			rows: [row],
		} = await run(
			"select int_value from crm.plan_entitlements e join crm.plans p on p.id=e.plan_id where p.code='test' and e.key=$1",
			[metric === "contacts" ? "contacts_max" : metric],
		);
		const limit = Number(row.int_value);
		const attempts = await Promise.allSettled(
			Array.from({ length: limit + 2 }, () =>
				tx(owner, a, (c) => changeUsage(c, a, metric, 1)),
			),
		);
		assert.equal(
			attempts.filter((a) => a.status === "fulfilled").length,
			limit,
		);
		assert.equal(
			attempts.filter(
				(a) =>
					a.status === "rejected" && a.reason.message === "Usage change denied",
			).length,
			2,
		);
	}
	for (const name of [
		"tags",
		"contact_tags",
		"tenant_settings",
		"subscriptions",
		"usage_counters",
	])
		assert.equal((await run(`select * from crm.${name}`, [], b)).rowCount, 0);
});
