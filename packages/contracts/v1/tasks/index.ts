import { z } from "zod/mini";
export const tasksPage = z.strictObject({
	items: z
		.array(
			z.strictObject({
				id: z.uuid(),
				title: z.string(),
				priority: z.enum(["low", "normal", "high"]),
				status: z.enum(["open", "done", "cancelled"]),
				due_at: z.nullable(z.iso.datetime()),
				assignee_id: z.uuid(),
			}),
		)
		.check(z.maxLength(200)),
	next_cursor: z.nullable(z.uuid()),
});
