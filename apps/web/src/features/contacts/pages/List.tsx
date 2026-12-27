import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef, useState } from "react";
import { readContacts } from "../../../shared/api-client/index.ts";
import { copy } from "../../../shared/messages.ts";
import { contactsKey } from "../../../shared/query/query-keys.ts";
import { Button } from "../../../shared/ui/index.tsx";
import styles from "./list.module.css";

export default function List({
	user,
	tenant,
	role,
}: {
	user: string;
	tenant: string;
	role: string;
}) {
	const [pages, setPages] = useState<string[]>([]);
	const cursor = pages.at(-1);
	const result = useQuery({
		queryKey: contactsKey(user, tenant, role, cursor),
		queryFn: ({ signal }) => readContacts(tenant, cursor, signal),
		gcTime: 60000,
	});
	const rows = result.data?.items ?? [];
	const root = useRef<HTMLElement>(null);
	const virtual = useVirtualizer({
		count: rows.length,
		getScrollElement: () => root.current,
		estimateSize: () => 72,
		overscan: 4,
	});
	const next = result.data?.next_cursor;
	return (
		<section>
			<h2 className="text-xl font-semibold mb-4">{copy.contacts}</h2>
			{result.isError ? (
				<p role="alert">
					{copy.contactError}{" "}
					<Button onClick={() => result.refetch()}>{copy.retry}</Button>
				</p>
			) : result.isPending ? (
				<p role="status">{copy.loading}</p>
			) : rows.length === 0 ? (
				<p>{copy.noContacts}</p>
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
									<div className="min-w-0">
										<p className="truncate font-semibold">
											{name || copy.unnamed}
										</p>
										<p className={styles.email}>{row.email}</p>
									</div>
									<span>{copy.stages[row.lifecycle_status]}</span>
								</li>
							);
						})}
					</ul>
				</section>
			)}
			<nav aria-label={copy.contacts} className="flex gap-3 mt-4 justify-end">
				{pages.length > 0 && (
					<div>
						<Button
							disabled={result.isPending}
							onClick={() => setPages((p) => p.slice(0, -1))}
						>
							{copy.previous}
						</Button>
					</div>
				)}
				{next && (
					<div>
						<Button onClick={() => setPages((p) => [...p, next])}>
							{copy.next}
						</Button>
					</div>
				)}
			</nav>
		</section>
	);
}
