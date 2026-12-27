import { Link, useLocation } from "react-router";
import { copy } from "../../../shared/messages.ts";
import { RecordDetail } from "../../../shared/records/Detail.tsx";
import type { Scope } from "../api/index.ts";
import styles from "../pages/list.module.css";
export function Detail({ id }: { scope: Scope; id: string }) {
	const location = useLocation();
	return (
		<section className={styles.detail} aria-label={copy.details}>
			<Link
				className="underline underline-offset-4"
				to={{ pathname: "/contacts", search: location.search }}
				state={location.state}
			>
				{copy.close}
			</Link>
			<RecordDetail name="contacts" id={id} />
		</section>
	);
}
