import {
	type Action,
	fields,
	overview,
	type Resource,
	references,
} from "@saleslib/contracts/v1/crm";
import { allowsTenant, recordPredicate, visibility } from "../authz/index.ts";
import { type Context, check, entities } from "./transaction.ts";
export type Row = Record<string, unknown>;
export function table(name: Resource) {
	return name.replace("-", "_");
}
export function owned(n: Resource) {
	return n === "contacts" || n === "accounts" || n === "deals";
}
export function soft(n: Resource) {
	return !["lead-sources", "pipeline-stages", "tenant-settings"].includes(n);
}
export function policy(ctx: Context, n: Resource, action: Action, r: Row = {}) {
	const { p, t, m } = ctx;
	const tenant = (key: Parameters<typeof allowsTenant>[2]) =>
		allowsTenant(p, t, key);
	if (n === "tenant-settings") return action === "update" && tenant("settings");
	if (
		n === "pipelines" ||
		n === "pipeline-stages" ||
		n === "tags" ||
		n === "lead-sources"
	) {
		return (
			(action === "create" ||
				action === "update" ||
				(action === "delete" && n !== "lead-sources") ||
				(action === "restore" && soft(n))) &&
			tenant(
				n === "tags" ? "tags" : n === "lead-sources" ? "tags" : "pipelines",
			)
		);
	}
	if (action === "create") return tenant("create");
	const creator = n === "tasks" && r.created_by === m;
	if (action === "cancel" && creator) return true;
	if (action === "assign" && creator) return true;
	const entity =
		n === "accounts"
			? "account"
			: n === "contacts"
				? "contact"
				: n === "deals"
					? "deal"
					: n === "tasks"
						? "task"
						: "activity";
	const scope = visibility(
		p,
		t,
		action === "delete" || action === "restore"
			? "delete"
			: action === "assign"
				? "reassign"
				: "edit",
		entity,
	);
	if (scope.scope === "none") return false;
	if (n === "tasks" && scope.scope === "own" && r.assignee_id !== m)
		return false;
	if (n === "tasks" && scope.scope === "team" && !r.in_team) return false;
	switch (action) {
		case "tag":
		case "untag":
			return owned(n);
		case "assign":
			return owned(n) || n === "tasks";
		case "move-stage":
			return n === "deals";
		case "convert":
			return (
				n === "contacts" &&
				r.lifecycle_status !== "converted" &&
				tenant("create")
			);
		case "consent":
			return n === "contacts";
		case "reopen":
			return n === "tasks" && r.status !== "open";
		case "complete":
		case "cancel":
			return n === "tasks"
				? r.status === "open"
				: n === "activities" && r.status === "planned";
		default:
			return true;
	}
}
export function predicate(ctx: Context, n: Resource, args: unknown[]) {
	switch (n) {
		case "accounts":
		case "contacts":
		case "deals":
		case "activities":
		case "tasks":
			return recordPredicate(ctx.p, ctx.t, entities[n], args);
		default:
			return "TRUE";
	}
}
const extra: Record<string, string> = {
	contacts: "c.owner_id,c.team_id,c.consent_marketing",
	accounts: "c.owner_id,c.team_id",
	deals:
		"c.owner_id,c.team_id,c.pipeline_id,c.stage_id,to_char(c.expected_close_date,'YYYY-MM-DD') expected_close_date,c.amount_minor::text,c.currency",
	tasks: "c.assignee_id,c.created_by,c.status,c.reminder_sent_at",
	activities: "c.status",
	"pipeline-stages": "c.pipeline_id,c.probability::float8",
};
export async function get(
	ctx: Context,
	n: Resource,
	id: string,
	lock = false,
	deleted = false,
) {
	const args: unknown[] = [ctx.t, id],
		scope = predicate(ctx, n, args);
	const key = n === "tenant-settings" ? "tenant_id" : "id";
	const select = Object.keys(fields[n])
		.filter(
			(k) =>
				k !== "amount" && k !== "expected_close_date" && k !== "probability",
		)
		.map((k) => `c.${k}`);
	if (extra[n]) select.push(extra[n]);
	if (n === "tasks")
		select.push(
			`EXISTS(SELECT FROM crm.team_members tm WHERE tm.tenant_id=c.tenant_id AND tm.membership_id=c.assignee_id AND tm.team_id=ANY($${args.push(ctx.p.teamIds)}::uuid[])) in_team`,
		);
	const {
		rows: [row],
	} = await ctx.db.query(
		`SELECT c.${key} id,c.version,${select.join(",")} FROM crm.${table(n)} c WHERE c.tenant_id=$1 AND c.${key}=$2 AND ${scope}
 ${soft(n) ? (deleted ? "AND c.deleted_at>now()-interval '30 days'" : "AND c.deleted_at IS NULL") : ""} ${lock ? "FOR UPDATE OF c" : ""}`,
		args,
	);
	check(row, "not_found", 404);
	return row;
}
export async function details(ctx: Context, n: Resource, id: string) {
	const r = await get(ctx, n, id),
		entity = entities[n];
	const permissions = (
		[
			"update",
			"delete",
			"assign",
			"convert",
			"complete",
			"cancel",
			"reopen",
			"tag",
			"untag",
			"move-stage",
			"consent",
		] as const
	).filter((a) => policy(ctx, n, a, r));
	const { db, t } = ctx;
	const related = async (name: "tasks" | "activities") => {
		const args: unknown[] = [t, id],
			scope = predicate(ctx, name, args);
		return (
			await db.query(
				`SELECT c.id,c.status,${name === "activities" ? "c.type,c.subject,c.timeline_at" : "c.title,c.due_at"} FROM crm.${name} c WHERE c.tenant_id=$1 AND c.${entity}_id=$2 AND c.deleted_at IS NULL AND ${scope} ORDER BY ${name === "activities" ? "timeline_at" : "due_at"} DESC NULLS LAST,c.id LIMIT 50`,
				args,
			)
		).rows;
	};
	const linked = async (name: "contacts" | "deals") => {
		const args: unknown[] = [t, id],
			scope = predicate(ctx, name, args);
		const cols =
			name === "contacts"
				? "c.first_name,c.last_name,c.email,c.phone_e164,c.lifecycle_status status"
				: "c.title";
		return (
			await db.query(
				`SELECT c.id,${cols} FROM crm.${name} c WHERE c.tenant_id=$1 AND c.${entity}_id=$2 AND c.deleted_at IS NULL AND ${scope} ORDER BY c.id DESC LIMIT 50`,
				args,
			)
		).rows;
	};
	const history =
		n === "deals"
			? (
					await db.query(
						"SELECT h.changed_at,h.deal_version,s.name FROM crm.deal_stage_history h JOIN crm.pipeline_stages s ON s.id=h.to_stage_id AND s.tenant_id=h.tenant_id WHERE h.tenant_id=$1 AND h.deal_id=$2 ORDER BY h.deal_version DESC LIMIT 50",
						[t, id],
					)
				).rows
			: [];
	const tags = owned(n)
		? (
				await db.query(
					`SELECT t.id,t.name FROM crm.tags t JOIN crm.${entity}_tags l ON l.tag_id=t.id AND l.tenant_id=t.tenant_id WHERE t.tenant_id=$1 AND l.${entity}_id=$2 AND t.deleted_at IS NULL`,
					[t, id],
				)
			).rows
		: [];
	// Never disclose the IDs of hidden parents.
	for (const parent of ["account", "contact", "deal"] as const) {
		const key = `${parent}_id`;
		if (!r[key]) continue;
		const args = [t, r[key]],
			scope = predicate(ctx, `${parent}s`, args);
		if (
			!(
				await db.query(
					`SELECT 1 FROM crm.${parent}s c WHERE c.tenant_id=$1 AND c.id=$2 AND c.deleted_at IS NULL AND ${scope}`,
					args,
				)
			).rowCount
		)
			delete r[key];
	}
	delete r.in_team;
	if (n === "tenant-settings") {
		r.labels = JSON.stringify(r.labels);
		r.business_hours = JSON.stringify(r.business_hours);
	}
	return overview.parse(
		JSON.parse(
			JSON.stringify({
				record: r,
				permissions,
				history,
				tags,
				contacts: n === "accounts" ? await linked("contacts") : [],
				deals:
					n === "contacts" || n === "accounts" ? await linked("deals") : [],
				timeline: owned(n) ? await related("activities") : [],
				tasks: owned(n) ? await related("tasks") : [],
			}),
		),
	);
}
const referenceSql = {
	pipelines:
		"SELECT id,name,is_default,version FROM crm.pipelines WHERE deleted_at IS NULL",
	"pipeline-stages":
		"SELECT s.id,s.pipeline_id,s.name,s.position,s.probability::float8,s.kind,s.version FROM crm.pipeline_stages s JOIN crm.pipelines p ON s.pipeline_id=p.id AND s.tenant_id=p.tenant_id WHERE p.deleted_at IS NULL",
	"lead-sources": "SELECT id,name,kind,is_active,version FROM crm.lead_sources",
	tags: "SELECT id,name,color,version FROM crm.tags WHERE deleted_at IS NULL",
	members:
		"SELECT m.id,u.email AS name FROM crm.memberships m JOIN crm.users u ON u.id=m.user_id WHERE m.status='active' AND u.status='active' AND u.email_verified_at IS NOT NULL",
	teams: "SELECT id,name FROM crm.teams WHERE deleted_at IS NULL",
	"tenant-settings":
		"SELECT tenant_id id,timezone,locale,default_currency,version FROM crm.tenant_settings",
	currencies: "SELECT code AS id,name,minor_unit_digits FROM crm.currencies",
};
export type Reference = keyof typeof referenceSql;
export const referenceNames = Object.keys(referenceSql) as Reference[];
export async function reference(
	ctx: Context,
	n: Reference,
	cursor?: string,
	limit = 50,
) {
	if (n === "members")
		check(allowsTenant(ctx.p, ctx.t, "create"), "forbidden", 403);
	const { rows } = await ctx.db.query(
		`SELECT * FROM (${referenceSql[n]}) r WHERE ($1::text IS NULL OR r.id::text>$1) ORDER BY r.id::text LIMIT $2`,
		[cursor ?? null, limit + 1],
	);
	return references.parse({
		items: rows.slice(0, limit),
		next_cursor: rows.length > limit ? rows[limit - 1].id : null,
	});
}
