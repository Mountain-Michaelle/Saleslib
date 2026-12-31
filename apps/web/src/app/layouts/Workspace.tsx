import { contactPage } from "@saleslib/contracts/v1/contacts";
import { tasksPage } from "@saleslib/contracts/v1/tasks";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
	lazy,
	type ReactNode,
	Suspense,
	useEffect,
	useRef,
	useState,
} from "react";
import { Link, NavLink, useLocation } from "react-router";
import { ApiError, readAudit, request } from "../../shared/api-client/index.ts";
import { copy } from "../../shared/messages.ts";
import { auditKey, recordKey } from "../../shared/query/query-keys.ts";
import { Editors, useEditor } from "../../shared/records/actions.tsx";
import css from "../../shared/records/records.module.css";
import { Button } from "../../shared/ui/index.tsx";
import { useAuth } from "../contexts/auth/index.tsx";
import { usePermission, useTenant } from "../contexts/tenant/index.tsx";
import styles from "./identity.module.css";

const Transfers = lazy(() => import("../../features/imports/index.tsx"));
const Report = lazy(() => import("./Report.tsx"));
const LeadForms = lazy(() => import("../../features/leads/index.tsx"));
const Billing = lazy(() => import("../../features/billing/index.tsx"));
const Alerts = lazy(() => import("../../features/notifications/index.tsx"));
const Records = lazy(() => import("./Records.tsx"));
function Inbox({ tasks = false }: { tasks?: boolean }) {
	const session = useTenant();
	const path = tasks
		? "tasks?limit=5&overdue=true"
		: "contacts?limit=5&lifecycle_status=new";
	const tenant = session?.tenant_id ?? "";
	const result = useQuery({
		queryKey: recordKey(
			session?.user_id ?? "",
			tenant,
			session?.role ?? "",
			path,
		),
		enabled: !!session,
		queryFn: async ({ signal }) => {
			const { data } = await request(path, { signal }, tenant);
			return tasks
				? tasksPage.parse(data).items.map((t) => ({
						href: `/tasks/${t.id}`,
						label: t.title,
						detail: t.due_at ? new Date(t.due_at).toLocaleDateString() : "",
					}))
				: contactPage.parse(data).items.map((c) => ({
						href: `/contacts/${c.id}`,
						label:
							[c.first_name, c.last_name].filter(Boolean).join(" ") ||
							c.email ||
							"Contact",
						detail: "",
					}));
		},
	});
	return (
		<section className="mb-6">
			<h2 className="font-semibold text-xl mb-4">
				{tasks ? "Overdue tasks" : "New leads"}
			</h2>
			{result.isError ? (
				<p role="alert">{copy.failed}</p>
			) : result.isPending ? (
				<p>…</p>
			) : result.data.length ? (
				<ul>
					{result.data.map((r) => (
						<li key={r.href} className={styles.row}>
							<Link className={css.text} to={r.href}>
								{r.label}
							</Link>
							{r.detail}
						</li>
					))}
				</ul>
			) : (
				<p>{tasks ? "No overdue tasks." : "No new leads."}</p>
			)}
		</section>
	);
}
function Add() {
	const menu = useRef<HTMLDetailsElement>(null);
	useEffect(() => {
		const handle = (e: KeyboardEvent) => {
			const el = menu.current;
			if (!el) return;
			if (e.altKey && e.key.toLowerCase() === "n") {
				e.preventDefault();
				el.open = true;
				el.querySelector("button")?.focus();
			}
			if (e.key === "Escape" && el.open) {
				el.open = false;
				el.querySelector("summary")?.focus();
			}
		};
		window.addEventListener("keydown", handle);
		return () => window.removeEventListener("keydown", handle);
	}, []);
	const open = useEditor();
	return (
		<details ref={menu} className={css.quick}>
			<summary title="Alt + N" aria-keyshortcuts="Alt+N">
				+ Quick add
			</summary>
			<div>
				{(
					["contacts", "accounts", "deals", "tasks", "activities"] as const
				).map((name, i) => (
					<Button
						key={name}
						className={css.text}
						onClick={(event) => {
							event.currentTarget.closest("details")?.removeAttribute("open");
							open({ name, action: "create" });
						}}
					>
						{["Contact", "Account", "Deal", "Task", "Activity"][i]}
					</Button>
				))}
			</div>
		</details>
	);
}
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
	const path = useLocation().pathname;
	const contacts = path.startsWith("/contacts");
	const audit = usePermission("audit");
	const { logout } = useAuth();
	const [failed, setFailed] = useState(false);
	if (!session) return null;
	return (
		<Editors
			tenant={session.tenant_id}
			key={session.membership_id + session.role}
		>
			<main className={styles.workspace}>
				{bar}
				<section className={css.bar}>
					<div>
						<h1>{session.tenant_name}</h1>
						<span>{copy.roles[session.role]}</span>
					</div>
					<div className={css.tools}>
						{!["suspended", "cancelling"].includes(
							session.tenant_status ?? "",
						) &&
							session.role !== "read_only" && <Add />}
						<Button
							className={css.secondary}
							onClick={() => logout().catch(() => setFailed(true))}
						>
							{copy.signout}
						</Button>
					</div>
				</section>
				{failed && <p role="alert">{copy.network}</p>}
				<nav className={css.tabs} aria-label="Navigation">
					{[
						["/workspace", copy.back],
						["/contacts", copy.contacts],
						["/accounts", "Accounts"],
						["/deals", "Deals"],
						["/tasks", "Tasks"],
						["/activities", "Activities"],
						["/notifications", "Notifications"],
						...(session.operator ? [["/admin", "Admin"]] : []),
						...(session.role === "owner" ? [["/billing", "Billing"]] : []),
						...(["owner", "admin", "manager"].includes(session.role)
							? [["/transfers", "Transfers"]]
							: []),
						...(["owner", "admin"].includes(session.role)
							? [["/lead-forms", "Lead forms"]]
							: []),
						["/pipelines", "Settings"],
					].map(([url, label]) => (
						<NavLink end={url === "/workspace"} key={url} to={url}>
							{label}
						</NavLink>
					))}
				</nav>
				{session.tenant_status && session.tenant_status !== "active" && (
					<p role="status" className="border p-4 my-4 rounded-lg">
						{session.tenant_status === "past_due"
							? "Payment overdue. Contact your workspace owner."
							: "Workspace is read-only. Exports remain available to authorized members."}
					</p>
				)}
				{path === "/lead-forms" ? (
					<LeadForms
						tenant={session.tenant_id}
						member={session.membership_id}
					/>
				) : path === "/billing" ? (
					<Billing tenant={session.tenant_id} />
				) : path === "/transfers" ? (
					<Transfers />
				) : path === "/notifications" ? (
					<Alerts />
				) : contacts ? (
					<Contacts
						key={session.membership_id}
						user={session.user_id}
						tenant={session.tenant_id}
						role={session.role}
					/>
				) : path !== "/workspace" ? (
					<Records />
				) : (
					<>
						<Inbox tasks />
						<Inbox />
						{audit && (
							<History
								key={session.tenant_id}
								user={session.user_id}
								tenant={session.tenant_id}
							/>
						)}
					</>
				)}
				<Suspense fallback={null}>
					{session.reporting ? (
						<Report tenant={session.tenant_id} />
					) : (
						<a href="/status">Service status</a>
					)}
				</Suspense>
			</main>
		</Editors>
	);
}
