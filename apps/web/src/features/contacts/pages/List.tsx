import { contactId, contactParams } from "@saleslib/contracts/v1/contacts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { copy } from "../../../shared/messages.ts";
import { Search } from "../../../shared/records/Search.tsx";
import { Button, Select } from "../../../shared/ui/index.tsx";
import { listOptions, type Scope } from "../api/index.ts";
import { Detail } from "../components/Detail.tsx";
import styles from "./list.module.css";

export default function List(scope: Scope) {
	const { id } = useParams();
	const { search } = useLocation();
	const params = new URLSearchParams(search);
	const parsed = contactParams.safeParse(Object.fromEntries(params));
	if (
		!parsed.success ||
		params.size !== Object.keys(parsed.data).length ||
		(id && !contactId.safeParse(id).success)
	)
		return (
			<p role="alert">
				{copy.invalidView} <Link to="/contacts">{copy.contacts}</Link>
			</p>
		);
	return (
		<Page
			scope={scope}
			q={parsed.data.q}
			cursor={parsed.data.cursor}
			status={parsed.data.lifecycle_status}
			id={id}
		/>
	);
}
function Page({
	scope,
	q,
	cursor,
	status,
	id,
}: {
	scope: Scope;
	q?: string;
	cursor?: string;
	status?: string;
	id?: string;
}) {
	const location = useLocation();
	const navigate = useNavigate();
	const previous = location.state?.previous as string[] | undefined;
	function go(to?: string, history?: string[], filter = status) {
		const params = new URLSearchParams();
		if (q) params.set("q", q);
		if (to) params.set("cursor", to);
		if (filter) params.set("lifecycle_status", filter);
		navigate(
			{ pathname: "/contacts", search: params.toString() },
			{ state: { previous: history } },
		);
	}
	const result = useInfiniteQuery(listOptions(scope, cursor, status, q));
	const stale =
		result.isRefetchError && result.data && result.error instanceof TypeError;
	const rows = result.data?.pages[0].items ?? [];
	const root = useRef<HTMLElement>(null);
	const virtual = useVirtualizer({
		count: rows.length,
		getScrollElement: () => root.current,
		estimateSize: () => 72,
		overscan: 4,
	});
	const next = result.data?.pages[0].next_cursor;
	return (
		<section>
			<div className="flex flex-wrap items-center justify-between gap-3 mb-4">
				<h2 className="text-xl font-semibold">{copy.contacts}</h2>
				<Search label="Search contacts" />
				<Select
					className={styles.filter}
					label={copy.status}
					value={status ?? ""}
					onChange={(e) => go(undefined, [], e.target.value)}
				>
					<option value="">{copy.allStages}</option>
					{Object.entries(copy.stages).map(([value, label]) => (
						<option key={value} value={value}>
							{label}
						</option>
					))}
				</Select>
			</div>
			{id && <Detail scope={scope} id={id} />}
			{stale && <p role="status">{copy.refreshFailed}</p>}
			{result.isError && !stale ? (
				<p role="alert">
					{copy.contactError}{" "}
					<Button onClick={() => result.refetch()}>{copy.retry}</Button>
				</p>
			) : result.isPending ? (
				<p role="status">{copy.loadingContacts}</p>
			) : rows.length === 0 ? (
				<p role="status">
					{q ? "No contacts match your search." : copy.noContacts}
				</p>
			) : (
				<section
					className={styles.window}
					ref={root}
					// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need focus to scroll this list.
					tabIndex={0}
					aria-label={copy.contacts}
				>
					<ul style={{ height: virtual.getTotalSize(), position: "relative" }}>
						{virtual.getVirtualItems().map((item) => {
							const row = rows[item.index];
							const name = [row.first_name, row.last_name]
								.filter(Boolean)
								.join(" ");
							return (
								<li
									key={row.id}
									aria-setsize={rows.length}
									aria-posinset={item.index + 1}
									className={styles.row}
									style={{ transform: `translateY(${item.start}px)` }}
								>
									<Link
										to={{
											pathname: `/contacts/${row.id}`,
											search: location.search,
										}}
										state={location.state}
										aria-current={id === row.id ? "page" : undefined}
										className={styles.name}
									>
										<p className="truncate font-semibold">
											{name || copy.unnamed}
										</p>
										<p className={styles.email}>{row.email}</p>
									</Link>
									<span>{copy.stages[row.lifecycle_status]}</span>
								</li>
							);
						})}
					</ul>
				</section>
			)}
			<nav aria-label={copy.contacts} className="flex gap-3 mt-4 justify-end">
				{cursor && (
					<div>
						<Button
							disabled={result.isPending}
							onClick={() => go(previous?.at(-1), previous?.slice(0, -1))}
						>
							{previous?.length ? copy.previous : copy.firstPage}
						</Button>
					</div>
				)}
				{next && (
					<div>
						<Button
							onClick={() => go(next, [...(previous ?? []), cursor ?? ""])}
						>
							{copy.next}
						</Button>
					</div>
				)}
			</nav>
		</section>
	);
}
