import { z } from "zod/mini";
export const kinds = ["contacts", "accounts", "deals"] as const;
export type Kind = (typeof kinds)[number];
export const columns = {
	contacts: ["first_name", "last_name", "email", "phone_e164", "job_title"],
	accounts: ["name", "domain", "industry", "phone_e164"],
	deals: [
		"title",
		"pipeline_id",
		"stage_id",
		"expected_close_date",
		"currency",
		"amount_minor",
	],
};
export const events = [
	"task.assigned",
	"task.reminder",
	"contact.assigned",
] as const;
export const maxBytes = 5 * 1024 * 1024,
	maxRows = 10000;
const kind = z.enum(kinds);
export const upload = z.strictObject({
	kind,
	size: z.int().check(z.gte(1), z.lte(maxBytes)),
	checksum: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
	mapping: z.array(z.string()).check(z.maxLength(32)),
	policy: z.enum(["skip", "update", "create"]),
});
export const download = z.strictObject({
	kind: z.enum([...kinds, "workspace"]),
	password: z.string().check(z.minLength(1), z.maxLength(256)),
	q: z.optional(z.string().check(z.maxLength(120))),
});
export const pref = z.strictObject({
	event: z.enum(events),
	channel: z.enum(["email", "in_app"]),
	enabled: z.boolean(),
});
export const start = z.strictObject({ version: z.int().check(z.positive()) });
const text = z.string(),
	id = z.uuid();
export const transfers = z.object({
	items: z.array(
		z.object({
			id,
			kind: z.enum([...kinds, "workspace"]),
			status: text,
			direction: z.enum(["import", "export"]),
			total_rows: z.int(),
			applied_rows: z.int(),
			failed_rows: z.int(),
			skipped_rows: z.int(),
			created_at: text,
			version: z.int(),
			report: z.boolean(),
		}),
	),
});
export const notifications = z.object({
	items: z.array(
		z.object({
			id,
			entity_id: id,
			entity_type: text,
			type: z.enum(events),
			read_at: z.nullable(text),
			created_at: text,
		}),
	),
	preferences: z.array(
		z.object({ channel: text, event_type: text, enabled: z.boolean() }),
	),
});
