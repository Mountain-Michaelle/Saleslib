import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import Stripe from "stripe";
import { enqueue, type Job } from "../daily/queue.ts";
import { bind, type Provider } from "./events.ts";

function client() {
	const key = process.env.STRIPE_SECRET_KEY;
	if (!key?.startsWith("sk_test_"))
		throw Error("STRIPE_SECRET_KEY unavailable");
	return new Stripe(key, { timeout: 8000, maxNetworkRetries: 1 });
}
export function stripeProvider(): Provider | undefined {
	if (!process.env.STRIPE_SECRET_KEY) return;
	const sdk = client();
	return {
		name: "stripe",
		async resolveIntent(intent) {
			const result = await sdk.invoicePayments.list({
				payment: { type: "payment_intent", payment_intent: intent },
				expand: ["data.invoice"],
				limit: 2,
			});
			if (result.data.length !== 1) return;
			const invoice = result.data[0].invoice;
			if (typeof invoice === "string" || invoice.deleted) return;
			const sub = invoice.parent?.subscription_details?.subscription;
			return typeof sub === "string" ? sub : sub?.id;
		},
		verify(raw, h) {
			const event = sdk.webhooks.constructEvent(
				raw,
				h.get("stripe-signature") ?? "",
				process.env.STRIPE_WEBHOOK_SECRET ?? "",
				300,
			);
			const object = event.data.object;
			if (
				!event.livemode &&
				event.created <= Date.now() / 1000 + 300 &&
				(object.object === "charge" || object.object === "dispute") &&
				typeof object.payment_intent === "string"
			) {
				return {
					id: event.id,
					at: new Date(event.created * 1000),
					type: event.type,
					reference: `intent:${object.payment_intent}`,
				};
			}
			if (
				event.livemode ||
				event.created > Date.now() / 1000 + 300 ||
				event.data.object.object !== "subscription"
			)
				throw Error("Invalid subscription event");
			return {
				id: event.id,
				at: new Date(event.created * 1000),
				type: event.type,
				reference: event.data.object.id,
			};
		},
		async fetchSubscription(reference) {
			const s = await sdk.subscriptions.retrieve(reference);
			const item = s.items.data[0];
			if (
				s.livemode ||
				!item ||
				s.items.data.length !== 1 ||
				!s.metadata.plan ||
				s.status === "incomplete"
			)
				throw Error("Unexpected provider state");
			const status =
				s.status === "canceled"
					? "cancelled"
					: s.status === "incomplete_expired"
						? "expired"
						: s.status === "active" || s.status === "trialing"
							? s.status === "active"
								? "active"
								: "trialing"
							: "past_due";
			return {
				reference: s.id,
				plan: s.metadata.plan,
				status,
				start: new Date(item.current_period_start * 1000),
				end: new Date(item.current_period_end * 1000),
				cancelAt: s.cancel_at ? new Date(s.cancel_at * 1000) : undefined,
				asOf: new Date(),
			};
		},
	};
}
export async function processCheckout(
	api: Database,
	j: Job,
	id: string,
	sdk = client(),
) {
	const t = j.tenant_id;
	const {
		rows: [row],
	} = await api.query(
		"SELECT payload,checkout_id,received_at FROM crm.billing_events WHERE provider='internal.checkout' AND provider_event_id=$1 AND tenant_id=$2 AND status='received'",
		[id, t],
	);
	if (!row) return;
	const { subscription, offer } = row.payload;
	const origin = process.env.ALLOWED_ORIGINS?.split(",")[0];
	if (!origin) throw Error("ALLOWED_ORIGINS missing");
	if (!row.checkout_id && Date.now() - row.received_at.getTime() > 23 * 3600000)
		throw Error("Review checkout before retrying");
	const result = row.checkout_id
		? await sdk.checkout.sessions.retrieve(row.checkout_id)
		: await sdk.checkout.sessions.create(
				{
					mode: "subscription",
					client_reference_id: id,
					success_url: `${origin}/billing`,
					cancel_url: `${origin}/billing`,
					subscription_data: { metadata: { plan: offer.code } },
					line_items: [
						{
							quantity: 1,
							price_data: {
								currency: offer.currency.toLowerCase(),
								unit_amount: Number(offer.price_minor),
								recurring: { interval: offer.billing_interval },
								product_data: { name: offer.name },
							},
						},
					],
				},
				{ idempotencyKey: id },
			);
	if (result.livemode || result.client_reference_id !== id)
		throw Error("Mismatched checkout");
	await tx(api, t, async (c) => {
		const locked = await c.query(
			"SELECT 1 FROM crm.billing_events WHERE provider='internal.checkout' AND provider_event_id=$1 AND tenant_id=$2 AND status='received' FOR UPDATE",
			[id, t],
		);
		if (!locked.rowCount) return;
		if (result.status === "expired") {
			await c.query(
				"UPDATE crm.billing_events SET status='ignored',checkout_url=NULL,processed_at=now() WHERE provider='internal.checkout' AND provider_event_id=$1",
				[id],
			);
			return;
		}
		if (
			result.status === "complete" &&
			typeof result.subscription === "string"
		) {
			await bind(c, t, subscription, "stripe", result.subscription);
			await c.query(
				"UPDATE crm.billing_events SET status='processed',checkout_url=NULL,processed_at=now() WHERE provider='internal.checkout' AND provider_event_id=$1",
				[id],
			);
			return;
		}
		if (
			!result.url ||
			new URL(result.url).origin !== "https://checkout.stripe.com"
		)
			throw Error("Unexpected checkout URL");
		await c.query(
			"UPDATE crm.billing_events SET checkout_id=$2,checkout_url=$3 WHERE provider='internal.checkout' AND provider_event_id=$1",
			[id, result.id, result.url],
		);
		await enqueue(
			c,
			t,
			"billing.checkout",
			`checkout:${j.id}`,
			{ id },
			new Date(
				Date.now() +
					(Date.now() - row.received_at.getTime() < 300000 ? 15000 : 300000),
			),
		);
	});
}
export async function processRenewal(
	api: Database,
	j: Job,
	key: string,
	sdk = client(),
) {
	const t = j.tenant_id;
	const row = await tx(
		api,
		t,
		async (c) =>
			(
				await c.query(
					"SELECT e.payload,s.provider_subscription_id ref FROM crm.billing_events e JOIN crm.subscriptions s ON s.tenant_id=e.tenant_id AND s.id=(e.payload->>'subscription')::uuid WHERE e.tenant_id=$1 AND e.provider='internal.renewal' AND e.provider_event_id=$2 AND e.status='received' AND s.status IN ('active','past_due') AND s.provider='stripe'",
					[t, key],
				)
			).rows[0],
	);
	if (!row) return;
	await sdk.subscriptions.update(
		row.ref,
		{ cancel_at_period_end: row.payload.cancel },
		{ idempotencyKey: row.payload.id },
	);
	await tx(api, t, async (c) => {
		await c.query(
			"UPDATE crm.billing_events SET status='processed',processed_at=now() WHERE provider='internal.renewal' AND provider_event_id=$1 AND tenant_id=$2",
			[key, t],
		);
		await enqueue(c, t, "billing.refresh", `refresh:${j.id}`, {
			id: row.payload.subscription,
		});
	});
}
