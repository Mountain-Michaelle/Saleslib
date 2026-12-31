import { catalog } from "@saleslib/contracts/v1/billing";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field, Select } from "../../shared/ui/index.tsx";

export function Controls({
	tenant,
	pricing,
}: {
	tenant: string;
	pricing: boolean;
}) {
	const [notice, say] = useState(""),
		[busy, setBusy] = useState(false);
	const { data, error, refetch } = useQuery({
		queryKey: [tenant, "admin-offers"],
		queryFn: async () =>
			catalog.parse((await request("platform/offers", {}, tenant)).data),
		refetchInterval: (q) => (q.state.data?.pending ? 5000 : false),
	});
	if (error)
		return (
			<p role="alert">
				Unable to load platform settings. Check your permissions.
			</p>
		);
	if (!data) return <p role="status">Loading settings…</p>;
	if (!data.operator) return <p role="alert">Operator access required.</p>;
	const monthly = data.items.find((item) => item.billing_interval === "month");
	async function submit(action: string, body: object) {
		setBusy(true);
		say("");
		try {
			await request(
				`platform/${action}`,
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

			say(
				action === "approve"
					? "access" in body &&
						(body.access === "rep" || body.access === "admin")
						? "Invitation queued. The link expires in 24 hours."
						: "Pilot access approved."
					: "Prices published for new purchases.",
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
			{!pricing && (
				<section className="border rounded-xl p-5 grid gap-4">
					<h2 className="font-semibold">Pilot access</h2>
					<p>
						Workspace users and administrators get an email invitation valid for
						24 hours. New workspace owners can sign up directly. For platform
						superusers, share the signup link and ask them to verify their email
						within 24 hours. Superusers can grant platform access and manage
						pricing across Saleslib.
					</p>
					<code className="break-all">Workspace signup path · /signup</code>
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
			{pricing && !monthly && <p>No monthly plan available.</p>}
			{pricing && monthly && (
				<section className="border rounded-xl p-5 grid gap-4">
					<h2 className="font-semibold">Platform pricing</h2>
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
