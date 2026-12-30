import { randomUUID } from "node:crypto";
import {
	type Database,
	type TenantQuery,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { Rejection } from "../crm/transaction.ts";
export type Job = {
	id: string;
	tenant_id: string;
	type: string;
	attempts: number;
	max_attempts: number;
	claimed_by: string;
	schema_version: number;
};
export async function enqueue(
	db: TenantQuery,
	t: string,
	type: string,
	key: string,
	payload: object,
	when = new Date(),
) {
	await db.query(
		`INSERT INTO crm.outbox_events(tenant_id,type,dedupe_key,payload,available_at,max_attempts) VALUES($1,$2,$3,$4,$5,5) ON CONFLICT DO NOTHING`,
		[t, type, key, payload, when],
	);
}
export async function claim(worker: Database, emailOnly = false) {
	const token = randomUUID();
	const {
		rows: [job],
	} = await worker.query<Job>(
		`WITH next AS (
 SELECT tenant_id,id FROM crm.outbox_events q
 WHERE ((status IN ('pending','failed') AND available_at<=now()) OR (status='claimed' AND lease_until<now()))
 AND (NOT $2::boolean OR type IN ('auth.verify','auth.reset','auth.security','email.send'))
 AND (type NOT LIKE 'csv.%' OR q.id=(SELECT b.id FROM crm.outbox_events b WHERE b.tenant_id=q.tenant_id AND b.type LIKE 'csv.%' AND ((b.status IN ('pending','failed') AND b.available_at<=now()) OR (b.status='claimed' AND b.lease_until<now())) ORDER BY b.available_at,b.id LIMIT 1))
 AND (type NOT LIKE 'csv.%' OR NOT EXISTS(SELECT FROM crm.outbox_events b WHERE b.tenant_id=q.tenant_id AND b.type LIKE 'csv.%' AND b.status='claimed' AND b.lease_until>now()))
 ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
) UPDATE crm.outbox_events q SET status='claimed',claimed_by=$1,lease_until=now()+interval '2 minutes',attempts=attempts+1 FROM next n WHERE q.tenant_id=n.tenant_id AND q.id=n.id RETURNING q.id,q.tenant_id,q.type,q.attempts,q.max_attempts,q.claimed_by,q.schema_version`,
		[token, emailOnly],
	);
	return job;
}
export async function finish(
	worker: Database,
	j: Job,
	outcome: "done" | "resolved" | "wait" | "retry" | "invalid",
) {
	const dead =
		outcome === "invalid" ||
		(outcome === "retry" && j.attempts >= j.max_attempts);
	const status = dead
		? "dead"
		: outcome === "done" || outcome === "resolved"
			? outcome
			: outcome === "wait"
				? "pending"
				: "failed";
	const delay =
		outcome === "wait"
			? 300
			: Math.min(3600, 2 ** j.attempts) * (1 + Math.random());
	const result = await worker.query(
		`UPDATE crm.outbox_events SET status=$4,lease_until=null,claimed_by=null,
 attempts=attempts-CASE WHEN $5='wait' THEN 1 ELSE 0 END,
 available_at=now()+$6*interval '1 second',completed_at=CASE WHEN $4 IN ('done','resolved') THEN now() END,
 dead_at=CASE WHEN $4='dead' THEN now() END,last_error_kind=CASE WHEN $4='resolved' THEN 'tenant deleted' WHEN $4 IN ('dead','failed') THEN $5 END,
 last_error_at=CASE WHEN $4 IN ('dead','failed') THEN now() END
 WHERE tenant_id=$1 AND id=$2 AND claimed_by=$3 AND status='claimed' AND lease_until>now()`,
		[j.tenant_id, j.id, j.claimed_by, status, outcome, delay],
	);
	if (result.rowCount && dead)
		console.error(
			JSON.stringify({
				alert: "dead_job",
				id: j.id,
				type: j.type,
				attempts: j.attempts,
			}),
		);
	return result.rowCount === 1;
}
export async function processOne(
	worker: Database,
	api: Database,
	run: (j: Job, payload: Record<string, string>) => Promise<void>,
	emailOnly = false,
) {
	const j = await claim(worker, emailOnly);
	if (!j) return false;
	const renewal = setInterval(() => {
		void worker
			.query(
				"UPDATE crm.outbox_events SET lease_until=now()+interval '2 minutes' WHERE tenant_id=$1 AND id=$2 AND claimed_by=$3 AND status='claimed' AND lease_until>now()",
				[j.tenant_id, j.id, j.claimed_by],
			)
			.catch(() => console.error("Lease renewal failed"));
	}, 30000);
	let outcome: Parameters<typeof finish>[2] = "done";
	try {
		const row = await tx(
			api,
			j.tenant_id,
			async (db) =>
				(
					await db.query(
						`SELECT t.status,q.payload FROM crm.outbox_events q JOIN crm.tenants t USING(tenant_id) WHERE q.id=$1 AND q.claimed_by=$2 AND q.lease_until>now()`,
						[j.id, j.claimed_by],
					)
				).rows[0],
		);
		if (!row) outcome = "done";
		else if (row.status === "purged") outcome = "resolved";
		else if (
			row.status !== "active" &&
			row.status !== "past_due" &&
			!(
				["suspended", "cancelling"].includes(row.status) &&
				[
					"report.redact",
					"lead.redact",
					"auth.reset",
					"auth.security",
					"billing.checkout",
					"billing.renewal",
					"billing.refresh",
					"billing.event",
					"billing.reconcile",
					"csv.expire",
					"csv.cleanup",
					"csv.export",
				].includes(j.type)
			) &&
			!(row.status === "provisioning" && j.type === "auth.verify")
		)
			outcome = "wait";
		else if (
			j.schema_version !== 1 ||
			j.attempts > j.max_attempts ||
			!row.payload ||
			typeof row.payload !== "object"
		)
			outcome = "invalid";
		else await run(j, row.payload);
	} catch (e) {
		outcome =
			e instanceof Rejection ||
			(e instanceof Error && e.message === "Assignment denied")
				? "invalid"
				: "retry";
	}
	clearInterval(renewal);
	await finish(worker, j, outcome);
	return true;
}
