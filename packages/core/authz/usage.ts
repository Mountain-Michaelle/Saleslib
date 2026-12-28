import type { TenantQuery } from "@saleslib/db/gateway";

// Only call after authorization and a real state transition. Throwing aborts the
// caller's transaction, including the record change and any audit rows.
export async function changeUsage(
	c: TenantQuery,
	tenant: string,
	metric: "seats" | "contacts",
	delta: 1 | -1,
) {
	if (!["seats", "contacts"].includes(metric) || (delta !== 1 && delta !== -1))
		throw Error("Invalid usage change");
	if (metric === "seats")
		await c.query(
			"SELECT tenant_id FROM crm.usage_counters WHERE tenant_id=$1 AND metric_key='seats' FOR UPDATE",
			[tenant],
		);
	const result = await c.query(
		`UPDATE crm.usage_counters AS u
SET value=u.value+$3::bigint,updated_at=now()
WHERE u.tenant_id=$1 AND u.metric_key=$2 AND
 (($3=-1 AND u.value>0) OR ($3=1 AND u.value<(
  SELECT e.int_value FROM crm.subscriptions s
  JOIN crm.plan_entitlements e ON e.plan_id=s.plan_id
  WHERE s.tenant_id=u.tenant_id AND s.status IN ('trialing','active','past_due') AND e.key=$4
 ))) RETURNING value`,
		[tenant, metric, delta, metric === "contacts" ? "contacts_max" : "seats"],
	);
	if (result.rowCount !== 1) throw Error("Usage change denied");
}
