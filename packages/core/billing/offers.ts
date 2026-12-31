import { createHash, randomUUID } from "node:crypto";
import { prices } from "@saleslib/contracts/v1/billing";
import { credentials } from "@saleslib/contracts/v1/identity";
import { allowsTenant } from "../authz/index.ts";
import { type Context, check } from "../crm/transaction.ts";
import { enqueue } from "../daily/queue.ts";
import { verification } from "../identity/signup.ts";

async function operator({ db, m }: Context) {
	return (
		(await db.query("SELECT crm.is_operator($1) ok", [m])).rows[0].ok === true
	);
}
export async function offers(ctx: Context, platform = false) {
	const { db, t } = ctx;
	const admin = platform && (await operator(ctx));
	check(admin || allowsTenant(ctx.p, t, "billing"), "forbidden", 403);
	const { rows: items } = await db.query(
		"SELECT code,billing_interval,price_minor,revision,annual_discount_percent FROM crm.plans WHERE revision=(SELECT max(revision) FROM crm.plans WHERE code LIKE 'pilot%') AND code LIKE 'pilot%' AND (is_active OR $1) ORDER BY billing_interval",
		[admin],
	);
	const {
		rows: [pending],
	} = await db.query(
		"SELECT checkout_url url FROM crm.billing_events WHERE tenant_id=$1 AND provider='internal.checkout' AND status='received' ORDER BY received_at DESC LIMIT 1",
		[t],
	);
	const {
		rows: [paid],
	} = await db.query(
		"SELECT cancel_at FROM crm.subscriptions WHERE provider='stripe' AND status IN ('active','past_due')",
	);
	const enabled =
		!!process.env.STRIPE_SECRET_KEY &&
		!!process.env.STRIPE_WEBHOOK_SECRET &&
		items[0]?.revision > 0;
	return {
		status: 200 as const,
		body: {
			operator: admin,
			paid: !!paid,
			cancelAt: paid?.cancel_at ?? null,
			enabled,
			items,
			pending: !!pending,
			url: pending?.url ?? null,
		},
	};
}
export async function publish(ctx: Context, _key: string, body: unknown) {
	const parsed = prices.safeParse(body);
	check(parsed.success, "invalid_price");
	check(await operator(ctx), "forbidden", 403);
	const { monthly, discount, revision } = parsed.data;
	const {
		rows: [r],
	} = await ctx.db.query("SELECT crm.publish_offer($1,$2,$3,$4,$5) revision", [
		ctx.m,
		monthly,
		discount,
		revision,
		ctx.requestId,
	]);
	check(r.revision, "offer_changed", 409);
	return { status: 200 as const, body: r };
}
export async function checkout(ctx: Context, key: string, body: unknown) {
	const { db, t, p } = ctx;
	check(allowsTenant(p, t, "billing"), "forbidden", 403);
	check(
		process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET,
		"payment_unavailable",
		409,
	);
	check(
		body &&
			typeof body === "object" &&
			"code" in body &&
			typeof body.code === "string",
	);
	const {
		rows: [s],
	} = await db.query(
		"SELECT id FROM crm.subscriptions WHERE tenant_id=$1 AND status IN ('trialing','expired') AND provider_subscription_id IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
		[t],
	);
	check(s, "subscription_changed", 409);
	const {
		rows: [prior],
	} = await db.query(
		"SELECT provider_event_id,status FROM crm.billing_events WHERE tenant_id=$1 AND provider='internal.checkout' AND (status='received' OR payload->>'key'=$2) LIMIT 1",
		[t, key],
	);
	if (prior)
		return { status: 200 as const, body: { id: prior.provider_event_id } };
	const {
		rows: [offer],
	} = await db.query(
		"SELECT code,name,price_minor,currency,billing_interval FROM crm.plans WHERE code=$1 AND is_active AND revision=(SELECT max(revision) FROM crm.plans WHERE code LIKE 'pilot%')",
		[body.code],
	);
	check(offer, "offer_changed", 409);
	const id = randomUUID();
	await db.query(
		"INSERT INTO crm.billing_events(provider,provider_event_id,type,payload,tenant_id) VALUES('internal.checkout',$1,'checkout.requested',$2,$3)",
		[id, { key, subscription: s.id, offer }, t],
	);
	await enqueue(db, t, "billing.checkout", `checkout:${id}`, { id });
	return { status: 200 as const, body: { id } };
}
export async function renewal(ctx: Context, key: string, body: unknown) {
	const { t, p, db, m, requestId } = ctx;
	check(allowsTenant(p, t, "billing"), "forbidden", 403);
	check(
		body &&
			typeof body === "object" &&
			"cancel" in body &&
			typeof body.cancel === "boolean",
	);
	const {
		rows: [s],
	} = await db.query(
		"SELECT id,cancel_at FROM crm.subscriptions WHERE provider='stripe' AND status IN ('active','past_due') FOR UPDATE",
	);
	check(s, "subscription_changed", 409);
	const id = randomUUID();
	const { rowCount } = await db.query(
		"INSERT INTO crm.billing_events(provider,provider_event_id,type,payload,tenant_id) VALUES('internal.renewal',$1,'renewal.requested',$2,$3) ON CONFLICT DO NOTHING",
		[`${t}/${key}`, { id, subscription: s.id, cancel: body.cancel }, t],
	);
	if (rowCount) {
		await enqueue(db, t, "billing.renewal", `renewal:${id}`, {
			id: `${t}/${key}`,
		});
		await db.query(
			"INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id) VALUES($1,'user',$2,$3,'subscription',$4,$5)",
			[
				t,
				m,
				body.cancel ? "billing.cancel_requested" : "billing.resume_requested",
				s.id,
				requestId,
			],
		);
	}
	return { status: 200 as const, body: { pending: true } };
}
export async function approve(ctx: Context, _key: string, body: unknown) {
	check(await operator(ctx), "forbidden", 403);
	check(body && typeof body === "object" && "email" in body);
	check(
		!("access" in body) ||
			["rep", "admin", "pilot", "operator"].some(
				(role) => role === body.access,
			),
		"invalid_access",
	);
	const parsed = credentials.shape.email.safeParse(body.email);
	check(parsed.success, "invalid_email");
	if ("access" in body && (body.access === "admin" || body.access === "rep")) {
		check(
			allowsTenant(ctx.p, ctx.t, "members", {
				member: { current: "invite", next: body.access },
			}),
			"forbidden",
			403,
		);
		const id = randomUUID();
		const token = createHash("sha256").update(verification(id)).digest();
		check(
			(
				await ctx.db.query("SELECT crm.invite_staff($1,$2,$3,$4,$5,$6) ok", [
					ctx.m,
					parsed.data,
					body.access,
					id,
					token,
					ctx.requestId,
				])
			).rows[0].ok,
			"invalid_invitation",
		);
		await enqueue(ctx.db, ctx.t, "auth.verify", id, { id });
		return { status: 200 as const, body: { ok: true } };
	}
	await ctx.db.query(
		"access" in body && body.access === "operator"
			? "SELECT crm.invite_operator($1,$2,$3)"
			: "SELECT crm.approve_pilot($1,$2,$3)",
		[ctx.m, parsed.data, ctx.requestId],
	);
	return { status: 200 as const, body: { ok: true } };
}
