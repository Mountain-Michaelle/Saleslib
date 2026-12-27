import { z } from "zod/mini";
export const activitiesPage = z.strictObject({
	items: z
		.array(
			z.strictObject({
				id: z.uuid(),
				subject: z.nullable(z.string()),
				type: z.enum(["call", "email", "meeting", "note"]),
				status: z.enum(["planned", "completed", "cancelled"]),
				timeline_at: z.nullable(z.iso.datetime()),
			}),
		)
		.check(z.maxLength(200)),
	next_cursor: z.nullable(z.uuid()),
});
