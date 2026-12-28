import type { TenantQuery } from "@saleslib/db/gateway";
import { type Principal, recordPredicate, visibility } from "../authz/index.ts";

type Parent = "account" | "contact" | "deal";
const parents = ["account", "contact", "deal"] as const;
type Links = Partial<Record<`${Parent}_id`, string | null>>;

// Resolve the destination inside the tenant transaction, never from a request role.
export async function destination(
	c: TenantQuery,
	tenant: string,
	id: string,
): Promise<Principal> {
	const {
		rows: [m],
	} = await c.query(
		`SELECT m.role,ARRAY(
 SELECT tm.team_id FROM crm.team_members tm JOIN crm.teams t ON t.tenant_id=tm.tenant_id AND t.id=tm.team_id
 WHERE tm.tenant_id=m.tenant_id AND tm.membership_id=m.id AND t.deleted_at IS NULL) AS teams
 FROM crm.memberships m JOIN crm.users u ON u.id=m.user_id JOIN crm.tenants t ON t.tenant_id=m.tenant_id
 WHERE m.tenant_id=$1 AND m.id=$2 AND m.status='active' AND t.status IN ('active','past_due','suspended','cancelling') AND u.status='active' AND u.email_verified_at IS NOT NULL`,
		[tenant, id],
	);
	if (!m) throw Error("Assignment denied");
	return {
		tenantId: tenant,
		tenantStatus: "active",
		membershipId: id,
		membershipStatus: "active",
		role: m.role,
		teamIds: m.teams,
	};
}
function visibleParent(
	p: Principal,
	entity: Parent,
	ref: string,
	values: unknown[],
) {
	const scope = recordPredicate(p, p.tenantId, entity, values);
	return `EXISTS (SELECT FROM crm.${entity}s c WHERE c.tenant_id=$1 AND c.id=${ref} AND c.deleted_at IS NULL AND ${scope})`;
}
export async function requireTaskDestination(
	c: TenantQuery,
	tenant: string,
	id: string,
	links: Links,
) {
	const p = await destination(c, tenant, id);
	const args: unknown[] = [tenant];
	const conditions = parents.flatMap((entity) => {
		const value = links[`${entity}_id`];
		return value == null
			? []
			: [visibleParent(p, entity, `$${args.push(value)}`, args)];
	});
	if (
		conditions.length &&
		!(await c.query(`SELECT 1 WHERE ${conditions.join(" AND ")}`, args))
			.rowCount
	)
		throw Error("Assignment denied");
}

// Called after changing the record owner, before commit. Return an offer only,
// leaving tasks untouched until accepted and revalidated.
export async function eligibleTasks(
	c: TenantQuery,
	tenant: string,
	actorId: string,
	entity: Parent,
	recordId: string,
	newOwner: string,
) {
	if (!parents.includes(entity)) throw Error("Assignment denied");
	const actor = await destination(c, tenant, actorId);
	const scope = visibility(actor, actor.tenantId, "reassign", entity);
	if (scope.scope === "none") throw Error("Assignment denied");
	const target = await destination(c, actor.tenantId, newOwner);
	const values: unknown[] = [
		actor.tenantId,
		recordId,
		newOwner,
		actor.membershipId,
	];
	const rules = parents.map(
		(link) =>
			`(task.${link}_id IS NULL OR ${visibleParent(target, link, `task.${link}_id`, values)})`,
	);
	if (scope.scope === "team")
		rules.push(
			`(task.created_by=$4 OR EXISTS (SELECT FROM crm.team_members m WHERE m.tenant_id=$1 AND m.membership_id=task.assignee_id AND m.team_id=ANY($${values.push(scope.teamIds)}::uuid[])))`,
		);
	const { rows } = await c.query<{ id: string; version: number }>(
		`SELECT task.id,task.version FROM crm.tasks task
 JOIN crm.${entity}s parent ON parent.tenant_id=task.tenant_id AND parent.id=task.${entity}_id
 JOIN crm.memberships actor ON actor.tenant_id=task.tenant_id AND actor.id=$4 AND actor.status='active'
 WHERE task.tenant_id=$1 AND parent.id=$2 AND parent.owner_id=$3 AND task.assignee_id<>$3
 AND task.status='open' AND task.deleted_at IS NULL AND ${rules.join(" AND ")}`,
		values,
	);
	return rows;
}
export async function taskMoveOffer(...args: Parameters<typeof eligibleTasks>) {
	const rows = await eligibleTasks(...args);
	return rows.length ? { assignee_id: args[5], open_tasks: rows.length } : null;
}
