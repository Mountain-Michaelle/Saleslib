import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router";
import { copy } from "../../../shared/messages.ts";
import { detailOptions, type Scope } from "../api/index.ts";
import styles from "../pages/list.module.css";
export function Detail({ scope, id }: { scope: Scope; id: string }) {
	const location = useLocation();
	const result = useQuery(detailOptions(scope, id));
	const row = result.data;
	return (
		<section aria-label={copy.details} className={styles.detail}>
			<div className="flex justify-between gap-3 items-center mb-3 flex-wrap">
				<h3 className="font-semibold">{copy.details}</h3>
				<Link
					className="underline underline-offset-4"
					to={{ pathname: "/contacts", search: location.search }}
					state={location.state}
				>
					{copy.close}
				</Link>
			</div>
			<div aria-live="polite">
				{result.isPending ? (
					copy.loadingContacts
				) : result.isError || !row ? (
					copy.unavailable
				) : (
					<>
						<p className="font-semibold text-lg">
							{[row.first_name, row.last_name].filter(Boolean).join(" ") ||
								copy.unnamed}
						</p>
						<p>{row.email}</p>
						<p className="mt-2">
							{copy.status} · {copy.stages[row.lifecycle_status]}
						</p>
					</>
				)}
			</div>
		</section>
	);
}
