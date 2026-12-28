import { catalog } from "@saleslib/contracts/v1/billing";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field, Select } from "../../shared/ui/index.tsx";
import Operations from "./Operations.tsx";

const money = (minor: number) =>
	new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" }).format(
		minor / 100,
	);
export function Offers({
	tenant,
	refresh,
	trial,
}: {
	tenant: string;
	refresh: () => void;
	trial: boolean;
}) {
	const [notice, say] = useState(""),
		[busy, setBusy] = useState(false);
	const { data, refetch } = useQuery({
		queryKey: [tenant, "offers"],
		queryFn: async () =>
			catalog.parse((await request("billing/offers", {}, tenant)).data),
		refetchInterval: (q) => (q.state.data?.pending ? 5000 : false),
	});
	if (!data) return null;
	const monthly = data.items.find((item) => item.billing_interval === "month");
	async function submit(action: string, body: object) {
		setBusy(true);
		say("");
		try {
			await request(
				`billing/${action}`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"X-CSRF": "1",
						"Idempotency-Key": crypto.randomUUID(),
					},
					body: JSON.stringify(body),
				},
				tenant,
			);
			await refetch();
			refresh();
			say(
				action === "approve"
					? "access" in body &&
						(body.access === "rep" || body.access === "admin")
						? "Invitation queued. The link expires in 24 hours."
						: "Pilot access approved."
					: action === "pricing"
						? "Prices published for new purchases."
						: action === "renewal"
							? "Renewal update requested. Refresh to check the confirmed status."
							: "Checkout requested.",
			);
		} catch (e) {
			say(
				e instanceof ApiError && e.status === 409
					? "The offer changed. Refresh and review the latest pricing."
					: "Unable to save. Check your access and try again.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<>
			{data.pending ? (
				<section className="border rounded-xl p-5 grid gap-3">
					<h3 className="font-semibold">Payment processing</h3>
					<p>
						Access updates automatically after Stripe confirms your
						subscription.
					</p>
					{data.url && (
						<a className="underline" href={data.url}>
							Resume secure checkout
						</a>
					)}
				</section>
			) : (
				trial &&
				data.enabled && (
					<section>
						<h3 className="font-semibold mb-3">Choose a plan · Test mode</h3>
						<div className="grid gap-4 sm:grid-cols-2">
							{data.items.map((item) => (
								<div
									className="border rounded-xl p-5 grid gap-3"
									key={item.code}
								>
									<strong>
										{money(item.price_minor)} / {item.billing_interval}
									</strong>
									<Button
										disabled={busy}
										onClick={() => submit("checkout", { code: item.code })}
									>
										{item.billing_interval === "month"
											? "Choose monthly"
											: "Choose annual"}
									</Button>
								</div>
							))}
						</div>
					</section>
				)
			)}
			{data.paid && (
				<details className="border rounded-xl p-5">
					<summary className="cursor-pointer">
						{data.cancelAt
							? `Access ends ${new Date(data.cancelAt).toLocaleDateString()}`
							: "Manage renewal"}
					</summary>
					<form
						className="grid gap-3 mt-4"
						onSubmit={(e) => {
							e.preventDefault();
							const form = e.currentTarget;
							void submit("renewal", {
								cancel: !data.cancelAt,
								password: new FormData(form).get("password"),
							});
							form.reset();
						}}
					>
						<p>
							{data.cancelAt
								? "Resume automatic renewal for the next billing period."
								: "Your plan stays active until the end of the paid period."}
						</p>
						<Field
							type="password"
							autoComplete="current-password"
							name="password"
							id="renewal"
							label="Current password"
							required
						/>
						<Button disabled={busy} type="submit">
							{data.cancelAt ? "Resume renewal" : "Cancel at period end"}
						</Button>
					</form>
				</details>
			)}

			{data.operator && (
				<section className="border rounded-xl p-5 grid gap-4">
					<h3 className="font-semibold">Pilot access</h3>
					<p>
						Workspace users and administrators get an email invitation valid for
						24 hours. For new pilot owners (14 days) and platform superusers (24
						hours), share this signup link. Superusers can grant platform access
						and manage pricing across Saleslib.
					</p>
					<code className="break-all">{location.origin}/signup</code>
					<form
						className="grid gap-4"
						onSubmit={(e) => {
							e.preventDefault();
							const form = e.currentTarget;
							void submit("approve", Object.fromEntries(new FormData(form)));
							form.reset();
						}}
					>
						<Field
							id="pilot-email"
							type="email"
							name="email"
							label="Participant email"
							required
						/>
						<label htmlFor="pilot-access">
							Access
							<Select id="pilot-access" label="Access" name="access">
								<option value="pilot">Pilot workspace owner</option>
								<option value="rep">Workspace user · sales rep</option>
								<option value="admin">Workspace administrator</option>
								<option value="operator">
									Platform superuser · claim in 24 hours
								</option>
							</Select>
						</label>
						<Field
							id="pilot-confirm"
							type="password"
							name="password"
							label="Operator password"
							autoComplete="current-password"
							required
						/>
						<Button type="submit" disabled={busy}>
							Approve pilot access
						</Button>
					</form>
				</section>
			)}
			{data.operator && <Operations tenant={tenant} />}
			{data.operator && monthly && (
				<section className="border rounded-xl p-5 grid gap-4">
					<h3 className="font-semibold">Platform pricing</h3>
					<p>
						Changes apply to new purchases only. Current subscriptions keep
						their existing price.
					</p>
					<form
						className="grid gap-4"
						onSubmit={(e) => {
							e.preventDefault();
							const form = e.currentTarget;
							const values = Object.fromEntries(new FormData(form));
							void submit("pricing", {
								monthly: Math.round(Number(values.amount) * 100),
								discount: Number(values.discount),
								revision: monthly.revision,
								password: values.password,
							});
							form.reset();
						}}
						key={monthly.revision}
					>
						<Field
							id="amount"
							label="Monthly price (USD)"
							type="number"
							name="amount"
							required
							min="1"
							max="80000"
							step="0.01"
							defaultValue={monthly.price_minor / 100}
						/>
						<Field
							id="discount"
							label="Annual discount (%)"
							type="number"
							name="discount"
							min="0"
							max="90"
							required
							defaultValue={
								data.items.find((i) => i.billing_interval === "year")
									?.annual_discount_percent ?? 20
							}
						/>
						<Field
							id="confirm"
							name="password"
							label="Confirm password"
							type="password"
							autoComplete="current-password"
							required
						/>
						<Button type="submit" disabled={busy}>
							Publish pricing
						</Button>
					</form>
				</section>
			)}
			{notice && <p role="status">{notice}</p>}
		</>
	);
}
