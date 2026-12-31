import { randomUUID } from "node:crypto";
import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { allowsTenant } from "../authz/index.ts";
import { type Context, check } from "../crm/transaction.ts";
export async function overview({ p, t, db }: Context) {
	check(allowsTenant(p, t, "billing"), "forbidden", 403);
	const {
		rows: [plan],
	} = await db.query(
		`SELECT p.name,s.status,coalesce(s.current_period_end,s.trial_ends_at) ends,s.plan_id,s.current_period_start FROM crm.subscriptions s JOIN crm.plans p ON s.plan_id=p.id WHERE s.tenant_id=$1 ORDER BY (s.status IN ('trialing','active','past_due')) DESC,s.created_at DESC LIMIT 1`,
		[t],
	);
	check(plan, "no_subscription", 404);
	const { rows: limits } = await db.query(
		`SELECT e.key,e.int_value maximum,coalesce(u.value,0) used FROM crm.plan_entitlements e LEFT JOIN crm.usage_counters u ON u.tenant_id=$1 AND u.metric_key=CASE WHEN e.key='contacts_max' THEN 'contacts' WHEN e.key='lead_forms_max' THEN 'lead_forms' ELSE replace(e.key,'_per_month','') END AND u.period_start=CASE WHEN e.key IN ('imports_per_month','exports_per_month') THEN coalesce($3::timestamptz,date_trunc('month',now(),coalesce((SELECT timezone FROM crm.tenant_settings WHERE tenant_id=$1),'UTC'))) ELSE 'epoch' END WHERE e.plan_id=$2 AND e.int_value IS NOT NULL ORDER BY e.key`,
		[t, plan.plan_id, plan.current_period_start],
	);
	const { rows: events } = await db.query(
		"SELECT id,type,received_at FROM crm.billing_events WHERE tenant_id=$1 AND provider NOT LIKE 'internal.%' ORDER BY received_at DESC LIMIT 20",
		[t],
	);
	return {
		status: 200 as const,
		body: {
			name: plan.name,
			status: plan.status,
			ends: plan.ends,
			events,
			limits,
		},
	};
}
export async function expireTrial(api: Database, t: string) {
	await tx(api, t, async (c) => {
		const {
			rows: [sub],
		} = await c.query(
			"UPDATE crm.subscriptions SET status='expired',updated_at=now(),version=version+1 WHERE tenant_id=$1 AND status='trialing' AND trial_ends_at<=now() AND provider_subscription_id IS NULL RETURNING id",
			[t],
		);
		if (!sub) return;
		await c.query("SELECT crm.billing_transition('suspended')");
		await c.query(
			"INSERT INTO crm.audit_events(tenant_id,actor_type,action,entity_type,entity_id,request_id) VALUES($1,'billing','trial.expired','subscription',$2,$3)",
			[t, sub.id, randomUUID()],
		);
	});
}
export { members, setRole } from "./admin.ts";
export { bind, type Provider, receive, routePending } from "./events.ts";
export { approve, checkout, offers, publish, renewal } from "./offers.ts";
export { processCheckout, processRenewal, stripeProvider } from "./stripe.ts";
