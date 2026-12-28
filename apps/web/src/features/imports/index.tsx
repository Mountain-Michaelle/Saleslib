import {
	columns,
	type Kind,
	kinds,
	maxBytes,
	transfers,
} from "@saleslib/contracts/v1/daily";
import { useRef, useState } from "react";
import { useTenant } from "../../app/contexts/tenant/index.tsx";
import { uploadFile, useDaily } from "../../shared/api-client/daily.ts";
import { ApiError } from "../../shared/api-client/index.ts";
import { human, titles } from "../../shared/records/messages.ts";
import css from "../../shared/records/records.module.css";
import { Button, Input, Select } from "../../shared/ui/index.tsx";
import styles from "./transfer.module.css";
export default function Transfers() {
	const role = useTenant()?.role;
	return role === "admin" || role === "manager" || role === "owner" ? (
		<Panel />
	) : (
		<p role="alert">Transfers require manager access.</p>
	);
}
function Panel() {
	const owner = useTenant()?.role === "owner";
	const [whole, setWhole] = useState(false);

	const [mode, setMode] = useState("import");
	const workspace = whole && owner && mode === "export";
	const [kind, choose] = useState<Kind>("contacts"),
		[policy, setPolicy] = useState("skip"),
		[headers, setHeaders] = useState<string[]>([]),
		[mapping, map] = useState<string[]>([]),
		[file, select] = useState<File>(),
		[error, fail] = useState(""),
		[busy, lock] = useState(false),
		[duplicate, warn] = useState(""),
		[poll, setPoll] = useState(10000);
	const { result, submit, tenant } = useDaily("transfers", transfers, poll);
	const uploadControl = useRef<HTMLInputElement>(null);
	const retry = useRef({ signature: "", key: "" });
	const importing = mode === "import";
	function reset() {
		map([]);
		setHeaders([]);
		select(undefined);
		warn("");
		fail("");
	}
	async function read(f?: File) {
		reset();
		if (!f) return;
		if (
			!f.size ||
			f.size > maxBytes ||
			!f.name.toLowerCase().endsWith(".csv")
		) {
			fail("Choose a nonempty CSV file up to 5 MiB.");
			return;
		}
		lock(true);
		try {
			const { parse } = await import("csv-parse/browser/esm/sync");
			const [head] = parse(await f.slice(0, 16384).text(), {
				to: 1,
				bom: true,
				skip_empty_lines: true,
			}) as string[][];
			if (!head || head.length > 32) throw Error();
			setHeaders(head);
			map(
				head.map(
					(h) =>
						columns[kind].find((k) =>
							[human(k).toLowerCase(), k].includes(h.trim().toLowerCase()),
						) ?? "",
				),
			);
			select(f);
		} catch {
			fail("Couldn’t read the header. Use UTF-8 CSV with up to 32 columns.");
		} finally {
			lock(false);
		}
	}
	async function run(work: () => Promise<unknown>) {
		lock(true);
		fail("");
		try {
			await work();
			await result.refetch();
			setPoll(3000);
			retry.current.signature = "";
		} catch (e) {
			fail(
				e instanceof ApiError
					? ({
							password_required: "Check your password and try again.",
							limit_reached: "The workspace has reached its plan limit.",
							invalid_mapping: "Choose a different field for each column.",
							version_conflict: "This transfer changed. Refresh the history.",
							rate_limited: "Wait a minute before starting another job.",
						}[e.message] ?? "Transfer failed. Check the file and try again.")
					: "Couldn’t connect. Retry to continue.",
			);
		} finally {
			lock(false);
		}
	}
	async function validate(id: string) {
		if (!file) return;
		await uploadFile(tenant, id, file);
		await submit(`imports/${id}/validate`, { version: 1 }, id);
		if (uploadControl.current) uploadControl.current.value = "";
		reset();
	}
	async function start(form: HTMLFormElement) {
		const data = new FormData(form);
		const checksum = file
			? Array.from(
					new Uint8Array(
						await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
					),
					(b) => b.toString(16).padStart(2, "0"),
				).join("")
			: "";
		const signature = JSON.stringify([
			mode,
			workspace,
			kind,
			checksum,
			mapping,
			policy,
			data.get("q"),
		]);
		if (retry.current.signature !== signature)
			retry.current = { signature, key: crypto.randomUUID() };
		if (!importing) {
			await submit(
				"exports",
				{
					kind: workspace ? "workspace" : kind,
					password: data.get("password"),
					q: workspace ? "" : data.get("q"),
				},
				retry.current.key,
			);
			form.reset();
			return;
		}
		if (!file) return;
		const item = await submit(
			"imports",
			{ kind, size: file.size, checksum, mapping, policy },
			retry.current.key,
		);
		if (item.duplicate) {
			warn(item.id);
			return;
		}
		await validate(item.id);
	}
	return (
		<section className={styles.panel}>
			<div className={css.title}>
				<h2>CSV transfers</h2>
				<div className={css.tools}>
					{["import", "export"].map((v) => (
						<Button
							key={v}
							disabled={busy}
							aria-pressed={mode === v}
							className={css.secondary}
							onClick={() => {
								reset();
								setMode(v);
							}}
						>
							{human(v)}
						</Button>
					))}
				</div>
			</div>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					const form = e.currentTarget;
					void run(() => start(form));
				}}
			>
				<fieldset disabled={busy || !!duplicate} className={css.form}>
					<label htmlFor="kind">
						Records
						<Select
							id="kind"
							label="Records"
							value={workspace ? "workspace" : kind}
							onChange={(e) => {
								reset();
								setWhole(e.target.value === "workspace");
								if (e.target.value !== "workspace")
									choose(e.target.value as Kind);
							}}
						>
							{owner && !importing && (
								<option value="workspace">Entire workspace (JSON)</option>
							)}
							{kinds.map((k) => (
								<option key={k} value={k}>
									{titles[k]}
								</option>
							))}
						</Select>
					</label>
					{importing ? (
						<>
							<label htmlFor="file">
								CSV file
								<Input
									id="file"
									ref={uploadControl}
									key={kind}
									type="file"
									accept=".csv,text/csv"
									onChange={(e) => read(e.target.files?.[0])}
								/>
							</label>
							<p className={css.full}>
								UTF-8 · 5 MiB · 10,000 rows. Include a header. Review validation
								results before applying.
							</p>
							{file && (
								<>
									<h3 className={css.full}>Match columns · {file.name}</h3>
									{headers.map((h, i) => (
										// biome-ignore lint/suspicious/noArrayIndexKey: CSV column position is fixed and headers may repeat.
										<label key={`${h}-${i + 1}`} htmlFor={`map-${i}`}>
											{h || `Column ${i + 1}`}
											<Select
												id={`map-${i}`}
												label={`Map ${h}`}
												value={mapping[i]}
												onChange={(e) =>
													map(
														mapping.map((v, j) =>
															j === i ? e.target.value : v,
														),
													)
												}
											>
												<option value="">Ignore column</option>
												{columns[kind].map((k) => (
													<option value={k} key={k}>
														{human(k)}
													</option>
												))}
											</Select>
										</label>
									))}
									{kind !== "deals" && (
										<label htmlFor="duplicates">
											Matching {kind === "contacts" ? "email" : "domain"}
											<Select
												id="duplicates"
												label="Duplicates"
												value={policy}
												onChange={(e) => setPolicy(e.target.value)}
											>
												<option value="skip">Skip duplicates</option>
												<option value="update">Update matched records</option>
												<option value="create">Create separate records</option>
											</Select>
										</label>
									)}
								</>
							)}
						</>
					) : (
						<>
							{workspace ? (
								<p>
									Includes workspace members, CRM records, deleted records still
									in retention and activity history. Keep this private archive
									secure.
								</p>
							) : (
								<label htmlFor="filter">
									Search filter
									<Input
										id="filter"
										name="q"
										placeholder="All visible records"
										maxLength={120}
									/>
								</label>
							)}
							<label htmlFor="password">
								Confirm password
								<Input
									id="password"
									required
									type="password"
									autoComplete="current-password"
									name="password"
								/>
							</label>
							<p>
								{workspace
									? "JSON includes scanned files encoded as Base64. Download within seven days."
									: "Downloads expire after seven days. Formula-like cells are escaped. Open spreadsheets with formulas disabled."}
							</p>
						</>
					)}
					<div className={css.full}>
						<Button
							type="submit"
							className={css.primary}
							disabled={importing && (!file || !mapping.some(Boolean))}
						>
							{busy
								? "Working…"
								: importing
									? "Upload and validate"
									: "Request export"}
						</Button>
					</div>
				</fieldset>
			</form>
			{duplicate && (
				<div className={css.tools}>
					<p role="alert">
						You already uploaded this file. Validate another copy?
					</p>
					<Button
						className={css.secondary}
						disabled={busy}
						onClick={() => run(() => validate(duplicate))}
					>
						Continue
					</Button>
					<Button
						className={css.text}
						disabled={busy}
						onClick={() =>
							run(async () => {
								await submit(`imports/${duplicate}/cancel`, { version: 1 });
								reset();
							})
						}
					>
						Cancel
					</Button>
				</div>
			)}
			{error && <p role="alert">{error}</p>}
			<div className={css.title}>
				<h3>Recent transfers</h3>
				<Button className={css.text} onClick={() => result.refetch()}>
					Refresh
				</Button>
			</div>
			{result.isError ? (
				<p role="alert">Couldn’t load transfers.</p>
			) : !result.data ? (
				<p role="status">Loading…</p>
			) : !result.data.items.length ? (
				<p>No transfers yet.</p>
			) : (
				<div className={css.list}>
					{result.data.items.map((j) => (
						<article className={css.line} key={j.id}>
							<div>
								<strong>
									{j.kind === "workspace" ? "Entire workspace" : titles[j.kind]}{" "}
									· {j.direction}
								</strong>
								<p>{new Date(j.created_at).toLocaleString()}</p>
							</div>
							<span className={css.pill}>{human(j.status)}</span>
							{j.status === "ready" && (
								<p>
									Only valid rows will be processed. Duplicate checks run when
									you apply.
								</p>
							)}
							{j.status === "failed" && (
								<p role="alert">
									Transfer failed. Check the format, workspace limits and access
									before trying again.
								</p>
							)}
							{j.total_rows > 0 && (
								<p>
									{j.total_rows} {j.total_rows === 1 ? "row" : "rows"} ·{" "}
									{j.applied_rows} applied · {j.skipped_rows} skipped ·{" "}
									{j.failed_rows} invalid
								</p>
							)}
							{j.status === "ready" && (
								<div className={css.tools}>
									{["apply", "cancel"].map((action) => (
										<Button
											className={
												action === "apply" ? css.primary : css.secondary
											}
											key={action}
											disabled={
												busy ||
												(action === "apply" && j.failed_rows === j.total_rows)
											}
											onClick={() =>
												run(() =>
													submit(`imports/${j.id}/${action}`, {
														version: j.version,
													}),
												)
											}
										>
											{action === "apply" ? "Apply valid rows" : "Cancel"}
										</Button>
									))}
								</div>
							)}
							{j.direction === "import" &&
								["applying", "validating", "uploaded"].includes(j.status) && (
									<Button
										className={css.text}
										disabled={busy}
										onClick={() =>
											run(() =>
												submit(`imports/${j.id}/cancel`, {
													version: j.version,
												}),
											)
										}
									>
										Cancel import
									</Button>
								)}
							{j.status === "ready" && j.failed_rows > 0 && (
								<a href={`/api/v1/imports/${j.id}/review`}>
									Download validation errors
								</a>
							)}
							{j.report && (
								<a href={`/api/v1/imports/${j.id}/report`}>Download report</a>
							)}
							{j.direction === "export" && j.status === "completed" && (
								<a href={`/api/v1/exports/${j.id}/download`}>
									{j.kind === "workspace" ? "Download JSON" : "Download CSV"}
								</a>
							)}
						</article>
					))}
				</div>
			)}
		</section>
	);
}
