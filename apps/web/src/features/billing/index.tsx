import { summary } from "@saleslib/contracts/v1/billing";
import { useQuery } from "@tanstack/react-query";
import { request } from "../../shared/api-client/index.ts";
import { Offers } from "./Offers.tsx";

const labels: Record<string, string> = {
	seats: "Seats",
	contacts_max: "Active contacts",
	storage_bytes: "Storage (bytes)",
	exports_per_month: "Monthly exports",
	imports_per_month: "Monthly imports",
	lead_forms_max: "Lead forms",
};
export default function Billing({ tenant }: { tenant: string }) {
	const { data, error, refetch } = useQuery({
		queryKey: [tenant, "billing"],
		queryFn: async () =>
			summary.parse((await request("billing", {}, tenant)).data),
		retry: false,
		refetchInterval: (q) =>
			q.state.data?.status === "trialing" ? 15000 : false,
	});
	if (error) return <p role="alert">Unable to load subscription details.</p>;
	if (!data) return <p role="status">Loading subscription…</p>;
	return (
		<section className="max-w-3xl mx-auto py-8 grid gap-6">
			<h2 className="text-2xl font-semibold">Plan and usage</h2>
			<div className="border rounded-xl p-5">
				<strong>{data.name}</strong> ·{" "}
				<span className="capitalize">{data.status.replace("_", " ")}</span>
				{data.ends && (
					<p className="text-sm mt-2">
						Period end · {new Date(data.ends).toLocaleDateString()}
					</p>
				)}
			</div>
			<Offers
				tenant={tenant}
				refresh={() => void refetch()}
				trial={["trialing", "expired"].includes(data.status)}
			/>
			<dl className="grid gap-6">
				{data.limits.map((item) => (
					<div key={item.key}>
						<div className="flex justify-between mb-2">
							<dt>{labels[item.key] ?? item.key}</dt>
							<dd className="tabular-nums">
								{item.used.toLocaleString()} / {item.maximum.toLocaleString()}
							</dd>
						</div>
						<progress
							aria-label={labels[item.key] ?? item.key}
							className="w-full h-2 accent-pink-600"
							max={item.maximum || 1}
							value={item.used}
						/>
					</div>
				))}
			</dl>
			{data.events.length > 0 && (
				<section>
					<h3 className="font-semibold">Recent billing activity</h3>
					<ul>
						{data.events.map((e) => (
							<li
								className="flex justify-between gap-3 py-3 border-b"
								key={e.id}
							>
								<span>{e.type.replaceAll("_", " ")}</span>
								<time dateTime={e.received_at}>
									{new Date(e.received_at).toLocaleDateString()}
								</time>
							</li>
						))}
					</ul>
				</section>
			)}
		</section>
	);
}
