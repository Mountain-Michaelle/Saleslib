import { z } from "zod/mini";
export const challenge = z.discriminatedUnion("challenge", [
	z.object({ challenge: z.literal("verify") }),
	z.object({ challenge: z.literal("enroll"), uri: z.string() }),
	z.object({ challenge: z.literal("backup"), codes: z.array(z.string()) }),
]);
export const credentials = z.strictObject({
	email: z.pipe(
		z.string().check(z.trim(), z.toLowerCase()),
		z.email().check(z.maxLength(254)),
	),
	password: z.optional(z.string().check(z.minLength(1), z.maxLength(256))),
	google: z.optional(z.enum(["login", "link"])),
	code: z.optional(z.string().check(z.trim(), z.maxLength(24))),
	regenerate: z.optional(z.boolean()),
});
export const session = z.strictObject({
	operator: z.optional(z.boolean()),
	googleOnly: z.optional(z.boolean()),
	user_id: z.uuid(),
	tenant_id: z.uuid(),
	membership_id: z.uuid(),
	role: z.enum(["owner", "admin", "manager", "rep", "read_only"]),
	tenant_name: z.string(),
	reporting: z.optional(z.boolean()),
	tenant_status: z.optional(
		z.enum(["active", "past_due", "suspended", "cancelling"]),
	),
});
export const auditPage = z.object({
	items: z.array(
		z.strictObject({
			id: z.uuid(),
			action: z.string(),
			actor_membership_id: z.nullable(z.uuid()),
			occurred_at: z.iso.datetime(),
		}),
	),
	next_cursor: z.nullable(z.uuid()),
});
export const failure = z.strictObject({
	error: z.strictObject({
		code: z.string(),
		message: z.string(),
		request_id: z.uuid(),
	}),
});
export const sizes = [
	"1–10",
	"11–50",
	"51–100",
	"101–250",
	"251–500",
	"501–1,000",
	"1,001–5,000",
	"5,001+",
] as const;
export const industries = [
	"Technology",
	"Professional services",
	"Retail",
	"Manufacturing",
	"Real estate",
	"Education",
	"Financial services",
	"Healthcare",
	"Other",
] as const;
export const goals = [
	"Organize contacts",
	"Track sales opportunities",
	"Manage follow-ups",
	"Report on sales",
] as const;
const short = z.string().check(z.trim(), z.minLength(1), z.maxLength(100));
export const signup = z.strictObject({
	email: credentials.shape.email,
	name: short,
	profile: z.optional(
		z.strictObject({
			fullName: short,
			role: short,
			size: z.enum(sizes),
			goal: z.enum(goals),
			industry: z.enum(industries),
			country: short,
			website: z.optional(
				z.url({ protocol: /^https?$/ }).check(z.maxLength(300)),
			),
		}),
	),
});
const activationFields = {
	token: z.string().check(z.regex(/^[A-Za-z0-9_-]{43}$/)),

	timezone: z.string().check(z.maxLength(80)),
	locale: z.string().check(z.maxLength(35)),
	currency: z.enum(["USD", "NGN", "JPY", "KWD"]),
};
export const googleActivation = z.strictObject(activationFields);
export const activation = z.strictObject({
	...activationFields,
	password: z.string().check(z.minLength(12), z.maxLength(128)),
	workspace: z.optional(signup),
});
export const resetRequest = z.strictObject({ email: credentials.shape.email });
export const resetPassword = z.strictObject({
	token: activation.shape.token,
	password: activation.shape.password,
});
export const report = z.strictObject({
	note: z.string().check(z.trim(), z.minLength(5), z.maxLength(1000)),
	consent: z.literal(true),
	request_id: z.optional(z.uuid()),
	screen: z.enum([
		"home",
		"accounts",
		"contacts",
		"activities",
		"tasks",
		"deals",
		"transfers",
		"notifications",
		"billing",
		"pipelines",
		"pipeline-stages",
		"lead-sources",
		"lead-forms",
		"tags",
		"tenant-settings",
	]),
});
