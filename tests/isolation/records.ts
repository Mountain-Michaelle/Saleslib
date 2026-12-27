import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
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
});
