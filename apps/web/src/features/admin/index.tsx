import { useInfiniteQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useState } from "react";
import { useLocation } from "react-router";
import { type Session, useAuth } from "../../app/contexts/auth/index.tsx";
import { readAudit } from "../../shared/api-client/index.ts";
import { Button } from "../../shared/ui/index.tsx";
import { Controls } from "./Controls.tsx";
import css from "./console.module.css";
import Members from "./Members.tsx";
import Operations from "./Operations.tsx";
import Roles from "./Roles.tsx";

const sections = [
	[
		"overview",
		"Overview",
		"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
	],
	[
		"members",
		"Members",
		"M3 20v-2a5 5 0 015-5h3a5 5 0 015 5v2M9 3a4 4 0 100 8 4 4 0 000-8M16 4a4 4 0 010 7M18 14q4 1 3 6",
	],
	["roles", "Roles", "M4 5h16v14H4zM4 10h16M10 10v9"],
	["access", "Grant access", "M12 3l8 3v6q0 6-8 10-8-4-8-10V6zM8 12l3 3 5-6"],
	["pricing", "Pricing", "M3 3h9l10 10-9 9L3 12zM8 7v2"],
	["audit", "Audit log", "M3 12a9 9 0 109-9q-5 0-8 5M3 3v6h6M12 7v6l4 2"],
] as const;
function History({ tenant }: { tenant: string }) {
	const q = useInfiniteQuery({
		queryKey: [tenant, "console-audit"],
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam, signal }) => readAudit(tenant, pageParam, signal),
		getNextPageParam: (p) => p.next_cursor,
		maxPages: 5,
		retry: false,
	});
	if (q.isError)
		return (
			<p role="alert">
				Cannot load the audit log.{" "}
				<Button onClick={() => void q.refetch()}>Retry</Button>
			</p>
		);
	if (!q.data) return <p role="status">Loading events…</p>;
	const rows = q.data.pages.flatMap((p) => p.items);
	return (
		<section className={css.panel}>
			<h2>Workspace events</h2>
			{!rows.length ? (
				<p>No events yet.</p>
			) : (
				<div className="overflow-x-auto">
					<table>
						<thead>
							<tr>
								<th>Action</th>
								<th>Actor membership</th>
								<th>Time</th>
							</tr>
						</thead>
						<tbody>
							{rows.map((row) => (
								<tr key={row.id}>
									<td>{row.action}</td>
									<td>
										<code>{row.actor_membership_id ?? "System"}</code>
									</td>
									<td>{new Date(row.occurred_at).toLocaleString()}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{q.hasNextPage && (
				<Button disabled={q.isFetching} onClick={() => void q.fetchNextPage()}>
					Older events
				</Button>
			)}
		</section>
	);
}

export default function Admin({
	session,
	bar,
	dedicated,
}: {
	session: NonNullable<Session>;
	bar: ReactNode;
	dedicated: boolean;
}) {
	const { logout } = useAuth();
	const [failed, set] = useState(false);
	const { hash } = useLocation();
	const current = sections.find(([id]) => hash === `#${id}`) ?? sections[0];
	const tenant = session.tenant_id;
	const actions = (
		<>
			{failed && <p role="alert">Sign out failed. Retry.</p>}
			<Button
				className={css.out}
				onClick={() => logout().catch(() => set(true))}
			>
				Sign out
			</Button>
		</>
	);
	if (!session.operator)
		return (
			<main className="max-w-xl mx-auto p-8 grid gap-5">
				{bar}
				<h1 className="text-2xl font-semibold">Access restricted</h1>
				<p>
					Sign in with a platform operator account and complete multi-factor
					authentication.
				</p>
				{!dedicated && <a href="/workspace">Back to workspace</a>}
				{actions}
			</main>
		);
	return (
		<div className={css.console}>
			<div className={css.top}>{bar}</div>
			<div className={css.layout}>
				<aside>
					<div className={css.identity}>
						<span>{session.tenant_name.slice(0, 1).toUpperCase()}</span>
						<div>
							<strong>{session.tenant_name}</strong>
							<small>Platform operator</small>
						</div>
					</div>
					<nav aria-label="Administration">
						{sections.map(([id, title, path]) => (
							<a
								key={id}
								href={`#${id}`}
								aria-current={id === current[0] ? "page" : undefined}
							>
								<svg
									aria-hidden="true"
									width="17"
									height="17"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth="1.7"
									fill="none"
									strokeLinecap="round"
									strokeLinejoin="round"
								>
									<path d={path} />
								</svg>
								{title}
							</a>
						))}
					</nav>
					<div className={css.footer}>
						{!dedicated && <a href="/workspace">← Workspace</a>}
						{actions}
					</div>
				</aside>
				<main key={current[0]}>
					<div className={css.crumb}>
						Administration <span>/</span> {current[1]}
					</div>
					<div className={css.heading}>
						<h1>{current[1]}</h1>
						<span className={css.verified}>✓ MFA verified</span>
					</div>
					{current[0] === "overview" ? (
						<Operations tenant={tenant} />
					) : current[0] === "members" ? (
						<Members tenant={tenant} self={session.membership_id} />
					) : current[0] === "roles" ? (
						<Roles tenant={tenant} />
					) : current[0] === "audit" ? (
						<History tenant={tenant} />
					) : (
						<div className={css.settings}>
							<Controls tenant={tenant} pricing={current[0] === "pricing"} />
						</div>
					)}
				</main>
			</div>
		</div>
	);
}
