import { randomUUIDv7 } from "node:crypto";
import {
	type Action,
	commandSchema,
	type Resource,
} from "@saleslib/contracts/v1/crm";
import { allowsTenant, changeUsage } from "../authz/index.ts";
import {
	destination,
	eligibleTasks,
	requireTaskDestination,
} from "./assignment.ts";
import { get, owned, policy, predicate, type Row, table } from "./details.ts";
import {
	type Changed,
	type Context,
	check,
	entities,
	events,
	once,
	type Result,
} from "./transaction.ts";

const exists = async (ctx: Context, sql: string, values: unknown[]) =>
	!!(await ctx.db.query(sql, values)).rowCount;
async function parents(ctx: Context, patch: Row) {
	for (const entity of ["account", "contact", "deal"] as const) {
		const id = patch[`${entity}_id`];
		if (id) await get(ctx, `${entity}s`, String(id));
	}
	if (patch.source_id)
		check(
			await exists(
				ctx,
				"SELECT FROM crm.lead_sources WHERE tenant_id=$1 AND id=$2 AND is_active",
				[ctx.t, patch.source_id],
			),
			"invalid_source",
		);
}
async function save(
	ctx: Context,
	name: Resource,
	id: string,
	previous: number | undefined,
	patch: Row,
) {
	const { db, t, m } = ctx;
	const target = table(name),
		key = name === "tenant-settings" ? "tenant_id" : "id";
	const returning = `${key} id,version${owned(name) ? ",owner_id,team_id" : name === "tasks" ? ",assignee_id" : ""}`;
	if (!previous) {
		const data = { ...patch, id, tenant_id: t, created_by: m, updated_by: m };
		const cols = Object.keys(data);
		const {
			rows: [row],
		} = await db.query<Changed>(
			`INSERT INTO crm.${target}(${cols.join(",")}) VALUES(${cols.map((_, i) => `$${i + 1}`)}) RETURNING ${returning}`,
			Object.values(data),
		);
		return row;
	}
	const data = { ...patch, updated_by: m };
	const sets = Object.keys(data).map((k, i) => `${k}=$${i + 4}`);
	const {
		rows: [row],
	} = await db.query<Changed>(
		`UPDATE crm.${target} SET ${sets.join(",")},version=version+1,updated_at=now() WHERE tenant_id=$1 AND ${key}=$2 AND version=$3 RETURNING ${returning}`,
		[t, id, previous, ...Object.values(data)],
	);
	check(row, "version_conflict", 409);
	return row;
}

