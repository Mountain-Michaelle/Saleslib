import {
	commandSchema,
	fields,
	overview,
	type receipt,
} from "@saleslib/contracts/v1/crm";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { ApiError, request } from "../api-client/index.ts";
import { Button, Input, Select, TextArea } from "../ui/index.tsx";
import { type Editor, nameOf, type Row, submit, useData } from "./data.ts";
import { human, singular, ui, verbs } from "./messages.ts";
import css from "./records.module.css";

const options: Record<string, string[]> = {
	lifecycle_status: ["new", "contacted", "qualified", "lost"],
	status: ["completed", "planned"],
	type: ["note", "call", "meeting", "email"],
	direction: ["none", "inbound", "outbound"],
	priority: ["normal", "high", "low"],
	purpose: ["marketing_email", "marketing_whatsapp", "other"],
	action: ["granted", "withdrawn"],
};
const lookups: Record<string, string> = {
	account_id: "accounts",
	contact_id: "contacts",
	deal_id: "deals",
	source_id: "lead-sources",
	assignee_id: "members",
	owner_id: "members",
	team_id: "teams",
	tag_id: "tags",
	pipeline_id: "pipelines",
	stage_id: "pipeline-stages",
	currency: "currencies",
	default_currency: "currencies",
};
const boolean = ["is_default", "is_active", "move_open_tasks"];
const numbers = ["position", "probability", "duration_minutes"];
const large = ["description", "body", "notes", "labels", "business_hours"];
const required = [
	"title",
	"name",
	"position",
	"probability",
	"pipeline_id",
	"stage_id",
	"tag_id",
	"owner_id",
	"consent_text_version",
];
function keys({ name, action, row }: Editor) {
	if (action === "create" || action === "update") {
		const base = Object.keys(fields[name]).flatMap((k) =>
			k === "amount" ? ["amount_minor", "currency"] : [k],
		);
		if (action === "create") {
			if (name === "deals") base.splice(1, 0, "pipeline_id", "stage_id");
			if (name === "tasks") base.unshift("assignee_id");
			if (name === "activities") base.unshift("status");
			if (name === "pipeline-stages") base.unshift("pipeline_id");
		}
		return row?.lifecycle_status === "converted"
			? base.filter((k) => k !== "lifecycle_status")
			: base;
	}
	if (action === "assign")
		return name === "tasks"
			? ["assignee_id"]
			: ["owner_id", "team_id", "move_open_tasks"];
	if (action === "move-stage")
		return ["pipeline_id", "stage_id", "lost_reason"];
	if (action === "convert")
		return [
			"title",
			"pipeline_id",
			"stage_id",
			"account_id",
			"account_name",
			"amount_minor",
			"currency",
			"expected_close_date",
		];
	if (action === "tag" || action === "untag") return ["tag_id"];
	if (action === "consent")
		return ["purpose", "action", "consent_text_version"];
	return [];
}
function inputValue(k: string, v: Row[string]) {
	if (k.endsWith("_at") && v) {
		const d = new Date(String(v));
		return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
			.toISOString()
			.slice(0, 16);
	}
	return v ?? k === "is_active";
}
function formValues(item: Editor) {
	const values: Record<string, string | boolean> = {};
	for (const k of keys(item)) {
		const v = item.initial?.[k] ?? item.row?.[k];
		values[k] = boolean.includes(k)
			? Boolean(v ?? k === "is_active")
			: v == null
				? String(
						(
							{
								kind: item.name === "pipeline-stages" ? "open" : "ad",
								action: "granted",
								purpose: "marketing_email",
								type: "note",
								status: "completed",
								direction: "none",
								priority: "normal",
								lifecycle_status: "new",
							} as Record<string, string>
						)[k] ?? "",
					)
				: String(inputValue(k, v));
	}
	return values;
}
type Values = ReturnType<typeof formValues>;
function Lookup({
	field,
	initial,
	pipe,
	change,
	mandatory,
}: {
	field: string;
	initial: string;
	pipe: string;
	change: (v: string) => void;
	mandatory: boolean;
}) {
	const [cursor, setCursor] = useState("");
	const data = useData(
		`${lookups[field]}?limit=200${cursor ? `&cursor=${cursor}` : ""}`,
	);
	const [value, setValue] = useState(initial);
	const list = (data.data?.items ?? []).filter(
		(row) => field !== "stage_id" || row.pipeline_id === pipe,
	);
	const selected = list.some((r) => r.id === value);
	return (
		<>
			<Select
				id={`field-${field}`}
				label={human(field)}
				value={value}
				required={mandatory}
				onChange={(e) => {
					setValue(e.target.value);
					change(e.target.value);
				}}
			>
				<option value="">
					{data.isPending
						? ui.loading
						: data.isError
							? ui.cantLoad
							: mandatory
								? ui.select
								: ui.none}
				</option>
				{value && !selected && <option value={value}>{ui.current}</option>}
				{list.map((row) => (
					<option key={String(row.id)} value={String(row.id)}>
						{nameOf(row)}
					</option>
				))}
			</Select>
			{data.data?.next_cursor && (
				<Button
					className={css.text}
					onClick={() => setCursor(data.data?.next_cursor ?? "")}
				>
					{ui.next}
				</Button>
			)}
			{cursor && (
				<Button className={css.text} onClick={() => setCursor("")}>
					{ui.firstPage}
				</Button>
			)}
		</>
	);
}
function payload(item: Editor, values: Values, base: Values, version: unknown) {
	const data: Record<string, unknown> = version ? { version } : {};
	for (const k of keys(item)) {
		const v = values[k];
		if (k === "currency" || k === "amount_minor") continue;
		if (item.action === "update" && v === base[k]) continue;
		if (v === "" || v === undefined) {
			if (item.action === "update" || k === "team_id") data[k] = null;
			continue;
		}
		data[k] = numbers.includes(k)
			? Number(v)
			: k.endsWith("_at")
				? new Date(String(v)).toISOString()
				: k === "labels" || k === "business_hours"
					? JSON.parse(String(v))
					: v;
	}
	if (
		values.amount_minor !== base.amount_minor ||
		values.currency !== base.currency
	) {
		data.amount =
			values.amount_minor || values.currency
				? { amount_minor: values.amount_minor, currency: values.currency }
				: null;
	}
	return data;
}
type Props = {
	tenant: string;
	item: Editor;
	close: () => void;
	success: (r: ReturnType<typeof receipt.parse>) => void;
};
export default function Form({ tenant, item, close, success }: Props) {
	const { action, name, row } = item;
	const dialog = useRef<HTMLDialogElement>(null);
	const [version, setVersion] = useState(row?.version);
	const [error, setError] = useState("");
	const [conflict, setConflict] = useState<Row>();
	const [uncertain, setUncertain] = useState(false);
	const [invalid, setInvalid] = useState<string[]>([]);
	const pending = useRef<{ body: Record<string, unknown>; key: string } | null>(
		null,
	);
	const base = formValues(item);
	const {
		register,
		watch,
		setValue,
		handleSubmit,
		formState: { isSubmitting },
	} = useForm<Values>({ defaultValues: base });
	const pipe = String(watch("pipeline_id") || "");
	const values = watch();
	useEffect(() => {
		const el = dialog.current;
		el?.showModal();
		return () => el?.close();
	}, []);
	const send = handleSubmit(async (values) => {
		setError("");
		setInvalid([]);
		try {
			if (!pending.current) {
				const body = payload(item, values, base, version);
				if (action !== "samples") {
					const parsed = commandSchema(name, action).safeParse(body);
					if (!parsed.success) {
						const bad = parsed.error.issues.map((i) => String(i.path[0]));
						setInvalid(bad);
						setError(`${ui.invalid} ${bad.map(human).join(", ")}`);
						return;
					}
				}
				pending.current = { key: crypto.randomUUID(), body };
			}
			const res = await submit(
				tenant,
				item,
				pending.current.body,
				pending.current.key,
			);
			pending.current = null;
			success(res);
		} catch (e) {
			if (e instanceof SyntaxError || e instanceof RangeError) {
				setError(ui.invalid);
				return;
			}
			if (
				!(e instanceof ApiError) ||
				e.status >= 500 ||
				e.message === "in_progress"
			) {
				setUncertain(true);
				setError(ui.unknown);
				return;
			}
			pending.current = null;
			setUncertain(false);
			if (e.message === "version_conflict" && row) {
				try {
					const fresh = await request(`${name}/${row.id}/overview`, {}, tenant);
					setConflict(overview.parse(fresh.data).record);
				} catch {
					setError(ui.missing);
				}
				return;
			}
			setError(
				e.message === "assignment_denied"
					? ui.assignment
					: e.message === "contact_identity_required"
						? ui.contactHint
						: e.message === "limit_reached"
							? ui.limited
							: e.status === 403
								? ui.forbidden
								: e.status === 404
									? ui.missing
									: human(e.message),
			);
		}
	});
	const title =
		action === "create" || action === "update" || action === "delete"
			? `${verbs[action]} ${singular[name]}`
			: verbs[action];
	return (
		<dialog
			ref={dialog}
			className={css.dialog}
			aria-labelledby="editor-title"
			onCancel={(e) => {
				e.preventDefault();
				if (!isSubmitting) close();
			}}
		>
			<form onSubmit={send}>
				<header>
					<h2 id="editor-title">{title}</h2>
					<Button
						aria-label={ui.close}
						disabled={isSubmitting}
						className={css.icon}
						onClick={close}
					>
						×
					</Button>
				</header>
				<div className={css.scroll}>
					{action === "samples" && <p>{ui.sample}</p>}
					{action === "delete" && (
						<p>
							{nameOf(row ?? {})} · {ui.confirm}
						</p>
					)}
					{name === "contacts" && action === "create" && (
						<p>{ui.contactHint}</p>
					)}
					<fieldset disabled={isSubmitting || uncertain} className={css.form}>
						{keys(item).map((k) => {
							const isBool = boolean.includes(k);
							const choices =
								k === "kind"
									? name === "pipeline-stages"
										? ["open", "won", "lost"]
										: ["ad", "form", "referral", "walk_in", "other"]
									: options[k];
							const mandatory =
								required.includes(k) ||
								(k === "assignee_id" && action === "assign");
							const type = k.endsWith("_at")
								? "datetime-local"
								: k.endsWith("_date")
									? "date"
									: k === "email"
										? "email"
										: numbers.includes(k)
											? "number"
											: "text";
							return (
								<label
									htmlFor={`field-${k}`}
									key={k}
									className={large.includes(k) || isBool ? css.full : ""}
								>
									{!isBool && human(k)}
									{lookups[k] ? (
										<Lookup
											key={k === "stage_id" ? pipe : k}
											field={k}
											pipe={pipe}
											mandatory={mandatory}
											initial={String(values[k] || "")}
											change={(v) => {
												setValue(k, v);
												if (k === "pipeline_id") setValue("stage_id", "");
											}}
										/>
									) : choices ? (
										<Select
											label={human(k)}
											id={`field-${k}`}
											{...register(k)}
											required
										>
											{choices.map((v) => (
												<option key={v} value={v}>
													{human(v)}
												</option>
											))}
										</Select>
									) : large.includes(k) ? (
										<TextArea rows={3} id={`field-${k}`} {...register(k)} />
									) : isBool ? (
										<span>
											<Input
												type="checkbox"
												id={`field-${k}`}
												{...register(k)}
											/>{" "}
											{human(k)}
										</span>
									) : (
										<Input
											id={`field-${k}`}
											{...register(k)}
											aria-invalid={invalid.includes(k)}
											required={mandatory}
											type={type}
											step={k === "probability" ? "any" : undefined}
											placeholder={k.endsWith("e164") ? "+234…" : undefined}
										/>
									)}
								</label>
							);
						})}
					</fieldset>
					{error && <p role="alert">{error}</p>}
					{conflict && (
						<section role="alert">
							<p>{ui.conflict}</p>
							{keys(item)
								.filter(
									(k) => String(conflict[k] ?? "") !== String(values[k] ?? ""),
								)
								.map((k) => (
									<div key={k}>
										{human(k)} · {ui.current}: {String(conflict[k] ?? "—")} ·{" "}
										{ui.mine}: {String(values[k] ?? "—")}
									</div>
								))}
						</section>
					)}
				</div>
				<footer>
					<Button
						className={css.secondary}
						disabled={isSubmitting}
						onClick={close}
					>
						{conflict ? ui.take : ui.cancel}
					</Button>
					{conflict ? (
						<Button
							className={css.primary}
							onClick={() => {
								setVersion(conflict.version);
								setConflict(undefined);
							}}
						>
							{ui.keep}
						</Button>
					) : (
						<Button
							className={action === "delete" ? css.danger : css.primary}
							type="submit"
							disabled={isSubmitting}
						>
							{isSubmitting
								? ui.working
								: uncertain
									? ui.retry
									: action === "update"
										? ui.save
										: title}
						</Button>
					)}
				</footer>
			</form>
		</dialog>
	);
}
