import { z } from "zod/mini";
export const resources = [
	"accounts",
	"contacts",
	"deals",
	"tasks",
	"activities",
	"pipelines",
	"pipeline-stages",
	"tags",
	"lead-sources",
	"tenant-settings",
] as const;
export type Resource = (typeof resources)[number];
export const core = resources.slice(0, 5);
export const actions = [
	"create",
	"update",
	"delete",
	"restore",
	"assign",
	"move-stage",
	"convert",
	"cancel",
	"complete",
	"reopen",
	"tag",
	"untag",
	"consent",
] as const;
export type Action = (typeof actions)[number];
export const uuid = z.uuid();
const text = z.string().check(z.trim(), z.minLength(1));
const string = z.nullable(text),
	link = z.nullable(uuid),
	instant = z.nullable(z.iso.datetime({ offset: true }));
const phone = z.nullable(z.string().check(z.regex(/^\+[1-9]\d{1,14}$/)));
const links = { account_id: link, contact_id: link, deal_id: link };
const deal = {
	title: text,
	amount: z.nullable(
		z.strictObject({
			currency: z.string().check(z.regex(/^[A-Z]{3}$/)),
			amount_minor: z.string().check(z.regex(/^-?\d{1,19}$/)),
		}),
	),
	expected_close_date: z.nullable(z.iso.date()),
	lost_reason: string,
	source_id: link,
};
const stage = { pipeline_id: uuid, stage_id: uuid };
export const fields = {
	accounts: {
		name: text,
		domain: string,
		industry: string,
		phone_e164: phone,
		website: string,
		address_line1: string,
		address_line2: string,
		city: string,
		state: string,
		country: string,
		postal_code: string,
		description: string,
	},
	contacts: {
		account_id: link,
		first_name: string,
		last_name: string,
		email: z.nullable(z.email().check(z.toLowerCase(), z.maxLength(254))),
		phone_e164: phone,
		whatsapp_e164: phone,
		job_title: string,
		lifecycle_status: z.enum(["new", "contacted", "qualified", "lost"]),
		source_id: link,
	},
	deals: { ...deal, account_id: link, contact_id: link },
	tasks: {
		...links,
		title: text,
		notes: string,
		due_at: instant,
		remind_at: instant,
		priority: z.enum(["normal", "low", "high"]),
	},
	activities: {
		...links,
		type: z.enum(["call", "email", "meeting", "note"]),
		subject: string,
		body: string,
		direction: z.enum(["none", "inbound", "outbound"]),
		scheduled_at: instant,
		completed_at: instant,
		duration_minutes: z.nullable(z.int().check(z.gte(0))),
		outcome: string,
	},
	pipelines: { name: text, is_default: z.boolean() },
	"pipeline-stages": {
		name: text,
		position: z.int(),
		kind: z.enum(["open", "won", "lost"]),
		probability: z.number().check(z.gte(0), z.lte(100)),
	},
	tags: { name: text, color: string },
	"lead-sources": {
		name: text,
		kind: z.enum(["ad", "form", "referral", "walk_in", "other"]),
		is_active: z.boolean(),
	},
	"tenant-settings": {
		timezone: text,
		locale: text,
		default_currency: text,
		labels: z.record(z.string(), z.string()),
		business_hours: z.record(z.string(), z.json()),
	},
};
const version = z.int().check(z.positive());
const tag = { tag_id: uuid };
const commands = {
	assign: {
		owner_id: uuid,
		team_id: z.optional(link),
		move_open_tasks: z.optional(z.boolean()),
	},
	"move-stage": { ...stage, lost_reason: z.optional(string) },
	convert: {
		...stage,
		title: text,
		account_id: z.optional(link),
		account_name: z.optional(text),
		amount: z.optional(deal.amount),
		expected_close_date: z.optional(deal.expected_close_date),
	},
	tag,
	untag: tag,
	consent: {
		purpose: z.enum(["marketing_email", "marketing_whatsapp", "other"]),
		action: z.enum(["granted", "withdrawn"]),
		consent_text_version: text,
	},
	delete: {},
	restore: {},
	cancel: {},
	complete: {},
	reopen: {},
};
export function commandSchema(resource: Resource, action: Action) {
	const mutable = z.partial(z.strictObject(fields[resource]));
	if (action === "create") {
		const extra: Record<string, z.ZodMiniType> =
			resource === "deals"
				? stage
				: resource === "pipeline-stages"
					? { pipeline_id: uuid }
					: resource === "tasks"
						? { assignee_id: z.optional(uuid) }
						: resource === "activities"
							? { status: z.optional(z.enum(["planned", "completed"])) }
							: {};
		return z.strictObject({ ...mutable.shape, ...extra });
	}
	if (action === "update") return z.strictObject({ ...mutable.shape, version });
	if (action === "assign" && resource === "tasks")
		return z.strictObject({ version, assignee_id: uuid });
	return z.strictObject({ ...commands[action], version });
}
export const receipt = z.strictObject({
	id: uuid,
	version,
	deal_id: z.optional(uuid),
	moved_tasks: z.optional(z.int()),
	offer: z.optional(
		z.nullable(z.strictObject({ assignee_id: uuid, open_tasks: z.int() })),
	),
	duplicate: z.optional(z.boolean()),
});
export const row = z.record(
	z.string(),
	z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
export const references = z.object({
	items: z.array(row),
	next_cursor: z.nullable(uuid),
});
export const overview = z.object({
	record: row,
	history: z.array(row),
	contacts: z.array(row),
	deals: z.array(row),
	timeline: z.array(row),
	tasks: z.array(row),
	tags: z.array(row),
	permissions: z.array(z.string()),
});
