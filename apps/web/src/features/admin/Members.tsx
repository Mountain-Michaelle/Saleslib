import { directory } from "@saleslib/contracts/v1/billing";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field, Select } from "../../shared/ui/index.tsx";
import css from "./console.module.css";

export const roles = {
	owner: "Owner",
	admin: "Administrator",
	manager: "Manager",
	rep: "Sales rep",
	read_only: "Read only",
};
export default function Members({
	tenant,
	self,
}: {
	tenant: string;
	self: string;
}) {
	const [pages, page] = useState<string[]>([]),
		[term, search] = useState(""),
		[filter, choose] = useState(""),
		[edit, select] =
			useState<ReturnType<typeof directory.parse>["items"][number]>(),
		[busy, set] = useState(false),
		[notice, say] = useState("");
	const cursor = pages.at(-1);
	const q = useQuery({
		queryKey: [tenant, "console-members", cursor],
		queryFn: async ({ signal }) =>
			directory.parse(
				(
					await request(
						`platform/members${cursor ? `?cursor=${cursor}` : ""}`,
						{ signal },
						tenant,
					)
				).data,
			),
		retry: false,
	});
	if (q.error)
		return (
			<p role="alert">
				Cannot load members. Workspace administration rights are required.{" "}
				<Button onClick={() => void q.refetch()}>Retry</Button>
			</p>
		);
	if (!q.data) return <p role="status">Loading members…</p>;
	const rows = q.data.items.filter(
		(m) =>
			(!filter || m.role === filter) &&
			m.email.toLowerCase().includes(term.toLowerCase().trim()),
	);
	const next = q.data.next_cursor;
	return (
		<section className={css.panel}>
			<div className="flex items-center justify-between gap-2">
				<h2>Workspace members</h2>
				<a className={css.primary} href="#access">
					+ Grant access
				</a>
			</div>
			<div className={css.filters}>
				<Field
					type="search"
					id="member-filter"
					label="Search this page"
					placeholder="Filter by email"
					value={term}
					onChange={(e) => search(e.target.value)}
				/>
				<label htmlFor="role-filter">
					Role
					<Select
						id="role-filter"
						label="Role"
						value={filter}
						onChange={(e) => choose(e.target.value)}
					>
						<option value="">All roles</option>
						{Object.entries(roles).map(([role, label]) => (
							<option key={role} value={role}>
								{label}
							</option>
						))}
					</Select>
				</label>
			</div>
			{!rows.length ? (
				<p>No matching members on this page.</p>
			) : (
				<div className="overflow-x-auto">
					<table>
						<thead>
							<tr>
								<th>Email</th>
								<th>Role</th>
								<th>Status</th>
								<th>Access</th>
							</tr>
						</thead>
						<tbody>
							{rows.map((m) => (
								<tr key={m.id}>
									<td>
										{m.email}
										{m.id === self && " (you)"}
										{m.operator && <small>Platform operator</small>}
									</td>
									<td>{roles[m.role]}</td>
									<td className="capitalize">{m.status}</td>
									<td>
										{m.id === self ||
										m.operator ||
										m.role === "owner" ||
										m.status !== "active" ? (
											"Protected"
										) : (
											<Button
												className={css.out}
												disabled={busy}
												onClick={() => {
													select(m);
													say("");
												}}
											>
												Edit role
											</Button>
										)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			<div className="flex justify-between items-center">
				<small>
					Page {pages.length + 1} · {rows.length} shown
				</small>
				{!!pages.length && (
					<Button
						className={css.out}
						onClick={() => {
							select(undefined);
							page(pages.slice(0, -1));
						}}
					>
						Previous
					</Button>
				)}
				{next && (
					<Button
						className={css.out}
						onClick={() => {
							select(undefined);
							page([...pages, next]);
						}}
					>
						Next
					</Button>
				)}
			</div>
			{edit && (
				<form
					key={edit.id}
					className="grid gap-4 border-t pt-4"
					onSubmit={async (e) => {
						e.preventDefault();
						const values = Object.fromEntries(new FormData(e.currentTarget));
						e.currentTarget.reset();
						set(true);
						say("");
						try {
							await request(
								"platform/role",
								{
									method: "POST",
									headers: {
										"Content-Type": "application/json",
										"X-CSRF": "1",
										"Idempotency-Key": crypto.randomUUID(),
									},
									body: JSON.stringify({
										...values,
										id: edit.id,
										version: edit.version,
									}),
								},
								tenant,
							);
							say("Role updated. Existing workspace sessions were revoked.");
							select(undefined);
						} catch (error) {
							if (error instanceof ApiError && error.status === 409) {
								say("Member changed. Review their latest role.");
								select(undefined);
							} else
								say("Role change failed. Verify your password and access.");
						} finally {
							await q.refetch();
							set(false);
						}
					}}
				>
					<h2>Change role for {edit.email}</h2>
					<p>
						This signs the member out of this workspace. Platform access stays
						separate.
					</p>
					<Select label="New role" name="role" defaultValue="" required>
						<option value="" disabled>
							Choose a new role
						</option>
						{Object.entries(roles)
							.filter(([id]) => id !== "owner" && id !== edit.role)
							.map(([id, title]) => (
								<option key={id} value={id}>
									{title}
								</option>
							))}
					</Select>
					<Field
						id="role-password"
						label="Operator password"
						name="password"
						type="password"
						autoComplete="current-password"
						required
					/>
					<div className="flex gap-3">
						<Button type="submit" disabled={busy}>
							Save role
						</Button>
						<Button
							className={css.out}
							disabled={busy}
							onClick={() => select(undefined)}
						>
							Cancel
						</Button>
					</div>
				</form>
			)}
			{notice && <p role="status">{notice}</p>}
		</section>
	);
}
