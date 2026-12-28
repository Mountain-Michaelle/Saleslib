import { z } from "zod/mini";

const text = (max: number) =>
	z.string().check(z.trim(), z.minLength(1), z.maxLength(max));
const origin = z.string().check(
	z.maxLength(255),
	z.refine((value) => {
		try {
			return new URL(value).origin === value && value.startsWith("https://");
		} catch {
			return false;
		}
	}),
);
const details = {
	name: text(100),
	allowed_origins: z.array(origin).check(z.minLength(1), z.maxLength(10)),
	default_owner_id: z.uuid(),
	default_source_id: z.uuid(),
	consent_text: text(500),
};
export const definition = z.strictObject(details);
export const change = z.strictObject({
	id: z.uuid(),
	version: z.int(),
	action: z.enum(["enable", "disable", "rotate", "edit"]),
	fields: z.optional(definition),
});
export const formsList = z.object({
	items: z.array(
		z.object({
			...details,
			id: z.uuid(),
			version: z.int(),
			is_active: z.boolean(),
			public_key: z.string(),
		}),
	),
	members: z.array(z.object({ id: z.uuid(), email: z.string() })),
	sources: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export const visitor = z.strictObject({
	first_name: z.optional(text(100)),
	last_name: z.optional(text(100)),
	email: z.optional(z.email().check(z.toLowerCase(), z.maxLength(254))),
	phone: z.optional(
		z.string().check(z.maxLength(36), z.regex(/^\+[0-9 ()-]+$/)),
	),
	consent: z.literal(true),
	website: z.optional(z.literal("")),
});
