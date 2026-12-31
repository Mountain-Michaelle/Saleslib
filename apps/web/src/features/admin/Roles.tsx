import { workspacePermissions } from "@saleslib/contracts/v1/billing";
import { useQuery } from "@tanstack/react-query";
import { request } from "../../shared/api-client/index.ts";
import css from "./console.module.css";
import { roles } from "./Members.tsx";
export default function Roles({ tenant }: { tenant: string }) {
	const { data, error } = useQuery({
		queryKey: [tenant, "workspace-roles"],
		queryFn: async ({ signal }) =>
			workspacePermissions.parse(
				(await request("platform/roles", { signal }, tenant)).data,
			),
		retry: false,
	});
	if (error)
		return <p role="alert">Unable to load permissions. Check your access.</p>;
	if (!data) return <p role="status">Loading roles…</p>;
	return (
		<section className={css.panel}>
			<h2>Workspace permissions</h2>
			<p>
				Record access depends on ownership and team membership. Only a platform
				operator with verified MFA can enter this console.
			</p>
			<div className="overflow-x-auto">
				<table>
					<thead>
						<tr>
							{[
								"Role",
								"View",
								"Edit",
								"Reassign",
								"Members",
								"Audit",
								"Billing",
							].map((label) => (
								<th key={label}>{label}</th>
							))}
						</tr>
					</thead>
					<tbody>
						{data.map((row) => (
							<tr key={row.role}>
								<th scope="row">{roles[row.role]}</th>
								{(["read", "edit", "reassign"] as const).map((k) => (
									<td className="capitalize" key={k}>
										{row[k]}
									</td>
								))}
								{(["members", "audit", "billing"] as const).map((k) => (
									<td key={k}>{row[k] ? "Yes" : "No"}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<p>
				Owner transfers require a separate process. Workspace roles cannot grant
				platform privileges.
			</p>
			<a className="underline" href="#members">
				Manage member roles →
			</a>
		</section>
	);
}
