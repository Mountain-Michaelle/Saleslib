import type { receipt } from "@saleslib/contracts/v1/crm";
import { useQueryClient } from "@tanstack/react-query";
import {
	createContext,
	lazy,
	type ReactNode,
	Suspense,
	useContext,
	useEffect,
	useState,
} from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "../ui/index.tsx";
import type { Editor } from "./data.ts";
import { ui } from "./messages.ts";
import css from "./records.module.css";

const Form = lazy(() => import("./Editor.tsx"));
const Actions = createContext<((item: Editor) => void) | null>(null);
export function useEditor() {
	const action = useContext(Actions);
	if (!action) throw Error("Missing editor");
	return action;
}
export function Editors({
	tenant,
	children,
}: {
	tenant: string;
	children: ReactNode;
}) {
	const [active, set] = useState<Editor>();
	const [notice, notify] = useState<{
		text: string;
		undo?: Editor;
		deal?: string;
	}>();
	useEffect(() => {
		if (!notice || notice.undo || notice.deal) return;
		const timer = setTimeout(() => notify(undefined), 3500);
		return () => clearTimeout(timer);
	}, [notice]);
	const queries = useQueryClient(),
		navigate = useNavigate();
	function close() {
		set(undefined);
		void queries.invalidateQueries({
			predicate: (q) => q.queryKey[1] === tenant,
		});
	}
	function success(r: ReturnType<typeof receipt.parse>) {
		if (!active) return;
		const { action, name } = active;
		const undo =
			action === "delete" && name !== "pipeline-stages"
				? {
						name,
						row: { id: r.id, version: r.version },
						action: "restore" as const,
					}
				: undefined;
		notify({
			text: r.duplicate
				? ui.duplicate
				: r.deal_id
					? ui.converted
					: r.moved_tasks
						? `${ui.moved}: ${r.moved_tasks}`
						: action === "delete"
							? ui.deleted
							: ui.saved,
			undo,
			deal: r.deal_id,
		});
		close();
		if (action === "delete") navigate(`/${name}`);
		else if (action === "create" || action === "restore")
			navigate(`/${name}/${r.id}`);
		else if (action === "assign") navigate(`/${name}`);
	}
	return (
		<Actions.Provider value={set}>
			{notice && (
				<div className={css.notice} role="status">
					<span>{notice.text}</span>
					{notice.undo && (
						<Button className={css.text} onClick={() => set(notice.undo)}>
							{ui.undo}
						</Button>
					)}
					{notice.deal && <Link to={`/deals/${notice.deal}`}>{ui.deal}</Link>}
					<Button
						className={css.icon}
						aria-label={ui.close}
						onClick={() => notify(undefined)}
					>
						×
					</Button>
				</div>
			)}
			{children}
			{active && (
				<Suspense fallback={<p role="status">{ui.loading}</p>}>
					<Form item={active} tenant={tenant} close={close} success={success} />
				</Suspense>
			)}
		</Actions.Provider>
	);
}
