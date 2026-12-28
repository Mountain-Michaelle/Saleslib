import { z } from "zod/mini";
export const credentials = z.strictObject({
	email: z.pipe(
		z.string().check(z.trim(), z.toLowerCase()),
		z.email().check(z.maxLength(254)),
	),
	password: z.string().check(z.minLength(1), z.maxLength(256)),
});
export const session = z.strictObject({
	user_id: z.uuid(),
	tenant_id: z.uuid(),
	membership_id: z.uuid(),
	role: z.enum(["owner", "admin", "manager", "rep", "read_only"]),
	tenant_name: z.string(),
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
export const signup = z.strictObject({
	email: credentials.shape.email,
	name: z.string().check(z.trim(), z.minLength(1), z.maxLength(100)),
});
export const activation = z.strictObject({
	token: z.string().check(z.regex(/^[A-Za-z0-9_-]{43}$/)),
	password: z.string().check(z.minLength(12), z.maxLength(128)),
	timezone: z.string().check(z.maxLength(80)),
	locale: z.string().check(z.maxLength(35)),
	currency: z.enum(["USD", "NGN", "JPY", "KWD"]),
});
