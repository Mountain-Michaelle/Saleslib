import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { hash } from "@node-rs/argon2";
import { contactPage } from "@saleslib/contracts/v1/contacts";
import { connect, withTenantTransaction as tx } from "@saleslib/db/gateway";

test("List latency under concurrent requests from uneven tenants", {
	timeout: 120000,
}, async (t) => {
	assert.equal(process.env.APP_ENV, "test");
	for (const key of ["MIGRATOR_URL", "API_URL", "WORKER_URL"])
		assert.equal(new URL(process.env[key] ?? "").hostname, "127.0.0.1");
	const db = connect(process.env.MIGRATOR_URL);
	t.after(() => db.end());
	const child = spawn(process.execPath, ["apps/api/src/server.ts"], {
		stdio: ["ignore", "pipe", "inherit"],
	});
	t.after(() => {
		child.kill();
	});
	const [line] = await once(createInterface({ input: child.stdout }), "line");
	const origin = `http://127.0.0.1:${JSON.parse(line).port}`;
	const tenants: string[] = [];
	const cookies: string[] = [];
	for (const size of [50000, 100]) {
		const id = randomUUID(),
			password = randomBytes(25).toString("hex"),
			email = `${id}@example.org`;
		tenants.push(id);
		const digest = await hash(password);
		await tx(db, id, async (c) => {
			await c.query(
				"INSERT INTO crm.tenants(id,name,slug,status,region) VALUES($1,'Latency',$1::uuid::text,'active','eu')",
				[id],
			);
			await c.query(
				"INSERT INTO crm.users(id,email,password_hash,default_tenant_id,status,email_verified_at) VALUES($1,$2,$3,$1,'active',now())",
				[id, email, digest],
			);
			await c.query(
				"INSERT INTO crm.memberships(id,tenant_id,user_id,role,status) VALUES($1,$1,$1,'owner','active')",
				[id],
			);
		});
		for (let start = 1; start <= size; start += 2500)
			await tx(db, id, (c) =>
				c.query(
					"INSERT INTO crm.contacts(tenant_id,owner_id,first_name,lifecycle_status) SELECT $1,$1,'Sample '||$1::uuid::text||' '||n,'new' FROM generate_series($2::integer,$3::integer)n",
					[id, start, Math.min(size, start + 2499)],
				),
			);
		const result = await fetch(`${origin}/api/v1/sessions`, {
			method: "POST",
			headers: { origin, "content-type": "application/json", "x-csrf": "1" },
			body: JSON.stringify({ email, password }),
		});
		assert.equal(result.status, 201);
		cookies.push(result.headers.get("set-cookie")?.split(";")[0] ?? "");
		await result.arrayBuffer();
	}
	await db.query("ANALYZE crm.contacts");
	const times: number[][] = [[], []];
	await Promise.all(
		Array.from({ length: 8 }, async (_, i) => {
			const index = i % 2;
			for (let n = 0; n < 30; n++) {
				const start = performance.now();
				const r = await fetch(`${origin}/api/v1/contacts`, {
					headers: { cookie: cookies[index] },
				});
				assert.equal(r.status, 200);
				const body = await r.text();
				const elapsed = performance.now() - start;
				assert.ok(Buffer.byteLength(body) <= 100000);
				const result = contactPage.parse(JSON.parse(body));
				assert.ok(
					result.items.every((row) =>
						row.first_name?.startsWith(`Sample ${tenants[index]} `),
					),
				);
				assert.ok(result.items.length > 0);
				if (n >= 5) times[index].push(elapsed);
			}
		}),
	);
	for (const [i, values] of times.entries()) {
		values.sort((a, b) => a - b);
		console.log({
			records: i ? 100 : 50000,
			count: values.length,
			p95: values[94],
			p99: values[98],
		});
		assert.ok(values[94] < 300);
	}
});
