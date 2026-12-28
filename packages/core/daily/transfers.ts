import { randomUUID } from "node:crypto";
import {
	columns,
	download,
	type Kind,
	start,
	upload,
} from "@saleslib/contracts/v1/daily";
import { allowsTenant, visibility } from "../authz/index.ts";
import { type Context, check, entities, once } from "../crm/transaction.ts";
import { enqueue } from "./queue.ts";
export function permit(ctx: Context, kind?: Kind | "workspace") {
	if (kind === "workspace") {
		check(
			ctx.p.role === "owner" && ctx.p.membershipStatus === "active",
			"forbidden",
			403,
		);
		return;
	}
	check(
		allowsTenant(ctx.p, ctx.t, "import") &&
			(!kind ||
				visibility(ctx.p, ctx.t, "export", entities[kind], true).scope !==
					"none"),
		"forbidden",
		403,
	);
}
export async function reserve(
	{ t, db }: Context,
	metric: "imports" | "exports" | "storage_bytes",
	amount = 1,
) {
	const key = metric === "storage_bytes" ? metric : `${metric}_per_month`;
	const row = await db.query(
		`WITH cap AS (SELECT e.int_value AS lim,CASE WHEN $2='storage_bytes' THEN 'epoch'::timestamptz ELSE coalesce(s.current_period_start,date_trunc('month',now(),coalesce((SELECT timezone FROM crm.tenant_settings WHERE tenant_id=$1),'UTC'))) END AS period FROM crm.subscriptions s JOIN crm.plan_entitlements e ON e.plan_id=s.plan_id WHERE s.tenant_id=$1 AND (s.status IN ('trialing','active','past_due') OR ($2 IN ('exports','storage_bytes') AND EXISTS(SELECT FROM crm.tenants WHERE status IN ('suspended','cancelling')))) AND e.key=$3 ORDER BY (s.status IN ('trialing','active','past_due')) DESC,s.created_at DESC LIMIT 1)
INSERT INTO crm.usage_counters AS u(tenant_id,metric_key,period_start,value)
SELECT $1,$2,period,$4::bigint FROM cap WHERE $4<=lim
ON CONFLICT(tenant_id,metric_key,period_start) DO UPDATE SET value=u.value+excluded.value,updated_at=now() WHERE u.value+excluded.value<=(SELECT lim FROM cap) RETURNING value`,
		[t, metric, key, amount],
	);
	check(row.rowCount, "limit_reached", 403);
}
async function audit(
	{ t, m, db, requestId }: Context,
	id: string,
	event: string,
) {
	await db.query(
		"INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id) VALUES($1,'user',$2,$3,'transfer',$4,$5)",
		[t, m, event, id, requestId],
	);
}
export async function initiate(
	ctx: Context,
	key: string,
	body: unknown,
	exporting: boolean,
) {
	permit(ctx);
	const { db, m, t } = ctx;
	const input = exporting ? download.safeParse(body) : upload.safeParse(body);
	check(input.success, "invalid_fields");
	const data = input.data;
	const { kind } = data;
	const mode = exporting ? "exports" : "imports";
	return once(
		ctx,
		`${mode}/create`,
		key,
		"password" in data ? { kind, q: data.q } : data,
		async () => {
			const id = randomUUID(),
				file = randomUUID();
			await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [t + mode]);
			const recent = await db.query(
				`SELECT count(*)::int n FROM crm.${exporting ? "export_jobs" : "import_jobs"} WHERE tenant_id=$1 AND created_at>now()-interval '1 minute'`,
				[t],
			);
			check(recent.rows[0].n < 5, "rate_limited", 429);
			if ("password" in data) {
				permit(ctx, kind);
				await reserve(ctx, "exports");
				await db.query(
					"INSERT INTO crm.export_jobs(tenant_id,id,kind,filters,status,created_by,requested_by,expires_at) VALUES($1,$2,$3,$4,'pending',$5,$5,now()+interval '7 days')",
					[t, id, kind, { q: data.q ?? "" }, m],
				);
				await enqueue(db, t, "csv.export", id, { id });
				await audit(ctx, id, "export.requested");
				return { id, version: 1 };
			}
			check(kind !== "workspace");
			const mapped = data.mapping.filter(Boolean);
			check(
				mapped.length &&
					new Set(mapped).size === mapped.length &&
					mapped.every((k) => columns[kind].includes(k)),
				"invalid_mapping",
			);
			const duplicate = !!(
				await db.query(
					"SELECT 1 FROM crm.import_jobs WHERE file_checksum=$1 AND created_by=$2 LIMIT 1",
					[data.checksum, m],
				)
			).rowCount;
			await reserve(ctx, "storage_bytes", data.size);
			await db.query(
				"INSERT INTO crm.files(tenant_id,id,object_key,original_name,size_bytes,checksum_sha256,uploaded_by,created_by) VALUES($1,$2,$3,'import.csv',$4,$5,$6,$6)",
				[t, file, randomUUID(), data.size, data.checksum, m],
			);
			await db.query(
				"INSERT INTO crm.import_jobs(tenant_id,id,kind,status,file_id,file_checksum,duplicate_policy,created_by,mapping) VALUES($1,$2,$3,'uploaded',$4,$5,$6,$7,$8)",
				[
					t,
					id,
					kind,
					file,
					data.checksum,
					data.policy,
					m,
					JSON.stringify(data.mapping),
				],
			);
			await enqueue(
				db,
				t,
				"csv.cleanup",
				`cleanup:${id}`,
				{ id },
				new Date(Date.now() + 7 * 86400000),
			);
			await audit(ctx, id, "import.upload");
			return { id, version: 1, duplicate };
		},
	);
}
export async function accessFile(ctx: Context, id: string, mode: string) {
	permit(ctx);
	const { db, m } = ctx;
	const source = mode === "download" ? "export_jobs" : "import_jobs";
	const {
		rows: [file],
	} = await db.query(
		`SELECT f.object_key,f.size_bytes,f.checksum_sha256,j.kind FROM crm.${source} j JOIN crm.files f ON f.tenant_id=j.tenant_id AND f.id=j.${mode === "report" ? "error_report_file_id" : "file_id"} WHERE j.id=$1 AND j.created_by=$2 AND f.deleted_at IS NULL ${mode === "upload" ? "" : "AND f.scan_status='clean'"} AND ${mode === "download" ? "j.status='completed' AND j.expires_at>now()" : mode === "upload" ? "j.status='uploaded'" : "true"}`,
		[id, m],
	);
	check(file, "not_found", 404);
	if (mode !== "upload") {
		permit(ctx, file.kind);
		await audit(
			ctx,
			id,
			mode === "report" ? "import.report" : "export.download",
		);
	}
	return file;
}
export async function transition(
	ctx: Context,
	key: string,
	id: string,
	action: string,
	body: unknown,
) {
	permit(ctx);
	const { db, t, m } = ctx;
	const input = start.safeParse(body);
	check(input.success);
	return once(ctx, `${id}/${action}`, key, body, async () => {
		const validate = action === "validate";
		const {
			rows: [job],
		} = await db.query(
			"SELECT * FROM crm.import_jobs WHERE id=$1 AND created_by=$2 FOR UPDATE",
			[id, m],
		);
		check(job, "not_found", 404);
		check(
			job.version === input.data.version &&
				(action === "cancel"
					? ["uploaded", "ready", "validating", "applying"].includes(job.status)
					: job.status === (validate ? "uploaded" : "ready")),
			"version_conflict",
			409,
		);
		if (validate) await reserve(ctx, "imports");
		const status = validate
			? "validating"
			: action === "cancel"
				? "cancelled"
				: "applying";
		await db.query(
			"UPDATE crm.import_jobs SET version=version+1,status=$2,updated_at=now(),started_at=coalesce(started_at,now()) WHERE id=$1",
			[id, status],
		);
		if (action !== "cancel")
			await enqueue(db, t, `csv.${action}`, `${action}:${id}`, { id });
		await audit(ctx, id, `import.${action}`);
		return { id, version: job.version + 1 };
	});
}
export async function jobs(ctx: Context) {
	permit(ctx);
	const { db, m } = ctx;
	const items = (
		await db.query(
			`SELECT id,'import' direction,kind,status,total_rows,failed_rows,applied_rows,skipped_rows,created_at,version,error_report_file_id IS NOT NULL report FROM crm.import_jobs WHERE created_by=$1
UNION ALL SELECT id,'export',kind,status,0,0,0,0,created_at,version,false FROM crm.export_jobs WHERE requested_by=$1 ORDER BY created_at DESC LIMIT 50`,
			[m],
		)
	).rows;
	return { status: 200 as const, body: { items } };
}
export async function validationReport(ctx: Context, id: string) {
	permit(ctx);
	const { db, m } = ctx;
	check(
		(
			await db.query(
				"SELECT 1 FROM crm.import_jobs WHERE id=$1 AND created_by=$2 AND status='ready'",
				[id, m],
			)
		).rowCount,
		"not_found",
		404,
	);
	await audit(ctx, id, "import.review");
	const { rows } = await db.query(
		"SELECT row_number,error_code FROM crm.import_rows WHERE import_job_id=$1 AND status='failed' ORDER BY row_number",
		[id],
	);
	return rows;
}
