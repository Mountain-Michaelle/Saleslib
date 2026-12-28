import { randomUUID } from "node:crypto";
import {
	type Database,
	type TenantQuery,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { enqueue, type Job } from "../daily/queue.ts";

type Notice = { id: string; reference: string; type: string; at: Date };
type Snapshot = {
	reference: string;
	plan: string;
	status: "active" | "past_due" | "cancelled" | "expired" | "trialing";
	start: Date;
	end: Date;
	asOf: Date;
	cancelAt?: Date;
};
export interface Provider {
	name: string;
	resolveIntent?: (intent: string) => Promise<string | undefined>;
	verify: (raw: string, headers: Headers) => Notice;
	fetchSubscription: (reference: string) => Promise<Snapshot>;
}
const routing = (provider: string) => `internal.binding.${provider}`;
// Only called after the server obtains a provider reference during checkout.
export async function bind(
	c: TenantQuery,
	t: string,
	id: string,
	provider: string,
	ref: string,
) {
	const updated = await c.query(
		"UPDATE crm.subscriptions SET provider=$3,provider_subscription_id=$4 WHERE tenant_id=$1 AND id=$2 AND status IN ('trialing','active','past_due','expired') AND (provider_subscription_id IS NULL OR (provider=$3 AND provider_subscription_id=$4)) RETURNING id",
		[t, id, provider, ref],
	);
	if (!updated.rowCount) throw Error("Invalid subscription");
	await c.query(
		"INSERT INTO crm.billing_events(provider,provider_event_id,type,payload,tenant_id,status,processed_at) VALUES($1,$2,'subscription.bound','{}',$3,'processed',now()) ON CONFLICT DO NOTHING",
		[routing(provider), ref, t],
	);
	await enqueue(c, t, "billing.reconcile", `reconcile:${id}`, { id });
}
export async function receive(
	db: Database,
	provider: Provider,
	raw: string,
	headers: Headers,
) {
	const request = randomUUID();
	let n: Notice;
	try {
		n = provider.verify(raw, headers);
		if (!n.id || !n.reference || !Number.isFinite(n.at.getTime()))
			throw Error("Invalid event");
	} catch {
		await db.query(
			"INSERT INTO crm.security_events(type,request_id) VALUES('billing.invalid_signature',$1)",
			[request],
		);
		return 400;
	}
	await db.query(
		"INSERT INTO crm.billing_events(provider,provider_event_id,type,payload) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
		[provider.name, n.id, n.type, { raw, reference: n.reference, at: n.at }],
	);
	await routeEvent(db, provider.name, n.id, n.reference, request);
	return 204;
}
async function routeEvent(
	db: Database,
	name: string,
	id: string,
	reference: string,
	request: string,
) {
	const {
		rows: [event],
	} = await db.query(
		"SELECT e.id,b.tenant_id FROM crm.billing_events e JOIN crm.billing_events b ON b.provider=$3 AND b.provider_event_id=$4 WHERE e.provider=$1 AND e.provider_event_id=$2 AND e.status='received' AND e.tenant_id IS NULL",
		[name, id, routing(name), reference],
	);
	if (!event) return;
	await tx(db, event.tenant_id, async (c) => {
		const routed = await c.query(
			"UPDATE crm.billing_events SET tenant_id=$2,resolved_reference=$3 WHERE id=$1 AND tenant_id IS NULL RETURNING id",
			[event.id, event.tenant_id, reference],
		);
		if (!routed.rowCount) return;
		await c.query(
			"INSERT INTO crm.security_events(type,request_id,details) VALUES('billing.resolve',$1,$2)",
			[request, { event: event.id, resolved: true }],
		);
		await enqueue(c, event.tenant_id, "billing.event", `billing:${event.id}`, {
			id: event.id,
		});
	});
}
// Recover events stored before a checkout binding or interrupted before routing.
export async function routePending(db: Database, provider: Provider) {
	const { rows } = await db.query(
		"SELECT id,provider_event_id,payload->>'reference' ref FROM crm.billing_events WHERE provider=$1 AND status='received' AND tenant_id IS NULL ORDER BY attempts,received_at LIMIT 25",
		[provider.name],
	);
	for (const row of rows) {
		await db.query(
			"UPDATE crm.billing_events SET attempts=attempts+1 WHERE id=$1",
			[row.id],
		);
		const ref = row.ref.startsWith("intent:")
			? await provider.resolveIntent?.(row.ref.slice(7))
			: row.ref;
		if (ref)
			await routeEvent(
				db,
				provider.name,
				row.provider_event_id,
				ref,
				randomUUID(),
			);
	}
}
export async function processPayment(
	db: Database,
	j: Job,
	id: string,
	provider?: Provider,
) {
	if (!provider) throw Error("Billing provider unavailable");
	const t = j.tenant_id,
		scheduled = j.type === "billing.reconcile" || j.type === "billing.refresh";
	const event = scheduled
		? null
		: (
				await db.query(
					"SELECT provider_event_id,payload,resolved_reference FROM crm.billing_events WHERE id=$1 AND provider=$2 AND tenant_id=$3 AND status='received'",
					[id, provider.name, t],
				)
			).rows[0];
	if (!scheduled && !event) return;
	const reference = scheduled
		? await tx(
				db,
				t,
				async (c) =>
					(
						await c.query(
							"SELECT provider_subscription_id FROM crm.subscriptions WHERE id=$1 AND provider=$2",
							[id, provider.name],
						)
					).rows[0]?.provider_subscription_id,
			)
		: event.resolved_reference;
	if (!reference) return;
	const snapshot = await provider.fetchSubscription(reference);
	if (
		snapshot.reference !== reference ||
		!(snapshot.start < snapshot.end) ||
		!Number.isFinite(snapshot.asOf.getTime())
	)
		throw Error("Invalid subscription snapshot");
	await tx(db, t, async (c) => {
		const {
			rows: [sub],
		} = await c.query(
			"SELECT * FROM crm.subscriptions WHERE provider=$1 AND provider_subscription_id=$2 FOR UPDATE",
			[provider.name, reference],
		);
		if (!sub) return;
		const at = scheduled ? snapshot.asOf : new Date(event.payload.at);
		const newer =
			!sub.last_provider_event_at ||
			at > sub.last_provider_event_at ||
			(!scheduled &&
				at.getTime() === sub.last_provider_event_at.getTime() &&
				event.provider_event_id > sub.last_provider_event_id);
		if (sub.status === "cancelled" || sub.status === "expired") {
			const current = await c.query(
				"SELECT 1 FROM crm.subscriptions WHERE id<>$1 AND status IN ('trialing','active','past_due')",
				[sub.id],
			);
			if (current.rowCount) {
				if (!scheduled)
					await c.query(
						"UPDATE crm.billing_events SET status='ignored',processed_at=now() WHERE id=$1 AND tenant_id=$2",
						[id, t],
					);
				return;
			}
		}
		if (newer && snapshot.asOf < at)
			throw Error("Provider state has not caught up");
		if (!scheduled) {
			const marked = await c.query(
				"UPDATE crm.billing_events SET status=$3,processed_at=now(),attempts=attempts+1 WHERE id=$1 AND tenant_id=$2 AND status='received' RETURNING id",
				[id, t, newer ? "processed" : "ignored"],
			);
			if (!marked.rowCount) return;
		}
		if (newer) {
			const changed = await c.query(
				`UPDATE crm.subscriptions s SET status=$2,plan_id=p.id,current_period_start=$3,current_period_end=$4,cancel_at=$5,last_provider_event_at=$6,last_provider_event_id=$7,updated_at=now(),version=s.version+1 FROM crm.plans p WHERE s.id=$1 AND p.code=$8 AND (p.is_active OR p.id=s.plan_id) RETURNING s.id`,
				[
					sub.id,
					snapshot.status,
					snapshot.start,
					snapshot.end,
					snapshot.cancelAt ?? null,
					at,
					event?.provider_event_id ?? j.id,
					snapshot.plan,
				],
			);
			if (!changed.rowCount) throw Error("Unknown billing plan");
			const state = {
				active: "active",
				trialing: "active",
				past_due: "past_due",
				cancelled: "cancelling",
				expired: "suspended",
			}[snapshot.status];
			const grace = Number(process.env.PAYMENT_GRACE_DAYS ?? 7);
			const overdue =
				state === "past_due" &&
				sub.status === "past_due" &&
				Number.isInteger(grace) &&
				grace > 0 &&
				(
					await c.query(
						"SELECT 1 FROM crm.tenants WHERE status='suspended' OR (status='past_due' AND status_changed_at<=now()-make_interval(days=>$1))",
						[grace],
					)
				).rowCount;
			await c.query("SELECT crm.billing_transition($1)", [
				overdue ? "suspended" : state,
			]);
			await c.query(
				"INSERT INTO crm.audit_events(tenant_id,actor_type,action,entity_type,entity_id,request_id) VALUES($1,'billing',$2,'subscription',$3,$4)",
				[t, scheduled ? "billing.reconciled" : "billing.updated", sub.id, j.id],
			);
		}
		if (j.type === "billing.reconcile") {
			const hours = ["past_due", "trialing"].includes(snapshot.status) ? 1 : 24;
			await enqueue(
				c,
				t,
				"billing.reconcile",
				`reconcile:${j.id}`,
				{ id },
				new Date(Date.now() + hours * 3600000),
			);
		}
	});
}
