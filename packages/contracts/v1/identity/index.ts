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
