import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { change, definition, visitor } from "@saleslib/contracts/v1/leads";
import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { allowsTenant, changeUsage } from "../authz/index.ts";
import { type Context, check, once } from "../crm/transaction.ts";
import { enqueue } from "../daily/queue.ts";
import { consume } from "../identity/index.ts";

function permit(ctx: Context) {
	check(allowsTenant(ctx.p, ctx.t, "leadForms"), "forbidden", 403);
}
export async function list(ctx: Context) {
	permit(ctx);
	const { db } = ctx;
	const { rows: items } = await db.query(
		"SELECT id,name,allowed_origins,default_owner_id,default_source_id,consent_text,version,is_active,public_key FROM crm.lead_forms ORDER BY created_at DESC LIMIT 100",
	);
	const { rows: members } = await db.query(
		"SELECT m.id,u.email FROM crm.memberships m JOIN crm.users u ON u.id=m.user_id WHERE m.status='active' AND u.status='active' AND m.role<>'read_only' ORDER BY u.email",
	);
	const { rows: sources } = await db.query(
		"SELECT id,name FROM crm.lead_sources WHERE is_active ORDER BY name",
	);
	return { status: 200 as const, body: { items, members, sources } };
}
const newKey = () => randomBytes(32).toString("hex");
export async function manage(ctx: Context, key: string, body: unknown) {
	permit(ctx);
	const { db, t, m, requestId } = ctx;
	const update = change.safeParse(body).data;
	const fields = update?.fields ?? definition.safeParse(body).data;
	check(update ? (update.action === "edit") === !!fields : !!fields);
	return once(
		ctx,
		`lead-forms/${update?.action ?? "create"}`,
		key,
		body,
		async () => {
			const id = update?.id ?? randomUUID();
			const current = update
				? (
						await db.query(
							"SELECT consent_text,is_active,version,public_key,default_owner_id,default_source_id FROM crm.lead_forms WHERE id=$1 FOR UPDATE",
							[id],
						)
					).rows[0]
				: null;
			if (update) check(current?.version === update.version, "conflict", 409);
			const active =
				update?.action === "disable"
					? false
					: update?.action === "enable"
						? true
						: (current?.is_active ?? true);
			if (fields || active) {
				const row = fields ?? current;
				check(row);
				check(
					(
						await db.query(
							"SELECT 1 FROM crm.memberships m JOIN crm.users u ON u.id=m.user_id JOIN crm.lead_sources s ON s.tenant_id=m.tenant_id WHERE m.id=$1 AND m.status='active' AND m.role<>'read_only' AND u.status='active' AND s.id=$2 AND s.is_active",
							[row.default_owner_id, row.default_source_id],
						)
					).rowCount,
				);
			}
			const delta = Number(active) - Number(current?.is_active ?? false);
			if (delta) {
				await db.query(
					"INSERT INTO crm.usage_counters(tenant_id,metric_key,period_start,value) VALUES($1,'lead_forms','epoch',0) ON CONFLICT DO NOTHING",
					[t],
				);
				check(
					(
						await db.query(
							"UPDATE crm.usage_counters SET value=value+$1,updated_at=now() WHERE metric_key='lead_forms' AND period_start='epoch' AND ($1<0 OR value<(SELECT e.int_value FROM crm.plan_entitlements e JOIN crm.subscriptions s ON s.plan_id=e.plan_id WHERE s.status IN ('active','trialing','past_due') AND e.key='lead_forms_max'))",
							[delta],
						)
					).rowCount,
					"limit_reached",
					403,
				);
			}
			const args = [
				t,
				id,
				m,
				fields?.name,
				fields?.allowed_origins,
				fields?.default_owner_id,
				fields?.default_source_id,
				fields?.consent_text,
			];
			if (!update)
				await db.query(
					"INSERT INTO crm.lead_forms(tenant_id,id,created_by,name,allowed_origins,default_owner_id,default_source_id,consent_text,public_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
					[...args, newKey()],
				);
			else
				await db.query(
					"UPDATE crm.lead_forms SET updated_by=$3,name=coalesce($4,name),allowed_origins=coalesce($5,allowed_origins),default_owner_id=coalesce($6,default_owner_id),default_source_id=coalesce($7,default_source_id),consent_text=coalesce($8,consent_text),public_key=coalesce($9,public_key),is_active=$10,rotated_at=CASE WHEN $9 IS NULL THEN rotated_at ELSE now() END,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2",
					[
						...args,
						update.action === "rotate" ||
						(fields && current?.consent_text !== fields.consent_text)
							? newKey()
							: null,
						active,
					],
				);
			await db.query(
				"INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id) VALUES($1,'user',$2,$3,'lead_form',$4,$5)",
				[t, m, `lead_form.${update?.action ?? "create"}`, id, requestId],
			);
			return { id, version: (update?.version ?? 0) + 1 };
		},
	);
}
type Intake = {
	key: string;
	origin: string;
	token: string;
	ip: string;
	request: string;
	raw: unknown;
	preflight: boolean;
};
export async function capture(db: Database, input: Intake) {
	const { key, origin, token, ip, request, raw, preflight } = input;
	if (!/^[0-9a-f]{64}$/.test(key) || !origin || origin.length > 255) return 403;
	if (!preflight && (!token || token.length > 128)) return 400;
	if (
		!(await consume(
			db,
			`leads-ip:${preflight ? "options" : "post"}:${ip}`,
			preflight ? 120 : 30,
		)) ||
		!(await consume(db, `leads-form:${key}`, 240))
	)
		return 429;
	const t = (await db.query("SELECT crm.lead_route($1) t", [key])).rows[0].t;
	if (!t) return 403;
	return tx(db, t, async (c) => {
		const {
			rows: [f],
		} = await c.query(
			`SELECT f.id,f.default_owner_id owner,f.default_source_id source,f.consent_text FROM crm.lead_forms f JOIN crm.tenants t USING(tenant_id) JOIN crm.memberships m ON m.tenant_id=f.tenant_id AND m.id=f.default_owner_id JOIN crm.lead_sources s ON s.tenant_id=f.tenant_id AND s.id=f.default_source_id JOIN crm.users u ON u.id=m.user_id WHERE f.public_key=$1 AND $2=ANY(f.allowed_origins) AND f.is_active AND s.is_active AND m.status='active' AND m.role<>'read_only' AND u.status='active' AND u.email_verified_at IS NOT NULL AND t.status IN ('active','past_due') FOR SHARE OF f`,
			[key, origin],
		);
		if (!f) return 403;
		if (preflight) return 204;
		const submitted = await c.query(
			"INSERT INTO crm.lead_submissions(tenant_id,lead_form_id,status,idempotency_key,source_ip_hash,request_id) VALUES($1,$2,'received',$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id",
			[
				t,
				f.id,
				token,
				createHmac("sha256", process.env.SESSION_KEY ?? randomBytes(32))
					.update(`${f.id}/${ip}`)
					.digest(),
				request,
			],
		);
		if (!submitted.rowCount) {
			const prior = (
				await c.query(
					"SELECT status FROM crm.lead_submissions WHERE lead_form_id=$1 AND idempotency_key=$2",
					[f.id, token],
				)
			).rows[0];
			return prior?.status === "accepted" ? 202 : 400;
		}
		const id = submitted.rows[0].id;
		await enqueue(
			c,
			t,
			"lead.redact",
			`redact:${id}`,
			{ id },
			new Date(Date.now() + 30 * 86400000 + 60000),
		);
		const data = visitor.safeParse(raw).data;
		const phone = data?.phone?.replace(/[- ()]/g, "");
		if (
			!data ||
			(!data.email && !phone) ||
			(phone && !/^\+[1-9]\d{6,14}$/.test(phone))
		) {
			await c.query(
				"UPDATE crm.lead_submissions SET processed_at=now(),status='rejected',processing_error_code='invalid' WHERE id=$1",
				[id],
			);
			return 400;
		}
		for (const identity of [data.email, phone])
			if (identity)
				await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
					`${t}/lead/${identity}`,
				]);
		const matches = await c.query(
			"SELECT id FROM crm.contacts WHERE deleted_at IS NULL AND (lower(email)=$1 OR phone_e164=$2) ORDER BY created_at,id LIMIT 2",
			[data.email, phone],
		);
		if (matches.rows.length > 1) {
			await c.query(
				"UPDATE crm.lead_submissions SET processed_at=now(),status='rejected',processing_error_code='ambiguous' WHERE id=$1",
				[id],
			);
			return 400;
		}
		const contact = matches.rows[0]?.id ?? randomUUID();
		if (!matches.rowCount) {
			try {
				await changeUsage(c, t, "contacts", 1);
			} catch (e) {
				if (!(e instanceof Error) || e.message !== "Usage change denied")
					throw e;
				await c.query(
					"UPDATE crm.lead_submissions SET processed_at=now(),status='rejected',processing_error_code='capacity' WHERE id=$1",
					[id],
				);
				return 400;
			}
			await c.query(
				"INSERT INTO crm.contacts(tenant_id,id,owner_id,source_id,first_name,last_name,email,phone_e164,lifecycle_status,consent_at,consent_text) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'new',now(),$9)",
				[
					t,
					contact,
					f.owner,
					f.source,
					data.first_name,
					data.last_name,
					data.email,
					phone,
					f.consent_text,
				],
			);
			await enqueue(c, t, "contact.created", `lead:${id}`, {
				entity_id: contact,
				recipient: f.owner,
			});
		}
		await c.query(
			"INSERT INTO crm.contact_consent_events(tenant_id,contact_id,purpose,action,consent_text_version,source,captured_at,evidence_reference,request_id) VALUES($1,$2,'other','granted',$3,'form',now(),$4,$5)",
			[t, contact, f.consent_text, id, request],
		);
		await c.query(
			"UPDATE crm.lead_submissions SET processed_at=now(),status='accepted',validated_payload=$2,resulting_contact_id=$3 WHERE id=$1",
			[id, data, contact],
		);
		await c.query(
			"INSERT INTO crm.audit_events(tenant_id,actor_type,action,entity_type,entity_id,changes,request_id) VALUES($1,'system',$2,'contact',$3,$4,$5)",
			[
				t,
				matches.rowCount ? "lead.matched" : "lead.created",
				contact,
				{ form: f.id, submission: id },
				request,
			],
		);
		return 202;
	});
}
export async function redact(db: Database, t: string, id: string) {
	await tx(db, t, async (c) => {
		await c.query(
			"UPDATE crm.lead_submissions SET source_ip_hash=NULL,validated_payload=NULL WHERE id=$1 AND processed_at<=now()-interval '30 days'",
			[id],
		);
	});
}