async function moveStage(ctx: Context, patch: Row, prior: Row) {
	const {
		rows: [stage],
	} = await ctx.db.query(
		`SELECT s.kind FROM crm.pipeline_stages s JOIN crm.pipelines p ON p.tenant_id=s.tenant_id AND p.id=s.pipeline_id WHERE s.tenant_id=$1 AND s.pipeline_id=$2 AND s.id=$3 AND p.deleted_at IS NULL FOR SHARE OF s,p`,
		[ctx.t, patch.pipeline_id, patch.stage_id],
	);
	check(stage, "invalid_stage");
	check(prior.stage_id !== patch.stage_id, "unchanged_stage");
	patch.stage_changed_at = new Date();
	patch.closed_at = stage.kind === "open" ? null : new Date();
	if (stage.kind !== "lost") patch.lost_reason = null;
}
async function assignment(
	ctx: Context,
	n: "accounts" | "contacts" | "deals",
	id: string,
	old: Row,
	input: Row,
	result: Result,
) {
	const { t, m, db } = ctx,
		entity = entities[n];
	await destination(db, t, String(input.owner_id));
	if (input.team_id)
		check(
			await exists(
				ctx,
				"SELECT FROM crm.teams WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL",
				[t, input.team_id],
			),
		);
	const team = input.team_id === undefined ? old.team_id : input.team_id;
	check(
		input.owner_id !== old.owner_id || team !== old.team_id,
		"unchanged_assignment",
	);
	await db.query(
		`INSERT INTO crm.record_assignment_history(tenant_id,${entity}_id,previous_owner_id,new_owner_id,previous_team_id,new_team_id,changed_by,changed_at,request_id) VALUES($1,$2,$3,$4,$5,$6,$7,now(),$8)`,
		[t, id, old.owner_id, input.owner_id, old.team_id, team, m, ctx.requestId],
	);
	if (input.owner_id === old.owner_id) return;
	const target = String(input.owner_id);
	const eligible = await eligibleTasks(db, t, m, entity, id, target);
	if (!eligible.length) return;
	if (!input.move_open_tasks) {
		result.offer = { assignee_id: target, open_tasks: eligible.length };
		return;
	}
	const { rows } = await db.query<Changed>(
		`UPDATE crm.tasks task SET assignee_id=$1,assigned_at=now(),version=task.version+1,updated_at=now(),updated_by=$2 FROM jsonb_to_recordset($3::jsonb) x(id uuid,version int) WHERE task.tenant_id=$4 AND task.id=x.id AND task.version=x.version AND task.status='open' AND task.deleted_at IS NULL RETURNING task.id,task.version,task.assignee_id`,
		[target, m, JSON.stringify(eligible), t],
	);
	check(rows.length === eligible.length, "version_conflict", 409);
	await events(ctx, "tasks", "assigned", rows);
	result.moved_tasks = rows.length;
}
const verbs = {
	create: "created",
	update: "updated",
	delete: "deleted",
	restore: "restored",
	assign: "assigned",
	"move-stage": "moved",
	convert: "converted",
	cancel: "cancelled",
	complete: "completed",
	reopen: "reopened",
	tag: "tagged",
	untag: "untagged",
	consent: "consent_changed",
};
async function apply(
	ctx: Context,
	n: Resource,
	id: string,
	a: Action,
	input: Row,
): Promise<Result> {
	const { t, m, db, requestId } = ctx;
	const creating = a === "create";
	const old = creating ? {} : await get(ctx, n, id, true, a === "restore");
	check(policy(ctx, n, a, old), "forbidden", 403);
	if (!creating) check(old.version === input.version, "version_conflict", 409);
	const { version, ...data } = input;
	const now = new Date();
	let patch: Row = creating || a === "update" ? { ...data } : {};
	const result: Result = { id, version: 1 };
	if (a === "update") check(Object.keys(patch).length, "empty_change");
	if (creating && owned(n)) patch.owner_id = m;
	if (a === "delete") {
		if (n === "accounts")
			check(
				!(await exists(
					ctx,
					"SELECT FROM crm.deals WHERE tenant_id=$1 AND account_id=$2 AND closed_at IS NULL AND deleted_at IS NULL",
					[t, id],
				)),
				"open_deals",
				409,
			);
		if (n === "pipelines")
			check(
				!(await exists(
					ctx,
					"SELECT FROM crm.deals WHERE tenant_id=$1 AND pipeline_id=$2",
					[t, id],
				)),
				"pipeline_in_use",
				409,
			);
		if (n === "pipeline-stages") {
			await db.query(
				"DELETE FROM crm.pipeline_stages WHERE tenant_id=$1 AND id=$2 AND version=$3",
				[t, id, version],
			);
			result.version = Number(version) + 1;
			await events(ctx, n, verbs[a], [result]);
			return result;
		}
		patch = { deleted_by: m, deleted_at: now };
	}
	if (a === "restore") patch = { deleted_by: null, deleted_at: null };
	if (a === "assign")
		patch =
			n === "tasks"
				? { assignee_id: data.assignee_id, assigned_at: now }
				: {
						owner_id: data.owner_id,
						...(data.team_id === undefined ? {} : { team_id: data.team_id }),
					};
	if (a === "tag" || a === "untag") {
		const entity = entities[n];
		await get(ctx, "tags", String(data.tag_id));
		const changed = await db.query(
			a === "tag"
				? `INSERT INTO crm.${entity}_tags(tenant_id,tag_id,${entity}_id) VALUES($1,$2,$3)`
				: `DELETE FROM crm.${entity}_tags WHERE tenant_id=$1 AND tag_id=$2 AND ${entity}_id=$3`,
			[t, data.tag_id, id],
		);
		check(changed.rowCount, "not_found", 404);
	}
	if (a === "consent") {
		await db.query(
			"INSERT INTO crm.contact_consent_events(tenant_id,contact_id,purpose,action,consent_text_version,source,captured_at,captured_by,request_id) VALUES($1,$2,$3,$4,$5,'manual',now(),$6,$7)",
			[
				t,
				id,
				data.purpose,
				data.action,
				data.consent_text_version,
				m,
				requestId,
			],
		);
		if (data.purpose === "marketing_email")
			patch =
				data.action === "granted"
					? {
							consent_marketing: true,
							consent_at: now,
							unsubscribed_at: null,
							consent_text: data.consent_text_version,
						}
					: { consent_marketing: false, unsubscribed_at: now };
	}
	if (a === "convert") {
		const { account_name, account_id, ...deal } = data;
		check(!account_name || !account_id);
		const account = account_name
			? (
					await apply(ctx, "accounts", randomUUIDv7(), "create", {
						name: account_name,
					})
				).id
			: (account_id ?? old.account_id);
		check(!old.account_id || account === old.account_id, "account_mismatch");
		if (account) await get(ctx, "accounts", String(account));
		patch = { lifecycle_status: "converted", account_id: account };
		await save(ctx, n, id, Number(version), patch);
		result.version = Number(version) + 1;
		result.deal_id = (
			await apply(ctx, "deals", randomUUIDv7(), "create", {
				...deal,
				account_id: account,
				contact_id: id,
			})
		).id;
		await events(ctx, n, verbs[a], [
			{ ...result, owner_id: old.owner_id, team_id: old.team_id },
		]);
		return result;
	}
	if (creating || a === "update") {
		await parents(ctx, patch);
		if (
			n === "accounts" ||
			n === "pipelines" ||
			n === "tags" ||
			n === "lead-sources" ||
			n === "pipeline-stages"
		)
			check(patch.name ?? old.name, "name_required");
		if (n === "deals" || n === "tasks")
			check(patch.title ?? old.title, "title_required");
		if (n === "pipelines" && creating) patch.is_default ??= false;
		if (n === "lead-sources" && creating) {
			patch.is_active ??= true;
			check(patch.kind);
		}
		if (n === "pipeline-stages") {
			if (creating) {
				check(
					patch.pipeline_id &&
						patch.kind &&
						patch.position !== undefined &&
						patch.probability !== undefined,
				);
				await get(ctx, "pipelines", String(patch.pipeline_id), true);
			}
			if (!creating && patch.kind && patch.kind !== old.kind)
				check(
					!(await exists(
						ctx,
						"SELECT FROM crm.deals WHERE tenant_id=$1 AND stage_id=$2",
						[t, id],
					)),
					"stage_in_use",
					409,
				);
		}
		if (n === "tenant-settings") {
			if (patch.timezone)
				check(
					await exists(ctx, "SELECT FROM pg_timezone_names WHERE name=$1", [
						patch.timezone,
					]),
					"invalid_timezone",
				);
			if (patch.locale)
				check(Intl.getCanonicalLocales(String(patch.locale)).length);
		}
	}
	if (n === "contacts") {
		if (creating || a === "update") {
			if (old?.lifecycle_status === "converted")
				check(!patch.lifecycle_status, "already_converted");
			if (creating) patch.lifecycle_status ??= "new";
			const merged = { ...old, ...patch };
			check(
				merged.first_name ||
					merged.last_name ||
					merged.email ||
					merged.phone_e164 ||
					merged.whatsapp_e164,
				"contact_identity_required",
			);
			if (patch.email || patch.phone_e164) {
				const args: unknown[] = [t, id, merged.email, merged.phone_e164];
				const scope = predicate(ctx, n, args);
				result.duplicate = await exists(
					ctx,
					`SELECT 1 FROM crm.contacts c WHERE c.tenant_id=$1 AND c.id<>$2 AND c.deleted_at IS NULL AND (lower(c.email)=lower($3) OR c.phone_e164=$4) AND ${scope}`,
					args,
				);
			}
		}
		if (creating || a === "restore" || a === "delete")
			await changeUsage(db, t, "contacts", a === "delete" ? -1 : 1);
	}
	if (n === "deals") {
		if (a === "move-stage") patch = data;
		if (creating || a === "move-stage") await moveStage(ctx, patch, old);
		if ("amount" in patch) {
			const amount = patch.amount as {
				currency: string;
				amount_minor: string;
			} | null;
			patch.currency = amount?.currency ?? null;
			patch.amount_minor = amount?.amount_minor ?? null;
			delete patch.amount;
		}
	}
	if (n === "tasks") {
		if (creating) {
			patch.assignee_id ??= m;
			patch.status = "open";
			patch.source = "user";
			patch.priority ??= "normal";
			patch.assigned_at = now;
		}
		if (a === "complete")
			patch = { status: "done", completed_by: m, completed_at: now };
		if (a === "cancel") {
			check(old.status === "open");
			patch = { status: "cancelled", cancelled_by: m, cancelled_at: now };
		}
		if (a === "reopen")
			patch = {
				status: "open",
				completed_by: null,
				completed_at: null,
				cancelled_by: null,
				cancelled_at: null,
			};
		const merged = { ...old, ...patch };
		if (
			"remind_at" in patch &&
			new Date(String(old.remind_at)).getTime() !==
				new Date(String(patch.remind_at)).getTime()
		)
			patch.reminder_sent_at = null;
		if (
			creating ||
			a === "update" ||
			a === "assign" ||
			a === "restore" ||
			a === "reopen"
		)
			await requireTaskDestination(db, t, String(merged.assignee_id), merged);
	}
	if (n === "activities" && a !== "delete") {
		if (creating) {
			patch.status ??= "completed";
			patch.direction ??= "none";
			patch.source = "user";
		}
		if (a === "complete") patch = { status: "completed", completed_at: now };
		if (a === "cancel") patch = { status: "cancelled" };
		const merged = { ...old, ...patch };
		check(
			merged.type && (merged.account_id || merged.contact_id || merged.deal_id),
			"activity_link_required",
		);
		if (creating && merged.status === "completed") patch.completed_at ??= now;
		if (merged.status === "planned")
			check(
				!merged.completed_at &&
					Date.parse(String(merged.scheduled_at)) > Date.now(),
				"future_time_required",
			);
		if (merged.status === "completed")
			check(
				Date.parse(String(patch.completed_at ?? merged.completed_at)) <=
					Date.now(),
				"invalid_completion_time",
			);
		if (creating || a === "update" || a === "restore")
			await parents(ctx, merged);
	}
	const row = await save(ctx, n, id, old.version, patch);
	result.version = row.version;
	if (n === "deals" && (creating || a === "move-stage")) {
		await db.query(
			"INSERT INTO crm.deal_stage_history(tenant_id,deal_id,from_pipeline_id,from_stage_id,to_pipeline_id,to_stage_id,changed_by,changed_at,reason,request_id,deal_version) VALUES($1,$2,$3,$4,$5,$6,$7,now(),$8,$9,$10)",
			[
				t,
				id,
				old.pipeline_id,
				old.stage_id,
				patch.pipeline_id,
				patch.stage_id,
				m,
				patch.lost_reason,
				requestId,
				row.version,
			],
		);
	}
	if (owned(n) && a === "assign")
		await assignment(ctx, n, id, old, data, result);
	await events(ctx, n, verbs[a], [row]);
	return result;
}

