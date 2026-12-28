import { randomUUID } from "node:crypto";
import { report } from "@saleslib/contracts/v1/identity";
import { type Context, check, once } from "../crm/transaction.ts";
import { enqueue } from "../daily/queue.ts";
export async function reportProblem(
	ctx: Context,
	key: string,
	body: unknown,
	release: string,
) {
	const parsed = report.safeParse(body);
	check(parsed.success, "invalid_report");
	const input = parsed.data;
	check(
		(
			await ctx.db.query(
				"SELECT to_regclass('crm.problem_reports') IS NOT NULL available",
			)
		).rows[0].available,
		"release_pending",
		409,
	);
	return once(ctx, "reports/create", key, input, async () => {
		const id = randomUUID();
		const { db, t, m, requestId } = ctx;
		await db.query(
			"INSERT INTO crm.problem_reports(tenant_id,id,created_by,request_id,screen,release,note,consented_at) VALUES($1,$2,$3,$4,$5,$6,$7,now())",
			[
				t,
				id,
				m,
				input.request_id ?? requestId,
				input.screen,
				release,
				input.note,
			],
		);
		await db.query(
			"INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id) VALUES($1,'user',$2,'report.created','problem_report',$3,$4)",
			[t, m, id, requestId],
		);
		await enqueue(
			db,
			t,
			"report.redact",
			`report:${id}`,
			{ id },
			new Date(Date.now() + 30 * 86400000 + 60000),
		);
		return { id, version: 1 };
	});
}
