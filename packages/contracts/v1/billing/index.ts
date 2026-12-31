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
export const prices = z.strictObject({
	monthly: z.number().check(z.int(), z.minimum(100), z.maximum(8000000)),
	discount: z.number().check(z.int(), z.minimum(0), z.maximum(90)),
	revision: z.number().check(z.int(), z.minimum(0)),
	password: z.string().check(z.minLength(1), z.maxLength(256)),
});
export const offer = z.object({
	code: z.string(),
	billing_interval: z.enum(["month", "year"]),
	price_minor: z.coerce.number(),
	revision: z.number(),
	annual_discount_percent: z.nullable(z.number()),
});
export const catalog = z.object({
	operator: z.boolean(),
	paid: z.boolean(),
	cancelAt: z.nullable(z.iso.datetime()),
	enabled: z.boolean(),
	items: z.array(offer),
	pending: z.boolean(),
	url: z.nullable(z.string()),
});
export const decision = z.strictObject({
	id: z.uuid(),
	tenant_id: z.uuid(),
	reason: z.string().check(z.trim(), z.minLength(5), z.maxLength(400)),
	action: z.enum(["resolve", "replay"]),
	dead_at: z.iso.datetime(),
});
export const queue = z.object({
	ready: z.optional(z.coerce.number()),
	traffic: z.optional(
		z.array(
			z.object({
				group: z.enum(["read", "write", "search", "public"]),
				count: z.number(),
				failed: z.number(),
				p95: z.nullable(z.number()),
				p99: z.nullable(z.number()),
			}),
		),
	),
	dead: z.coerce.number(),
	retrying: z.coerce.number(),
	oldest: z.coerce.number(),
	jobs: z.array(
		z.object({
			id: z.uuid(),
			tenant_id: z.uuid(),
			type: z.string(),
			attempts: z.number(),
			last_error_kind: z.nullable(z.string()),
			dead_at: z.iso.datetime(),
		}),
	),
});
export const changeRole = z.strictObject({
	id: z.uuid(),
	role: z.enum(["admin", "manager", "rep", "read_only"]),
	version: z.number().check(z.int(), z.minimum(1)),
	password: z.string().check(z.minLength(1), z.maxLength(256)),
});
export const directory = z.object({
	items: z.array(
		z.object({
			id: z.uuid(),
			email: z.string(),
			role: z.enum(["owner", "admin", "manager", "rep", "read_only"]),
			status: z.string(),
			operator: z.boolean(),
			version: z.number(),
		}),
	),
	next_cursor: z.nullable(z.uuid()),
});
const scope = z.enum(["all", "team", "own", "none"]);
export const workspacePermissions = z.array(
	z.object({
		role: z.enum(["owner", "admin", "manager", "rep", "read_only"]),
		read: scope,
		edit: scope,
		reassign: scope,
		members: z.boolean(),
		audit: z.boolean(),
		billing: z.boolean(),
	}),
);
