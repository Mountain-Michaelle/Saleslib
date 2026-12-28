import { randomUUID } from "node:crypto";
import { commandSchema } from "@saleslib/contracts/v1/crm";
import {
	columns,
	type Kind,
	maxBytes,
	maxRows,
} from "@saleslib/contracts/v1/daily";
import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { parse } from "csv-parse/sync";
import { predicate } from "../crm/details.ts";
import { type Context, check, context, Rejection } from "../crm/transaction.ts";
import { mutate } from "../crm/write.ts";
import { enqueue, type Job } from "./queue.ts";
import { checksum, object } from "./storage.ts";
import { permit, reserve } from "./transfers.ts";
export function csvLine(cells: unknown[]) {
	return `${cells
		.map((v) => {
			const value = String(v ?? "");
			return `"${/^(?:\s*[=+@\-＝＋－＠]|[\t\r\n])/.test(value) ? "'" : ""}${value.replaceAll('"', '""')}"`;
		})
		.join(",")}\r\n`;
}
export function parseFile(bytes: Buffer, kind: Kind, mapping: string[]) {
	check(bytes.length <= maxBytes && bytes.length > 0, "size_limit");
	let rows: string[][];
	try {
		const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		check(
			!text.includes("\0") &&
				!text.startsWith("MZ") &&
				!text.startsWith("PK\x03\x04"),
		);
		// Bound even empty cells before allocating the parsed arrays.
		let quoted = false,
			count = 1;
		for (const char of text) {
			if (char === '"') quoted = !quoted;
			if (!quoted && char === "," && ++count > 32) throw Error("columns");
			if (!quoted && (char === "\n" || char === "\r")) count = 1;
		}
		rows = parse(text, {
			bom: true,
			skip_empty_lines: true,
			max_record_size: 16384,
			to: maxRows + 2,
			relax_column_count: true,
		});
	} catch {
		throw new Rejection(422, "malformed_csv");
	}
	check(
		rows.length >= 2 &&
			rows.length <= maxRows + 1 &&
			rows[0].length === mapping.length &&
			mapping.length <= 32,
		"row_limit",
	);
	const schema = commandSchema(kind, "create");
	return rows.slice(1).map((cells, i) => {
		const data: Record<string, unknown> = {};
		mapping.forEach((k, n) => {
			if (k && columns[kind].includes(k) && cells[n]?.trim())
				data[k] = cells[n].trim();
		});
		if (kind === "deals" && (data.currency || data.amount_minor)) {
			data.amount = {
				currency: data.currency,
				amount_minor: data.amount_minor,
			};
			delete data.currency;
			delete data.amount_minor;
		}
		const valid =
			cells.length === mapping.length &&
			schema.safeParse(data).success &&
			(kind === "contacts"
				? data.first_name || data.last_name || data.email || data.phone_e164
				: kind === "accounts"
					? data.name
					: data.title);
		return { n: i + 2, raw: data, error: valid ? null : "invalid_fields" };
	});
}
type RecordJob = {
	id: string;
	kind: Kind;
	created_by: string;
	status: string;
	mapping: string[];
	duplicate_policy: string;
	filters: { q: string };
	file_id: string;
	file_checksum: string;
	last_batch: number;
};
async function scoped<T>(
	api: Database,
	j: Job,
	id: string,
	run: (ctx: Context, row: RecordJob) => Promise<T>,
) {
	return tx(api, j.tenant_id, async (db) => {
		if (
			!(
				await db.query(
					"SELECT 1 FROM crm.outbox_events WHERE id=$1 AND claimed_by=$2 AND lease_until>now()",
					[j.id, j.claimed_by],
				)
			).rowCount
		)
			throw Error("Lease expired");
		const table = j.type === "csv.export" ? "export_jobs" : "import_jobs";
		const {
			rows: [row],
		} = await db.query<RecordJob>(
			`SELECT * FROM crm.${table} WHERE id=$1 FOR UPDATE`,
			[id],
		);
		check(row, "missing_job");
		const ctx = await context(
			db,
			{ tenant_id: j.tenant_id, membership_id: row.created_by },
			id,
		);
		permit(ctx, table === "export_jobs" ? row.kind : undefined);
		return run(ctx, row);
	});
}
async function stage(api: Database, j: Job, id: string) {
	const input = await scoped(api, j, id, async ({ db }, job) => {
		if (job.status !== "validating") return;
		const file = (
			await db.query(
				"SELECT object_key,size_bytes FROM crm.files WHERE id=$1",
				[job.file_id],
			)
		).rows[0];
		return { file, job };
	});
	if (!input) return;
	const { file, job } = input;
	const bytes = await object("GET", file.object_key, maxBytes);
	check(
		checksum(bytes) === job.file_checksum &&
			bytes.length === Number(file.size_bytes),
		"checksum_mismatch",
	);
	const rows = parseFile(bytes, job.kind, job.mapping);
	for (let i = 0; i < rows.length; i += 500)
		await scoped(api, j, id, async ({ db, t }, r) => {
			if (r.status !== "validating" || r.last_batch > i) return;
			const batch = rows.slice(i, i + 500);
			await db.query(
				`INSERT INTO crm.import_rows(tenant_id,import_job_id,row_number,raw,status,error_code)
 SELECT $1,$2,n,raw,CASE WHEN error IS NULL THEN 'pending' ELSE 'failed' END,error FROM jsonb_to_recordset($3::jsonb) AS x(n int,raw jsonb,error text) ON CONFLICT DO NOTHING`,
				[t, id, JSON.stringify(batch)],
			);
			await db.query("UPDATE crm.import_jobs SET last_batch=$2 WHERE id=$1", [
				id,
				i + batch.length,
			]);
		});
	await scoped(api, j, id, async ({ db }) => {
		await db.query("UPDATE crm.files SET scan_status='clean' WHERE id=$1", [
			job.file_id,
		]);
		await db.query(
			"UPDATE crm.import_jobs SET total_rows=$2,last_batch=0,failed_rows=(SELECT count(*) FROM crm.import_rows WHERE import_job_id=$1 AND status='failed'),status='ready',version=version+1 WHERE id=$1 AND status='validating'",
			[id, rows.length],
		);
	});
}
async function applyRow(
	ctx: Context,
	r: RecordJob,
	n: number,
	raw: Record<string, unknown>,
) {
	const { kind, duplicate_policy: policy } = r,
		{ db, t } = ctx;
	const field =
		kind === "contacts" ? "email" : kind === "accounts" ? "domain" : null;
	let existing: { id: string; version: number } | undefined;
	if (field && raw[field] && policy !== "create") {
		await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
			t + String(raw[field]).toLowerCase(),
		]);
		const args = [t, raw[field]],
			scope = predicate(ctx, kind, args);
		existing = (
			await db.query<{ id: string; version: number }>(
				`SELECT id,version FROM crm.${kind} c WHERE tenant_id=$1 AND lower(${field})=lower($2) AND deleted_at IS NULL AND ${scope} ORDER BY id LIMIT 1 FOR UPDATE`,
				args,
			)
		).rows[0];
		if (existing && policy === "skip")
			return { status: "skipped", error: "duplicate" };
	}
	const result = await mutate(
		ctx,
		kind,
		existing?.id,
		existing ? "update" : "create",
		existing ? { ...raw, version: existing.version } : raw,
		`${r.id}:${n}`,
	);
	return {
		status: "applied",
		id: existing ? null : result.body.id,
		error: existing ? "updated" : null,
	};
}
async function applyBatch(api: Database, j: Job, id: string) {
	return scoped(api, j, id, async (ctx, row) => {
		if (row.status !== "applying") return false;
		const { db } = ctx;
		const batch = (
			await db.query(
				"SELECT row_number,raw FROM crm.import_rows WHERE import_job_id=$1 AND status='pending' ORDER BY row_number LIMIT 500 FOR UPDATE",
				[id],
			)
		).rows;
		if (!batch.length) return false;
		for (const { row_number: n, raw } of batch) {
			await db.query("SAVEPOINT record");
			let result: { status: string; error: string | null; id?: string | null };
			try {
				result = await applyRow(ctx, row, n, raw);
			} catch (e) {
				await db.query("ROLLBACK TO record");
				const code = (e as { code?: string }).code;
				if (
					!(
						e instanceof Rejection ||
						code?.startsWith("23") ||
						code?.startsWith("22") ||
						(e instanceof Error && e.message === "Usage change denied")
					)
				)
					throw e;
				result = {
					status: "failed",
					error: e instanceof Rejection ? e.message : "constraint",
				};
			}
			await db.query("RELEASE SAVEPOINT record");
			await db.query(
				"UPDATE crm.import_rows SET status=$3,error_code=$4,created_record_type=$5,created_record_id=$6 WHERE import_job_id=$1 AND row_number=$2",
				[
					id,
					n,
					result.status,
					result.error,
					result.id ? row.kind : null,
					result.id,
				],
			);
		}
		await db.query(
			`UPDATE crm.import_jobs SET last_batch=$2,applied_rows=n.applied,skipped_rows=n.skipped,failed_rows=n.failed FROM (SELECT count(*) FILTER(WHERE status='applied') applied,count(*) FILTER(WHERE status='skipped') skipped,count(*) FILTER(WHERE status='failed') failed FROM crm.import_rows WHERE import_job_id=$1)n WHERE id=$1`,
			[id, batch.at(-1)?.row_number],
		);
		return true;
	});
}
async function output(api: Database, j: Job, id: string, report: boolean) {
	const attachments: {
		id: string;
		object_key: string;
		checksum_sha256: string;
		size_bytes: string;
	}[] = [];
	const content = await scoped(api, j, id, async (ctx, row) => {
		if (row.status !== (report ? "applying" : "pending")) return;
		const { db, t } = ctx;
		if (!report && String(row.kind) === "workspace") {
			const files = await db.query<(typeof attachments)[number]>(
				"SELECT id,object_key,checksum_sha256,size_bytes FROM crm.files WHERE deleted_at IS NULL AND scan_status='clean' AND original_name<>'workspace.json' ORDER BY id",
			);
			attachments.push(...files.rows);
			const result = await db.query(
				"SELECT section,doc::text AS doc FROM crm.workspace_export($1) ORDER BY section,doc::text",
				[ctx.m],
			);
			return `{"format":"saleslib.workspace.v1","records":[${result.rows.map((x) => `{"section":${JSON.stringify(x.section)},"data":${x.doc}}`).join(",")}]}`;
		}
		if (report) {
			const rows = (
				await db.query(
					"SELECT row_number,status,error_code,created_record_id FROM crm.import_rows WHERE import_job_id=$1 ORDER BY row_number",
					[id],
				)
			).rows;
			return (
				csvLine(["Row", "Status", "Reason", "Created ID"]) +
				rows
					.map((r) =>
						csvLine([
							r.row_number,
							r.status,
							r.error_code,
							r.created_record_id,
						]),
					)
					.join("")
			);
		}
		const args = [t],
			scope = predicate(ctx, row.kind, args),
			fields = columns[row.kind];
		const search = row.filters.q;
		const filter = search
			? ` AND (${fields.map((k) => `c.${k}::text ILIKE $${args.length + 1} ESCAPE '!'`).join(" OR ")})`
			: "";
		if (search) args.push(`%${search.replace(/[!%_]/g, "!$&")}%`);
		const rows = (
			await db.query(
				`SELECT ${fields.map((k) => (k === "expected_close_date" ? "to_char(c.expected_close_date,'YYYY-MM-DD') expected_close_date" : `c.${k}`)).join(",")} FROM crm.${row.kind} c WHERE c.tenant_id=$1 AND c.deleted_at IS NULL AND ${scope}${filter} ORDER BY c.id LIMIT ${maxRows + 1}`,
				args,
			)
		).rows;
		check(rows.length <= maxRows, "row_limit");
		return (
			csvLine(fields) +
			rows.map((r) => csvLine(fields.map((k) => r[k]))).join("")
		);
	});
	if (!content) return;
	const workspace = content.startsWith('{"format":"saleslib.workspace.v1"');
	const limit = workspace ? 128 * 1024 * 1024 : maxBytes;
	const encoded: string[] = [];
	let size = Buffer.byteLength(content);
	for (const file of attachments) {
		size += Math.ceil(Number(file.size_bytes) / 3) * 4 + 100;
		check(size <= limit, "size_limit");
		const raw = await object("GET", file.object_key, Number(file.size_bytes));
		check(checksum(raw) === file.checksum_sha256, "checksum_mismatch");
		encoded.push(
			JSON.stringify({ id: file.id, base64: raw.toString("base64") }),
		);
	}
	const bytes = Buffer.from(
		workspace
			? `${content.slice(0, -1)},"files":[${encoded.join(",")}]}`
			: content,
	);
	check(bytes.length <= limit, "size_limit");
	const key = await scoped(api, j, id, async (ctx, r) => {
		const { db, t, m } = ctx;
		if (r.status !== (report ? "applying" : "pending")) return;
		const {
			rows: [prior],
		} = await db.query(
			"SELECT object_key,checksum_sha256 FROM crm.files WHERE id=$1",
			[id],
		);
		if (prior) {
			check(prior.checksum_sha256 === checksum(bytes), "export_changed");
			return prior.object_key;
		}
		await reserve(ctx, "storage_bytes", bytes.length);
		const k = randomUUID();
		await db.query(
			"INSERT INTO crm.files(tenant_id,id,object_key,original_name,size_bytes,checksum_sha256,uploaded_by,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$7)",
			[
				t,
				id,
				k,
				workspace ? "workspace.json" : report ? "report.csv" : "export.csv",
				bytes.length,
				checksum(bytes),
				m,
			],
		);
		await enqueue(
			db,
			t,
			"csv.expire",
			`expire:${id}`,
			{ id },
			new Date(Date.now() + 7 * 86400000),
		);
		return k;
	});
	if (!key) return;
	await object("PUT", key, limit, bytes);
	await scoped(api, j, id, async ({ db }) => {
		await db.query("UPDATE crm.files SET scan_status='clean' WHERE id=$1", [
			id,
		]);
		if (report)
			await db.query(
				`UPDATE crm.import_jobs SET status=CASE WHEN n.failed>0 THEN 'completed_with_errors' ELSE 'completed' END,applied_rows=n.applied,failed_rows=n.failed,skipped_rows=n.skipped,error_report_file_id=$1,version=version+1,finished_at=now() FROM (SELECT count(*) FILTER(WHERE status='failed') failed,count(*) FILTER(WHERE status='applied') applied,count(*) FILTER(WHERE status='skipped') skipped FROM crm.import_rows WHERE import_job_id=$1) n WHERE id=$1 AND status='applying'`,
				[id],
			);
		else
			await db.query(
				"UPDATE crm.export_jobs SET status='completed',file_id=$1,version=version+1 WHERE id=$1 AND status='pending'",
				[id],
			);
	});
}
export async function transfer(api: Database, j: Job, id: string) {
	check(id && /^[a-f0-9-]{36}$/.test(id));
	if (j.type === "csv.expire" || j.type === "csv.cleanup") {
		const original = j.type === "csv.cleanup";
		const file = await tx(
			api,
			j.tenant_id,
			async (db) =>
				(
					await db.query(
						`SELECT id,object_key,size_bytes FROM crm.files WHERE id=${original ? "(SELECT file_id FROM crm.import_jobs WHERE id=$1)" : "$1"} AND deleted_at IS NULL`,
						[id],
					)
				).rows[0],
		);
		if (file) {
			await object("DELETE", file.object_key, maxBytes);
			await tx(api, j.tenant_id, async (db) => {
				if (
					(
						await db.query(
							"UPDATE crm.files SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL",
							[file.id],
						)
					).rowCount
				)
					await db.query(
						"UPDATE crm.usage_counters SET value=value-$1 WHERE metric_key='storage_bytes' AND period_start='epoch'",
						[file.size_bytes],
					);
				if (!original)
					await db.query(
						"UPDATE crm.import_jobs SET error_report_file_id=NULL WHERE id=$1",
						[id],
					);
				if (original) {
					await db.query(
						"UPDATE crm.import_rows SET raw='{}' WHERE import_job_id=$1",
						[id],
					);
					await db.query(
						"UPDATE crm.import_jobs SET status='cancelled' WHERE id=$1 AND status IN ('ready','uploaded')",
						[id],
					);
				} else
					await db.query(
						"UPDATE crm.export_jobs SET status='expired' WHERE id=$1",
						[id],
					);
			});
		}
		return;
	}
	try {
		if (j.type === "csv.validate") return await stage(api, j, id);
		if (j.type === "csv.apply") {
			while (await applyBatch(api, j, id)) {}
			return await output(api, j, id, true);
		}
		check(j.type === "csv.export");
		await output(api, j, id, false);
	} catch (e) {
		if (
			e instanceof Rejection ||
			j.attempts >= j.max_attempts ||
			(e instanceof Error && e.message === "Assignment denied")
		)
			await tx(api, j.tenant_id, (db) =>
				db.query(
					`UPDATE crm.${j.type === "csv.export" ? "export_jobs" : "import_jobs"} SET status='failed',version=version+1 WHERE id=$1 AND status IN ('pending','validating','applying')`,
					[id],
				),
			);
		throw e;
	}
}
