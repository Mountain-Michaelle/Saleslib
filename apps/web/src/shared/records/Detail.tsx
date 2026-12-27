import { actions, type Resource } from "@saleslib/contracts/v1/crm";
import { Link } from "react-router";
import { useTenant } from "../../app/contexts/tenant/index.tsx";
import { Button } from "../ui/index.tsx";
import { useEditor } from "./actions.tsx";
import { nameOf, type Row, useDetail } from "./data.ts";
import { human, titles, ui, verbs } from "./messages.ts";
import css from "./records.module.css";
export function timeline(
	items: Row[],
	name: "tasks" | "activities" | "contacts" | "deals",
) {
	return (
		<section>
			<h3>
				{name === "tasks"
					? ui.tasks
					: name === "activities"
						? ui.timeline
						: titles[name]}
			</h3>
			{!items.length && <p>{ui.noActivity}</p>}
			{items.map((r) => (
				<Link key={String(r.id)} className={css.line} to={`/${name}/${r.id}`}>
					<strong>{nameOf(r)}</strong>
					<span>{r.status && human(String(r.status))}</span>
				</Link>
			))}
		</section>
	);
}
export function RecordDetail({ name, id }: { name: Resource; id: string }) {
	const session = useTenant(),
		open = useEditor();
	const data = useDetail(name, id);
	if (data.isPending) return <p role="status">{ui.loading}</p>;
	if (!data.data || data.isError) return <p role="alert">{ui.missing}</p>;
	const {
		record: r,
		permissions,
		tasks,
		timeline: activities,
		history,
		tags,
	} = data.data;
	const parent =
		name === "contacts"
			? "contact_id"
			: name === "accounts"
				? "account_id"
				: name === "deals"
					? "deal_id"
					: null;
	const writable = session?.role !== "read_only";
	return (
		<div className={css.detail}>
			<div className={css.title}>
				<h2>{nameOf(r)}</h2>
				{name !== "contacts" && <Link to={`/${name}`}>← {titles[name]}</Link>}
			</div>
			<div className={css.tools}>
				{actions
					.filter(
						(a) => permissions.includes(a) && a !== "untag" && a !== "delete",
					)
					.map((a) => (
						<Button
							key={a}
							className={a === "update" ? css.primary : css.secondary}
							onClick={() => open({ name, action: a, row: r })}
						>
							{verbs[a]}
						</Button>
					))}
				{parent && writable && (
					<>
						<Button
							className={css.secondary}
							onClick={() =>
								open({
									name: "activities",
									action: "create",
									initial: { [parent]: id },
								})
							}
						>
							{ui.connect}
						</Button>
						<Button
							className={css.secondary}
							onClick={() =>
								open({
									name: "tasks",
									action: "create",
									initial: { [parent]: id },
								})
							}
						>
							{ui.createTask}
						</Button>
					</>
				)}
				{permissions.includes("delete") && (
					<Button
						className={css.text}
						onClick={() => open({ name, action: "delete", row: r })}
					>
						{verbs.delete}
					</Button>
				)}
			</div>
			<div className={css.tools}>
				{r.phone_e164 && <a href={`tel:${r.phone_e164}`}>{ui.phone}</a>}
				{r.email && <a href={`mailto:${r.email}`}>{ui.email}</a>}
				{r.whatsapp_e164 && (
					<a href={`https://wa.me/${String(r.whatsapp_e164).slice(1)}`}>
						{ui.message}
					</a>
				)}
				{tags.map((tag) =>
					permissions.includes("untag") ? (
						<Button
							key={String(tag.id)}
							className={css.pill}
							onClick={() =>
								open({
									name,
									action: "untag",
									row: r,
									initial: { tag_id: tag.id },
								})
							}
						>
							{tag.name} ×
						</Button>
					) : (
						<span key={String(tag.id)}>{tag.name}</span>
					),
				)}
			</div>
			<dl className={css.properties}>
				{Object.entries(r)
					.filter(
						([k, v]) =>
							v != null &&
							k !== "id" &&
							k !== "version" &&
							!k.endsWith("_id") &&
							k !== "created_by",
					)
					.map(([k, v]) => (
						<div key={k}>
							<dt>{human(k)}</dt>
							<dd>
								{typeof v === "boolean"
									? v
										? ui.yes
										: ui.no
									: k.endsWith("_at")
										? new Date(String(v)).toLocaleString()
										: String(v)}
							</dd>
						</div>
					))}
			</dl>
			{history.length > 0 && (
				<section>
					<h3>{ui.history}</h3>
					{history.map((r) => (
						<div className={css.line} key={String(r.deal_version)}>
							<strong>{r.name}</strong>
							<span>{new Date(String(r.changed_at)).toLocaleString()}</span>
						</div>
					))}
				</section>
			)}
			{parent && (
				<div className={css.two}>
					{timeline(activities, "activities")}
					{timeline(tasks, "tasks")}
					{data.data.contacts.length > 0 &&
						timeline(data.data.contacts, "contacts")}
					{data.data.deals.length > 0 && timeline(data.data.deals, "deals")}
				</div>
			)}
		</div>
	);
}
