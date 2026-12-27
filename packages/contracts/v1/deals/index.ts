import { z } from "zod/mini";
export const dealPage = z.strictObject({
	items: z
		.array(
			z.strictObject({
				id: z.uuid(),
				title: z.string(),
				pipeline_id: z.uuid(),
				stage_id: z.uuid(),
				expected_close_date: z.nullable(z.iso.date()),
				amount: z.nullable(
					z.strictObject({
						amount_minor: z.string().check(z.regex(/^-?[0-9]+$/)),
						currency: z.string().check(z.regex(/^[A-Z]{3}$/)),
					}),
				),
			}),
		)
		.check(z.maxLength(200)),
	next_cursor: z.nullable(z.uuid()),
});
