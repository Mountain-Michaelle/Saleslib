import { createHash, randomUUIDv7 } from "node:crypto";
import { type Resource, receipt } from "@saleslib/contracts/v1/crm";
import type { TenantQuery } from "@saleslib/db/gateway";
import type { Principal } from "../authz/index.ts";
import { destination } from "./assignment.ts";

export class Rejection extends Error {
	status: 400 | 403 | 404 | 409 | 422 | 429;
	constructor(status: Rejection["status"], code: string) {
		super(code);
		this.status = status;
	}
}
export function check(
	condition: unknown,
	code = "invalid_record",
	status: Rejection["status"] = 422,
): asserts condition {
	if (!condition) throw new Rejection(status, code);
}
export type Context = {
	db: TenantQuery;
	t: string;
	m: string;
	p: Principal;
	requestId: string;
};
export async function context(
	db: TenantQuery,
	who: { tenant_id: string; membership_id: string },
	requestId: string,
): Promise<Context> {
	const { tenant_id: t, membership_id: m } = who;
	const p = await destination(db, t, m);
	return { db, t, m, p, requestId };
}
export const entities = {
	accounts: "account",
	contacts: "contact",
	deals: "deal",
	tasks: "task",
	activities: "activity",
	pipelines: "pipeline",
	"pipeline-stages": "pipeline_stage",
	tags: "tag",
	"lead-sources": "lead_source",
	"tenant-settings": "tenant_settings",
} as const;
export type Result = ReturnType<typeof receipt.parse>;
export type Changed = {
	id: string;
	version: number;
	owner_id?: string;
	assignee_id?: string;
	team_id?: string;
};
export async function events(
	{ db, t, m, requestId }: Context,
	name: Resource,
	action: string,
	changes: Changed[],
) {
	if (!changes.length) return;
	const entity = entities[name],
		type = `${entity}.${action}`;
	const rows = changes.map((r) => ({
		event_id: randomUUIDv7(),
		id: r.id,
		v: r.version,
		owner: r.owner_id ?? r.assignee_id,
		team: r.team_id,
	}));
	await db.query(
		`WITH changes AS (
 SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(event_id uuid,id uuid,v int,owner uuid,team uuid)
 ), audit AS (
 INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,changes,request_id)
 SELECT $2,'user',$3,$4,$5,id,jsonb_build_object('version',v),$6 FROM changes
 ), domain AS (
 INSERT INTO crm.domain_events(tenant_id,event_id,type,entity_type,entity_id,entity_version,visibility_owner_id,visibility_team_id,actor_membership_id,request_id)
 SELECT $2,event_id,$4,$5,id,v,owner,team,$3,$6 FROM changes
 )
 INSERT INTO crm.outbox_events(tenant_id,type,max_attempts,payload)
 SELECT $2,$4,5,jsonb_build_object('event_id',event_id,'entity_id',id,'entity_version',v,'recipient',owner) FROM changes`,
		[JSON.stringify(rows), t, m, type, entity, requestId],
	);
}
export async function once(
	ctx: Context,
	endpoint: string,
	key: string,
	data: unknown,
	run: () => Promise<Result>,
) {
	const { db, t, m } = ctx;
	const digest = createHash("sha256")
		.update(JSON.stringify(data))
		.digest("hex");
	const params = [t, m, endpoint, key, digest];
	const where =
		"tenant_id=$1 AND scope_kind='membership' AND scope_id=$2 AND endpoint=$3 AND key=$4";
	await db.query("SET LOCAL lock_timeout='3s'");
	const reserved = await db.query(
		`INSERT INTO crm.idempotency_keys AS k(tenant_id,scope_kind,scope_id,endpoint,key,request_hash)
 VALUES($1,'membership',$2,$3,$4,$5) ON CONFLICT(tenant_id,scope_kind,scope_id,endpoint,key)
 DO UPDATE SET request_hash=excluded.request_hash,created_at=now(),expires_at=excluded.expires_at,response_body=NULL,status_code=NULL
 WHERE k.expires_at<=now() RETURNING key`,
		params,
	);
	if (!reserved.rowCount) {
		const {
			rows: [saved],
		} = await db.query(
			`SELECT request_hash,response_body,status_code FROM crm.idempotency_keys WHERE ${where}`,
			params.slice(0, 4),
		);
		check(saved?.request_hash === digest, "key_reused");
		check(saved.status_code, "in_progress", 409);
		return {
			status: saved.status_code as 200 | 201,
			body: receipt.parse(saved.response_body),
		};
	}
	const body = receipt.parse(await run());
	const status = endpoint.endsWith("/create") ? (201 as const) : (200 as const);
	await db.query(
		`UPDATE crm.idempotency_keys SET response_body=$5,status_code=$6 WHERE ${where}`,
		[...params.slice(0, 4), body, status],
	);
	return { status, body };
}
