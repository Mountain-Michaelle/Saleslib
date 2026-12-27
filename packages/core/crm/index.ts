import { contactPage } from "@saleslib/contracts/v1/contacts";
import type { session } from "@saleslib/contracts/v1/identity";
import type { TenantQuery } from "@saleslib/db/gateway";
import { visibility } from "../authz/index.ts";

// Called inside the authenticated tenant transaction. Query count is independent of page size.
export async function listContacts(
	c: TenantQuery,
	who: ReturnType<typeof session.parse>,
	cursor: string | undefined,
	limit: number,
) {
	const { rows: teams } = await c.query<{ team_id: string }>(
		`SELECT m.team_id FROM crm.team_members m
 JOIN crm.teams t ON t.tenant_id=m.tenant_id AND t.id=m.team_id
 WHERE m.membership_id=$1 AND t.deleted_at IS NULL`,
		[who.membership_id],
	);
	const filter = visibility(
		{
			tenantId: who.tenant_id,
			tenantStatus: "active",
			membershipStatus: "active",
			membershipId: who.membership_id,
			role: who.role,
			teamIds: teams.map((t) => t.team_id),
		},
		who.tenant_id,
		"read",
		"contact",
	);
	if (filter.scope === "none") return { items: [], next_cursor: null };
	const values: unknown[] = [who.tenant_id, limit + 1];
	const where = ["c.tenant_id=$1", "c.deleted_at IS NULL"];
	if (filter.scope === "own")
		where.push(`c.owner_id=$${values.push(filter.membershipId)}`);
	if (filter.scope === "team")
		where.push(
			`EXISTS (SELECT FROM crm.team_members m WHERE m.tenant_id=c.tenant_id AND m.membership_id=c.owner_id AND m.team_id=ANY($${values.push(filter.teamIds)}::uuid[]))`,
		);
	if (cursor) where.push(`c.id>$${values.push(cursor)}`);
	const { rows } = await c.query(
		`SELECT c.id,c.first_name,c.last_name,c.email,c.lifecycle_status FROM crm.contacts c
WHERE ${where.join(" AND ")} ORDER BY c.id LIMIT $2`,
		values,
	);
	return contactPage.parse({
		items: rows.slice(0, limit),
		next_cursor: rows.length > limit ? rows[limit - 1].id : null,
	});
}
