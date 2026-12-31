import { catalog } from "@saleslib/contracts/v1/billing";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field } from "../../shared/ui/index.tsx";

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
				action === "renewal"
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

			{notice && <p role="status">{notice}</p>}
		</>
	);
}
