import { queue } from "@saleslib/contracts/v1/billing";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../../shared/api-client/index.ts";
import { Button, Field, Select } from "../../shared/ui/index.tsx";
export default function Operations({ tenant }: { tenant: string }) {
	const { data, error, refetch } = useQuery({
		queryKey: [tenant, "job-metadata"],
		queryFn: async ({ signal }) =>
			queue.parse((await request("operations", { signal }, tenant)).data),
		refetchInterval: 30000,
		retry: false,
	});
	const [notice, say] = useState(""),
		[busy, setBusy] = useState(false);
	if (error)
		return (
			<p role="alert">
				The queue is unavailable. Sign in with your authenticator and try again.
			</p>
		);
	if (!data) return <p role="status">Loading queue…</p>;
	return (
		<section className="border p-5 grid gap-4 rounded-xl">
			{data.traffic && (
				<div className="grid gap-2">
					<h2 className="font-semibold">API performance</h2>
					<p className="text-sm">
						This instance · Last 5 minutes · Up to 4,096 requests per group
					</p>
					<div className="overflow-x-auto">
						<table className="w-full text-sm text-right tabular-nums">
							<thead>
								<tr>
									<th className="text-left">Traffic</th>
									<th>Requests</th>
									<th>5xx</th>
									<th>p95</th>
									<th>p99</th>
								</tr>
							</thead>
							<tbody>
								{data.traffic.map((r) => (
									<tr key={r.group} className="border-t">
										<th scope="row" className="capitalize text-left py-2">
											{r.group}
										</th>
										<td>{r.count}</td>
										<td>{r.failed}</td>
										<td>{r.p95 === null ? "—" : `${r.p95} ms`}</td>
										<td>{r.p99 === null ? "—" : `${r.p99} ms`}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
			)}
			<h2 className="font-semibold">Worker queue</h2>

			<dl className="grid grid-cols-3 gap-3">
				{[
					["Ready to run", data.ready ?? "—"],
					["Dead jobs", data.dead],
					["Retrying", data.retrying],
					["Oldest ready", `${data.oldest}s`],
				].map(([name, value]) => (
					<div key={name}>
						<dt className="text-sm">{name}</dt>
						<dd className="text-xl font-semibold">{value}</dd>
					</div>
				))}
			</dl>
			{notice && <p role="status">{notice}</p>}
			{!data.jobs.length && <p>No failed jobs need review.</p>}
			{data.jobs.map((j) => (
				<details key={j.id} className="border-t pt-3">
					<summary className="cursor-pointer">
						{j.type} · {j.attempts} attempts · {j.last_error_kind}
					</summary>
					<p className="text-sm my-3 break-all">
						Tenant {j.tenant_id}
						<br />
						Job {j.id}
						<br />
						{new Date(j.dead_at).toLocaleString()}
					</p>
					<form
						className="grid gap-3"
						onSubmit={async (e) => {
							e.preventDefault();
							const fields = new FormData(e.currentTarget);
							setBusy(true);
							say("");
							try {
								await request(
									"operations",
									{
										method: "POST",
										headers: {
											"Content-Type": "application/json",
											"X-CSRF": "1",
											"Idempotency-Key": crypto.randomUUID(),
										},
										body: JSON.stringify({
											id: j.id,
											tenant_id: j.tenant_id,
											dead_at: j.dead_at,
											...Object.fromEntries(fields),
										}),
									},
									tenant,
								);
								say(
									fields.get("action") === "replay"
										? "Job returned to the queue."
										: "Job resolved.",
								);
							} catch {
								say(
									"Could not apply decision. Check the job state and tenant status.",
								);
							} finally {
								setBusy(false);
								await refetch();
							}
						}}
					>
						<Select label="Job action" name="action" required defaultValue="">
							<option disabled value="">
								Choose an action
							</option>
							<option value="replay">Replay after repair</option>
							<option value="resolve">Resolve permanently</option>
						</Select>
						<Field
							label="Reason"
							id={j.id}
							name="reason"
							required
							minLength={5}
							maxLength={400}
						/>
						<Button type="submit" disabled={busy}>
							Record decision
						</Button>
					</form>
				</details>
			))}
		</section>
	);
}
