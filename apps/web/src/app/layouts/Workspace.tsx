import { useInfiniteQuery } from "@tanstack/react-query";
import { lazy, type ReactNode, useState } from "react";
import { Link, useLocation } from "react-router";
import { ApiError, readAudit } from "../../shared/api-client/index.ts";
import { copy } from "../../shared/messages.ts";
import { auditKey } from "../../shared/query/query-keys.ts";
import { Button } from "../../shared/ui/index.tsx";
import { useAuth } from "../contexts/auth/index.tsx";
import { usePermission, useTenant } from "../contexts/tenant/index.tsx";
import styles from "./identity.module.css";

const Contacts = lazy(() => import("../../features/contacts/index.ts"));
function History({ user, tenant }: { user: string; tenant: string }) {
	const result = useInfiniteQuery({
		queryKey: auditKey(user, tenant),
		queryFn: ({ signal, pageParam }) => readAudit(tenant, pageParam, signal),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (last) => last.next_cursor,
		maxPages: 5,
	});
	if (result.isPending) return <p role="status">{copy.loadingEvents}</p>;
	if (result.isError)
		return (
			<p role="alert">
				{result.error instanceof ApiError && result.error.status === 403
					? copy.denied
					: copy.failed}
			</p>
		);
	const items = result.data.pages.flatMap((p) => p.items);
	return (
		<section>
			<h2 className="font-semibold text-xl mb-4">{copy.activity}</h2>
			{!items.length && <p>{copy.empty}</p>}
			<ul>
				{items.map((item) => (
					<li key={item.id} className={styles.row}>
						<span>
							{copy.actions[item.action as keyof typeof copy.actions] ??
								item.action}
						</span>
						<time dateTime={item.occurred_at}>
							{new Date(item.occurred_at).toLocaleString()}
						</time>
					</li>
				))}
			</ul>
			{result.hasNextPage && (
				<Button
					disabled={result.isFetching}
					onClick={() => result.fetchNextPage()}
				>
					{copy.more}
				</Button>
			)}
		</section>
	);
}
export default function Workspace({ bar }: { bar: ReactNode }) {
	const session = useTenant();
	const contacts = useLocation().pathname.startsWith("/contacts");
	const audit = usePermission("audit");
	const { logout } = useAuth();
	const [failed, setFailed] = useState(false);
	if (!session) return null;
	return (
		<main className={styles.workspace}>
			{bar}
			<section className={styles.top}>
				<div>
					<h1>{session.tenant_name}</h1>
					<p className="mt-2">{copy.roles[session.role]}</p>
				</div>
				<div>
					<Button onClick={() => logout().catch(() => setFailed(true))}>
						{copy.signout}
					</Button>
				</div>
			</section>
			{failed && <p role="alert">{copy.network}</p>}
			<Link
				className="inline-block mb-6 underline underline-offset-4"
				to={contacts ? "/" : "/contacts"}
			>
				{contacts ? copy.back : copy.contacts}
			</Link>
			{contacts ? (
				<Contacts
					key={session.membership_id}
					user={session.user_id}
					tenant={session.tenant_id}
					role={session.role}
				/>
			) : (
				audit && (
					<History
						key={session.tenant_id}
						user={session.user_id}
						tenant={session.tenant_id}
					/>
				)
			)}
		</main>
	);
}
