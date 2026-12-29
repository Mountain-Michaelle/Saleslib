import { decision } from "@saleslib/contracts/v1/billing";
import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { check } from "../crm/transaction.ts";
export async function dashboard(worker: Database) {
	const {
		rows: [metrics],
	} =
		await worker.query(`SELECT count(*) FILTER(WHERE status IN ('pending','failed') AND available_at<=now()) ready,count(*) FILTER(WHERE status='dead') dead,count(*) FILTER(WHERE status='failed') retrying,
coalesce(extract(epoch FROM now()-min(available_at) FILTER(WHERE status IN ('pending','failed') AND available_at<=now())),0)::int oldest
FROM crm.outbox_events WHERE status IN ('pending','failed','dead')`);
	const { rows: jobs } = await worker.query(
		"SELECT tenant_id,id,type,attempts,last_error_kind,dead_at FROM crm.outbox_events WHERE status='dead' ORDER BY dead_at,id LIMIT 50",
	);
	return { ...metrics, jobs };
}
export async function review(
	db: Database,
	hash: Buffer,
	raw: unknown,
	request: string,
) {
	const parsed = decision.safeParse(raw);
	check(parsed.success, "invalid_decision");
	const { tenant_id, id, action, reason, dead_at } = parsed.data;
	return tx(db, tenant_id, async (c) => {
		const {
			rows: [row],
		} = await c.query("SELECT crm.review_job($1,$2,$3,$4,$5,$6) ok", [
			hash,
			id,
			action,
			reason,
			request,
			dead_at,
		]);
		check(row.ok, "job_unavailable", 409);
		return { ok: true };
	});
}
