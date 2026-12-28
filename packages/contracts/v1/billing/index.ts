import { z } from "zod/mini";
export const summary = z.object({
	name: z.string(),
	status: z.string(),
	ends: z.nullable(z.iso.datetime()),
	events: z.array(
		z.object({ id: z.uuid(), type: z.string(), received_at: z.iso.datetime() }),
	),
	limits: z.array(
		z.object({
			key: z.string(),
			used: z.coerce.number(),
			maximum: z.coerce.number(),
		}),
	),
});
