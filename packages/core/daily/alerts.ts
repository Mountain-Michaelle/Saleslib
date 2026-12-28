import { events, pref } from "@saleslib/contracts/v1/daily";
import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { recordPredicate } from "../authz/index.ts";
import { type Context, check, once } from "../crm/transaction.ts";
import { enqueue, type Job } from "./queue.ts";
import { addressKey } from "./suppression.ts";
export async function inbox({ db, m, t, p }: Context) {
	const args: unknown[] = [m, t];
	const scope = recordPredicate(p, t, "contact", args),
		tasks = recordPredicate(p, t, "task", args);
	const items = (
		await db.query(
			`SELECT n.id,n.type,n.entity_type,n.entity_id,n.created_at,n.read_at FROM crm.notifications n WHERE n.membership_id=$1 AND n.tenant_id=$2 AND (
(n.entity_type='task' AND EXISTS(SELECT FROM crm.tasks c WHERE c.id=n.entity_id AND c.tenant_id=n.tenant_id AND c.deleted_at IS NULL AND ${tasks})) OR
(n.entity_type='contact' AND EXISTS(SELECT FROM crm.contacts c WHERE c.id=n.entity_id AND c.tenant_id=n.tenant_id AND c.deleted_at IS NULL AND ${scope}))) ORDER BY n.created_at DESC,n.id DESC LIMIT 100`,
			args,
		)
	).rows;
	const preferences = (
		await db.query(
			"SELECT channel,event_type,enabled FROM crm.notification_preferences WHERE membership_id=$1",
			[m],
		)
	).rows;
	return { status: 200 as const, body: { items, preferences } };
}
export async function preference(
	ctx: Context,
	key: string,
	body: unknown,
	id?: string,
) {
	const { t, m, db } = ctx;
	return once(ctx, id ? `read/${id}` : "preferences", key, body, async () => {
		if (id)
			check(
				(
					await db.query(
						"UPDATE crm.notifications SET read_at=coalesce(read_at,now()) WHERE membership_id=$1 AND id=$2",
						[m, id],
					)
				).rowCount,
				"not_found",
				404,
			);
		else {
			const input = pref.safeParse(body);
			check(input.success);
			const { channel, event, enabled } = input.data;
			await db.query(
				"INSERT INTO crm.notification_preferences VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,membership_id,channel,event_type) DO UPDATE SET enabled=excluded.enabled",
				[t, m, channel, event, enabled],
			);
		}
		return { id: id ?? m, version: 1 };
	});
}
export type Send = (
	to: string,
	event: string,
	key: string,
	link?: string,
) => Promise<void>;
export async function notify(
	api: Database,
	j: Job,
	data: Record<string, string>,
	send?: Send,
) {
	const t = j.tenant_id,
		id = data.entity_id;
	const mail = j.type === "email.send";
	const type = mail ? data.event : j.type;
	if (mail)
		check(
			events.some((e) => e === type),
			"bad_payload",
		);
	check(id && /^[0-9a-f-]{36}$/.test(id), "bad_payload");
	if (
		!mail &&
		![
			"task.created",
			"task.assigned",
			"task.updated",
			"task.reopened",
			"task.reminder",
			"contact.assigned",
			"contact.created",
		].includes(type)
	) {
		check(
			/^(task|contact|account|activity|deal|pipeline|pipeline_stage|tag|lead_source|tenant_settings)\.(created|assigned|updated|deleted|restored|converted|cancelled|completed|reopened|moved|tagged|untagged|consent_changed)$/.test(
				type,
			),
			"unknown_event",
		);
		return;
	}
	const task = type.startsWith("task.");
	const event = task
		? type === "task.reminder"
			? type
			: "task.assigned"
		: "contact.assigned";
	check(events.includes(event));
	const recipient = await tx(api, t, async (db) => {
		const {
			rows: [r],
		} = await db.query(
			`SELECT c.version,m.id,u.email,${task ? "c.remind_at,c.due_at" : "c.lifecycle_status"} FROM crm.${task ? "tasks" : "contacts"} c JOIN crm.memberships m ON m.tenant_id=c.tenant_id AND m.id=c.${task ? "assignee_id" : "owner_id"} JOIN crm.users u ON m.user_id=u.id JOIN crm.tenants w ON c.tenant_id=w.tenant_id WHERE c.id=$1 AND c.deleted_at IS NULL AND m.status='active' AND u.status='active' AND u.email_verified_at IS NOT NULL AND w.status IN ('active','past_due') AND ${task ? "c.status='open'" : "c.lifecycle_status='new'"}`,
			[id],
		);
		if (!r || (data.recipient && data.recipient !== r.id)) return;
		if (task && !mail && type !== "task.reminder") {
			const due = r.due_at ?? r.remind_at;
			if (due)
				await enqueue(
					db,
					t,
					"task.reminder",
					`reminder:${id}:${r.id}:${due.toISOString()}`,
					{ entity_id: id, recipient: r.id, due: due.toISOString() },
					due,
				);
			if (type === "task.updated" || type === "task.reopened") return;
		}
		if (
			event === "task.reminder" &&
			(r.due_at ?? r.remind_at)?.toISOString() !== data.due
		)
			return;
		const off = (
			await db.query(
				"SELECT channel FROM crm.notification_preferences WHERE membership_id=$1 AND event_type=$2 AND NOT enabled",
				[r.id, event],
			)
		).rows.map((v) => v.channel);
		if (mail) {
			if (off.includes("email")) return;
			const blocked = await db.query(
				"SELECT 1 FROM crm.email_suppressions WHERE tenant_id=$1 AND address_key=$2 LIMIT 1",
				[t, addressKey(t, r.email)],
			);
			return blocked.rowCount ? undefined : r.email;
		}
		if (!off.includes("in_app"))
			await db.query(
				"INSERT INTO crm.notifications(tenant_id,id,membership_id,type,entity_type,entity_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
				[t, j.id, r.id, event, task ? "task" : "contact", id],
			);
		if (send && !off.includes("email") && event !== "task.assigned")
			await enqueue(db, t, "email.send", `mail:${j.id}`, {
				event,
				entity_id: id,
				recipient: r.id,
				due: data.due,
			});
	});
	if (recipient) {
		if (!send) throw Error("Email unavailable");
		await send(recipient, event, j.id);
	}
}
