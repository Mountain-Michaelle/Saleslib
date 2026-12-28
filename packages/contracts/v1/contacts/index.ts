import { z } from "zod/mini";
export const lifecycle = z.enum([
	"new",
	"contacted",
	"qualified",
	"converted",
	"lost",
]);
export const contactId = z.uuid();
export const contactParams = z.strictObject({
	q: z.optional(z.string().check(z.maxLength(120))),
	cursor: z.optional(z.uuid()),
	lifecycle_status: z.optional(lifecycle),
});
export const contact = z.strictObject({
	id: contactId,
	first_name: z.nullable(z.string()),
	last_name: z.nullable(z.string()),
	email: z.nullable(z.string()),
	lifecycle_status: lifecycle,
});
export const contactPage = z.strictObject({
	items: z.array(contact).check(z.maxLength(200)),
	next_cursor: z.nullable(z.uuid()),
});
