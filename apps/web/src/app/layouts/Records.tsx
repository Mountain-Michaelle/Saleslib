import { type Resource, resources, uuid } from "@saleslib/contracts/v1/crm";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import { useEditor } from "../../shared/records/actions.tsx";
import { RecordDetail } from "../../shared/records/Detail.tsx";
import { nameOf, type Row, useData } from "../../shared/records/data.ts";
import {
	human,
	singular,
	titles,
	ui,
	verbs,
} from "../../shared/records/messages.ts";
import css from "../../shared/records/records.module.css";
import { Search } from "../../shared/records/Search.tsx";
import { Button, Select } from "../../shared/ui/index.tsx";
import { useTenant } from "../contexts/tenant/index.tsx";

const settings = resources.slice(5);
function money(row: Row, currencies: Row[]) {
	if (!row.amount_minor || !row.currency) return ui.noPrice;
	const digits = currencies.find(
		(r) => r.id === row.currency,
	)?.minor_unit_digits;
	if (typeof digits !== "number") return ui.loading;
	const raw = String(row.amount_minor),
		abs = raw.replace("-", "").padStart(digits + 1, "0");
	const whole = BigInt(digits ? abs.slice(0, -digits) : abs);
	return `${row.currency} ${raw.startsWith("-") ? "−" : ""}${whole.toLocaleString("en-US")}${digits ? `.${abs.slice(-digits)}` : ""}`;
}
function List({ name }: { name: Resource }) {
	const [search, update] = useSearchParams(),
		session = useTenant(),
		open = useEditor();
	const cursor = search.get("cursor"),
		deals = name === "deals",
		board = deals && search.get("view") !== "list";
	const pipes = useData(
		"pipelines?limit=200",
		deals || name === "pipeline-stages",
	);
	const stages = useData("pipeline-stages?limit=200", deals);
	const currencies = useData("currencies", deals);
	const pipelines = pipes.data?.items ?? [];
	const current =
		search.get("pipeline") ||
		String((pipelines.find((r) => r.is_default) || pipelines[0])?.id ?? "");
	const searchable = !settings.includes(name),
		state = search.get("status") ?? "",
		q = search.get("q") ?? "";
	const list = useData(
		name +
			"?limit=50" +
			(searchable && q ? `&q=${encodeURIComponent(q)}` : "") +
			(state ? `&status=${encodeURIComponent(state)}` : "") +
			(name === "tasks" && search.get("overdue") === "true"
				? "&overdue=true"
				: "") +
			(cursor && uuid.safeParse(cursor).success ? `&cursor=${cursor}` : "") +
			(board && current ? `&pipeline_id=${encodeURIComponent(current)}` : ""),
		!board || !!current || pipes.isSuccess,
	);
	const rows = list.data?.items ?? [];
	const columns = (stages.data?.items ?? [])
		.filter((s) => s.pipeline_id === current)
		.sort((a, b) => Number(a.position) - Number(b.position));
	const admin = session?.role === "admin" || session?.role === "owner";
	const create = settings.includes(name)
		? name !== "tenant-settings" &&
			(admin ||
				(session?.role === "manager" &&
					["tags", "lead-sources"].includes(name)))
		: session?.role !== "read_only";
	function change(k: string, v: string) {
		const params = new URLSearchParams(search);
		params.delete("cursor");
		if (k === "status") {
			params.delete("overdue");
			if (v === "overdue") {
				params.set("overdue", "true");
				v = "";
			}
		}
		if (v) params.set(k, v);
		else params.delete(k);
		update(params);
	}
	function line(row: Row) {
		const status =
			row.status ||
			row.kind ||
			row.industry ||
			row.domain ||
			row.priority ||
			row.timezone;
		const when = row.due_at || row.timeline_at;
		return (
			<Link
				className={board ? css.card : css.line}
				key={String(row.id)}
				to={`/${name}/${row.id}`}
			>
				<strong>{nameOf(row)}</strong>
				{deals && <span>{money(row, currencies.data?.items ?? [])}</span>}
				{status && <span className={css.pill}>{human(String(status))}</span>}
				{row.is_default && <span>{ui.default}</span>}
				{when && <time>{new Date(String(when)).toLocaleDateString()}</time>}
			</Link>
		);
	}
	return (
		<>
			<div className={css.title}>
				<h2>{titles[name]}</h2>
				{searchable && (
					<Search key={name} label={`Search ${titles[name].toLowerCase()}`} />
				)}
				{(name === "tasks" || name === "activities") && (
					<Select
						label="Status"
						className={css.secondary}
						value={search.get("overdue") === "true" ? "overdue" : state}
						onChange={(e) => change("status", e.target.value)}
					>
						<option value="">All statuses</option>
						{(name === "tasks"
							? ["open", "overdue", "done", "cancelled"]
							: ["planned", "completed", "cancelled"]
						).map((s) => (
							<option value={s} key={s}>
								{human(s)}
							</option>
						))}
					</Select>
				)}
				<div className={css.tools}>
					{deals && (
						<>
							<Button
								aria-pressed={board}
								className={css.secondary}
								onClick={() => change("view", "board")}
							>
								{ui.board}
							</Button>
							<Button
								aria-pressed={!board}
								className={css.secondary}
								onClick={() => change("view", "list")}
							>
								{ui.list}
							</Button>
							{board && pipelines.length > 0 && (
								<Select
									label={titles.pipelines}
									value={current}
									onChange={(e) => change("pipeline", e.target.value)}
								>
									{pipelines.map((p) => (
										<option key={String(p.id)} value={String(p.id)}>
											{p.name}
										</option>
									))}
								</Select>
							)}
						</>
					)}
					{create && (
						<Button
							className={css.primary}
							onClick={() =>
								open({
									action: "create",
									name,
									initial: current ? { pipeline_id: current } : undefined,
								})
							}
						>
							+ {verbs.create} {singular[name]}
						</Button>
					)}
				</div>
			</div>
			{list.isError || pipes.isError || stages.isError ? (
				<p role="alert">{ui.error}</p>
			) : list.isPending ? (
				<p role="status">{ui.loading}</p>
			) : !rows.length && (q || state || search.get("overdue")) ? (
				<div className={css.empty}>
					<h3>No matches</h3>
					<Button className={css.text} onClick={() => update({})}>
						Clear filters
					</Button>
				</div>
			) : board && columns.length ? (
				<div className={css.board}>
					{columns.map((s) => (
						<section key={String(s.id)}>
							<h3>
								{s.name}
								<span>{rows.filter((r) => r.stage_id === s.id).length}</span>
							</h3>
							{rows.filter((r) => r.stage_id === s.id).map(line)}
							{create && (
								<Button
									className={css.text}
									onClick={() =>
										open({
											action: "create",
											name,
											initial: { stage_id: s.id, pipeline_id: current },
										})
									}
								>
									+ {singular.deals}
								</Button>
							)}
						</section>
					))}
				</div>
			) : rows.length ? (
				<div className={css.list}>{rows.map(line)}</div>
			) : (
				<div className={css.empty}>
					<h3>{ui.empty}</h3>
					{admin && (name === "pipelines" || deals) && !pipelines.length && (
						<>
							<p>{ui.setupHint}</p>
							<Button
								className={css.secondary}
								onClick={() => open({ name: "pipelines", action: "samples" })}
							>
								{verbs.samples}
							</Button>
						</>
					)}
				</div>
			)}
			<div className={css.tools}>
				{cursor && (
					<Button
						className={css.secondary}
						onClick={() => change("cursor", "")}
					>
						{ui.firstPage}
					</Button>
				)}
				{list.data?.next_cursor && (
					<Button
						className={css.secondary}
						onClick={() => change("cursor", list.data.next_cursor ?? "")}
					>
						{ui.next}
					</Button>
				)}
			</div>
		</>
	);
}
export default function Records() {
	const { id } = useParams();
	const name = useLocation().pathname.split("/")[1] as Resource;
	if (!resources.includes(name) || (id && !uuid.safeParse(id).success))
		return <p>{ui.missing}</p>;
	return (
		<>
			{settings.includes(name) && (
				<nav className={css.tabs} aria-label={ui.settings}>
					{settings.map((n) => (
						<Link
							key={n}
							aria-current={name === n ? "page" : undefined}
							to={`/${n}`}
						>
							{titles[n]}
						</Link>
					))}
				</nav>
			)}
			{id ? (
				<RecordDetail name={name} id={id} />
			) : (
				<List key={name} name={name} />
			)}
		</>
	);
}