export async function mutate(
	ctx: Context,
	n: Resource,
	id: string | undefined,
	a: Action,
	body: unknown,
	key: string,
) {
	const parsed = commandSchema(n, a).safeParse(body);
	check(parsed.success, "invalid_fields");
	check((a === "create") === !id, "invalid_request", 400);
	return once(ctx, `${n}/${id ?? ""}/${a}`, key, parsed.data, () =>
		apply(ctx, n, id ?? randomUUIDv7(), a, parsed.data),
	);
}

export async function samples(ctx: Context, key: string) {
	check(allowsTenant(ctx.p, ctx.t, "pipelines"), "forbidden", 403);
	return once(ctx, "samples/create", key, {}, async () => {
		await ctx.db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [ctx.t]);
		check(
			!(await exists(
				ctx,
				"SELECT FROM crm.pipelines WHERE deleted_at IS NULL UNION ALL SELECT FROM crm.lead_sources",
				[],
			)),
			"already_configured",
			409,
		);
		const pipeline = await apply(ctx, "pipelines", randomUUIDv7(), "create", {
			name: "Sales",
			is_default: true,
		});
		let position = 0;
		for (const [name, kind, probability] of [
			["New", "open", 10],
			["Qualified", "open", 40],
			["Proposal", "open", 70],
			["Won", "won", 100],
			["Lost", "lost", 0],
		]) {
			await apply(ctx, "pipeline-stages", randomUUIDv7(), "create", {
				name,
				kind,
				probability,
				position: ++position,
				pipeline_id: pipeline.id,
			});
		}
		for (const [name, kind] of [
			["Referral", "referral"],
			["Website", "form"],
			["Advertising", "ad"],
			["Walk-in", "walk_in"],
			["Other", "other"],
		]) {
			await apply(ctx, "lead-sources", randomUUIDv7(), "create", {
				name,
				kind,
			});
		}
		return pipeline;
	});
}
