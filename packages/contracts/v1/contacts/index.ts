import { z } from "zod/mini";
export const contactPage = z.strictObject({
	items: z
		.array(
			z.strictObject({
				id: z.uuid(),
				first_name: z.nullable(z.string()),
				last_name: z.nullable(z.string()),
				email: z.nullable(z.string()),
				lifecycle_status: z.enum([
					"new",
					"contacted",
					"qualified",
					"converted",
					"lost",
				]),
			}),
		)
		.check(z.maxLength(200)),
	next_cursor: z.nullable(z.uuid()),
});
