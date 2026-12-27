import { z } from "zod";
export const credentials = z.strictObject({
	email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
	password: z.string().min(1).max(256),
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
			actor_membership_id: z.uuid().nullable(),
			occurred_at: z.iso.datetime(),
		}),
	),
	next_cursor: z.uuid().nullable(),
});
export const failure = z.strictObject({
	error: z.strictObject({
		code: z.string(),
		message: z.string(),
		request_id: z.uuid(),
	}),
});
