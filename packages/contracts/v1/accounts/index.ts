import { z } from "zod/mini";
export const accountPage = z.strictObject({
	items: z
		.array(
			z.strictObject({
				id: z.uuid(),
				name: z.string(),
				domain: z.nullable(z.string()),
				industry: z.nullable(z.string()),
				phone_e164: z.nullable(z.string()),
			}),
		)
		.check(z.maxLength(200)),
	next_cursor: z.nullable(z.uuid()),
});
