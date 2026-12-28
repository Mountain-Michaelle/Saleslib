import { accountPage } from "@saleslib/contracts/v1/accounts";
import { activitiesPage } from "@saleslib/contracts/v1/activities";
import { contactPage } from "@saleslib/contracts/v1/contacts";
import { dealPage } from "@saleslib/contracts/v1/deals";
import type { session } from "@saleslib/contracts/v1/identity";
import { tasksPage } from "@saleslib/contracts/v1/tasks";
import type { TenantQuery } from "@saleslib/db/gateway";
import { recordPredicate } from "../authz/index.ts";

const records = {
	tasks: {
		entity: "task",
		schema: tasksPage,
		columns: `c.id,c.title,c.priority,c.status,c.assignee_id,to_char(c.due_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS due_at`,
	},
	activities: {
		entity: "activity",
		schema: activitiesPage,
		columns: `c.id,c.subject,c.type,c.status,to_char(c.timeline_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timeline_at`,
	},
	contacts: {
		entity: "contact",
		schema: contactPage,
		columns: "c.id,c.first_name,c.last_name,c.email,c.lifecycle_status",
	},
	accounts: {
		entity: "account",
		schema: accountPage,
		columns: "c.id,c.name,c.domain,c.industry,c.phone_e164",
	},
	deals: {
		entity: "deal",
		schema: dealPage,
		columns: `c.id,c.title,c.pipeline_id,c.stage_id,to_char(c.expected_close_date,'YYYY-MM-DD') AS expected_close_date,
 CASE WHEN c.amount_minor IS NOT NULL THEN json_build_object('amount_minor',c.amount_minor::text,'currency',c.currency) END AS amount`,
	},
} as const;
export type Collection = keyof typeof records;
// Called inside the authenticated tenant transaction. Query count is independent of page size.
export async function listRecords(
	c: TenantQuery,
	who: ReturnType<typeof session.parse>,
	cursor: string | undefined,
	limit: number,
	collection: Collection,
	id?: string,
	status?: string,
	pipeline?: string,
	overdue = false,
	q = "",
	state: string | null = null,
) {
	if (!Object.hasOwn(records, collection)) throw Error("Unknown collection");
	const spec = records[collection];
	const { rows: teams } = await c.query<{ team_id: string }>(
		`SELECT m.team_id FROM crm.team_members m
 JOIN crm.teams t ON t.tenant_id=m.tenant_id AND t.id=m.team_id
 WHERE m.membership_id=$1 AND t.deleted_at IS NULL`,
		[who.membership_id],
	);
	const values: unknown[] = [who.tenant_id, limit + 1];
	const predicate = recordPredicate(
		{
			tenantId: who.tenant_id,
			tenantStatus: "active",
			membershipStatus: "active",
			membershipId: who.membership_id,
			role: who.role,
			teamIds: teams.map((t) => t.team_id),
		},
		who.tenant_id,
		spec.entity,
		values,
	);
	if (predicate === "FALSE") return { items: [], next_cursor: null };
	const where = ["c.tenant_id=$1", "c.deleted_at IS NULL", predicate];
	if (collection === "deals" && pipeline)
		where.push(`c.pipeline_id=$${values.push(pipeline)}`);
	if (collection === "contacts" && status)
		where.push(`c.lifecycle_status=$${values.push(status)}`);
	if (collection === "tasks" && overdue)
		where.push("c.status='open' AND c.due_at<now()");
	if (state && (collection === "activities" || collection === "tasks"))
		where.push(`c.status=$${values.push(state)}`);
	if (q) {
		const fields = {
			contacts: ["search_name", "email", "phone_e164"],
			accounts: ["name", "domain"],
			deals: ["title"],
			tasks: ["title"],
			activities: ["subject"],
		}[collection];
		const param = values.push(`%${q.replace(/[!%_]/g, "!$&")}%`);
		where.push(
			`(${fields.map((field) => `c.${field} ILIKE $${param} ESCAPE '!'`).join(" OR ")})`,
		);
	}
	if (id) where.push(`c.id=$${values.push(id)}`);
	if (cursor) where.push(`c.id>$${values.push(cursor)}`);
	const { rows } = await c.query(
		`SELECT ${spec.columns} FROM crm.${collection} c
WHERE ${where.join(" AND ")} ORDER BY c.id LIMIT $2`,
		values,
	);
	return spec.schema.parse({
		items: rows.slice(0, limit),
		next_cursor: rows.length > limit ? rows[limit - 1].id : null,
	});
}
export { requireTaskDestination, taskMoveOffer } from "./assignment.ts";
export { details, reference, referenceNames } from "./details.ts";
export { type Context, context, Rejection } from "./transaction.ts";
export { mutate, samples } from "./write.ts";
