import { createHash, randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { auditPage, session } from "@saleslib/contracts/v1/identity";
import {
	type Database,
	type TenantQuery,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { allowsTenant } from "../authz/index.ts";
import type { GoogleIdentity } from "./google.ts";
import { factor, required } from "./mfa.ts";
import { dashboard, review } from "./operations.ts";

const digest = (text: string) => createHash("sha256").update(text).digest();
const dummy = hash(randomBytes(32), {
	memoryCost: 19456,
	timeCost: 2,
	parallelism: 1,
});
export class TenantLimit extends Error {}
type RequestInfo = { requestId: string; ip: string };
export async function consume(db: Database, key: string, limit: number) {
	const { rows } = await db.query(
		`
 INSERT INTO crm.login_limits AS l (key,attempts,expires_at) VALUES($1,1,now()+interval '15 minutes')
 ON CONFLICT(key) DO UPDATE SET
 attempts=CASE WHEN l.expires_at<=now() THEN 1 ELSE least(l.attempts+1,$2+1) END,
 expires_at=CASE WHEN l.expires_at<=now() THEN excluded.expires_at ELSE l.expires_at END
 RETURNING attempts`,
		[digest(key), limit],
	);
	return rows[0].attempts <= limit;
}
// Reserve both slots before hashing so concurrent guesses cannot bypass the limit.
// Roll back both counters if either window is full. Never hold locks during Argon2.
async function reserveLogin(db: Database, ip: string, email: string) {
	const keys = [digest(`ip:${ip}`), digest(`email:${email}`)];
	const client = await db.connect();
	try {
		await client.query("BEGIN");
		const { rows } = await client.query<{
			ip: boolean;
			window_end: string;
			retry: number;
		}>(
			`
 INSERT INTO crm.login_limits AS l(key,attempts,expires_at)
 VALUES ($1,1,now()+interval '15 minutes'),($2,1,now()+interval '15 minutes')
 ON CONFLICT(key) DO UPDATE SET
 attempts=CASE WHEN l.expires_at<=now() THEN 1 ELSE l.attempts+1 END,
 expires_at=CASE WHEN l.expires_at<=now() OR l.attempts=0 THEN excluded.expires_at ELSE l.expires_at END
 RETURNING key=$1 AS ip,expires_at::text AS window_end,
 CASE WHEN attempts > (CASE WHEN key=$1 THEN 20 ELSE 5 END)
 THEN greatest(1,ceil(extract(epoch from expires_at-clock_timestamp())))::int ELSE 0 END AS retry`,
			keys,
		);
		const retryAfter = Math.max(...rows.map((r) => r.retry));
		await client.query(retryAfter ? "ROLLBACK" : "COMMIT");
		if (retryAfter) return { retryAfter };
		// Match the original window so late completions cannot refund a newer attempt.

		return {
			async release(c: TenantQuery, signedIn: boolean) {
				for (const [i, key] of keys.entries()) {
					await c.query(
						`UPDATE crm.login_limits SET attempts=CASE WHEN $3 THEN 0 ELSE greatest(0,attempts-1) END
 WHERE key=$1 AND expires_at=$2`,
						[
							key,
							rows.find((row) => row.ip === (i === 0))?.window_end,
							signedIn && i === 1,
						],
					);
				}
			},
		};
	} catch (e) {
		await client.query("ROLLBACK").catch(() => {});
		throw e;
	} finally {
		client.release();
	}
}
async function audit(
	c: TenantQuery,
	info: RequestInfo,
	who: ReturnType<typeof session.parse>,
	action: "session.login" | "session.logout",
	id: string,
) {
	await c.query(
		`INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id,ip)
 VALUES($1,'user',$2,$3,'session',$4,$5,$6)`,
		[who.tenant_id, who.membership_id, action, id, info.requestId, info.ip],
	);
	await c.query(
		"INSERT INTO crm.security_events(user_id,type,ip,request_id) VALUES($1,$2,$3,$4)",
		[
			who.user_id,
			action === "session.login" ? "login_ok" : "session_revoked",
			info.ip,
			info.requestId,
		],
	);
}
async function membership(c: TenantQuery, user: string) {
	const { rows } = await c.query(
		`SELECT m.user_id,m.tenant_id,m.id AS membership_id,m.role,t.name AS tenant_name,t.status AS tenant_status, to_regclass('crm.problem_reports') IS NOT NULL AS reporting
 FROM crm.memberships m JOIN crm.tenants t USING(tenant_id)
 WHERE m.user_id=$1 AND m.status='active' AND (t.status='active' OR (t.status IN ('past_due','suspended','cancelling') AND EXISTS (SELECT FROM crm.subscriptions s WHERE s.tenant_id=t.tenant_id)))`,
		[user],
	);
	return rows.length === 1 ? session.parse(rows[0]) : null;
}
export function identity(db: Database, worker: Database) {
	async function login(
		input: {
			email: string;
			password?: string;
			google?: "login" | "link";
			code?: string;
			regenerate?: boolean;
		},
		info: RequestInfo,
		previous?: string,
		google?: GoogleIdentity,
	) {
		if (input.google && (!google || google.email !== input.email)) return null;
		if (input.google !== "login" && !input.password) return null;
		const { release, retryAfter } = await reserveLogin(
			db,
			info.ip,
			input.email,
		);
		if (!release) return { retryAfter };
		const {
			rows: [user],
		} = await db.query(
			`SELECT id,password_hash,default_tenant_id,version${input.google ? ",google_subject" : ""} FROM crm.users WHERE lower(email)=$1 AND status='active' AND email_verified_at IS NOT NULL`,
			[input.email],
		);
		const googleOnly = user?.password_hash === "google-only";
		const valid =
			input.google === "login"
				? !!google && user?.google_subject === google.subject
				: (await verify(
						googleOnly ? await dummy : (user?.password_hash ?? (await dummy)),
						input.password ?? "",
					)) && !googleOnly;
		if (user && valid && !(input.google === "link" && user.google_subject)) {
			const result = await tx(db, user.default_tenant_id, async (c) => {
				const updated = await c.query(
					`SELECT id FROM crm.users
 WHERE id=$1 AND version=$2 AND status='active' AND email_verified_at IS NOT NULL FOR UPDATE`,
					[user.id, user.version],
				);
				if (!updated.rowCount) throw Error("Concurrent identity change");
				const who = await membership(c, user.id);
				if (!who) throw new InactiveMembership();
				if (user.password_hash === "google-only") who.googleOnly = true;
				const proof = await factor(c, who, input, info.requestId);
				if (proof === null) return null;
				await release(c, typeof proof !== "object");
				if (typeof proof === "object") return proof;
				await c.query(
					"UPDATE crm.users SET last_login_at=now(),updated_at=now(),version=version+1 WHERE id=$1",
					[user.id],
				);
				if (previous)
					await c.query(
						"UPDATE crm.sessions SET revoked_at=now(),revoked_reason='rotation' WHERE token_hash=$1 AND user_id=$2 AND revoked_at IS NULL",
						[digest(previous), user.id],
					);
				const token = randomBytes(32).toString("base64url");
				const {
					rows: [created],
				} = await c.query(
					`INSERT INTO crm.sessions(user_id,tenant_id,active_membership_id,token_hash,expires_at,ip,mfa_verified_at)
 VALUES($1,$2,$3,$4,now()+interval '12 hours',$5,CASE WHEN $6 THEN now() END) RETURNING id`,
					[
						user.id,
						who.tenant_id,
						who.membership_id,
						digest(token),
						info.ip,
						proof,
					],
				);
				if (input.google === "link" && google)
					await c.query("SELECT crm.link_google($1,$2,$3)", [
						google.email,
						google.subject,
						digest(token),
					]);
				await audit(c, info, who, "session.login", created.id);
				if (proof)
					who.operator = (
						await c.query("SELECT crm.is_operator($1) ok", [who.membership_id])
					).rows[0].ok;
				return { who, token };
			}).catch((error) => {
				if (error instanceof InactiveMembership) return null;
				throw error;
			});
			if (result) return result;
		}
		await db.query(
			"INSERT INTO crm.security_events(type,ip,request_id) VALUES('login_failed',$1,$2)",
			[info.ip, info.requestId],
		);
		return null;
	}
	async function access<T = never>(
		token: string,
		action:
			| "session"
			| "logout"
			| "audit"
			| ((c: TenantQuery, who: ReturnType<typeof session.parse>) => Promise<T>),
		info: RequestInfo,
		cursor?: string,
		charge = true,
	) {
		const key = digest(token);
		const {
			rows: [binding],
		} = await db.query(
			charge && action !== "logout"
				? `WITH binding AS (
 SELECT tenant_id FROM crm.sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()
), counted AS (
 INSERT INTO crm.login_limits AS l(key,attempts,expires_at)
 SELECT convert_to('tenant/api/'||tenant_id::text,'UTF8'),1,now()+interval '1 minute' FROM binding
 ON CONFLICT(key) DO UPDATE SET
 attempts=CASE WHEN l.expires_at<=now() THEN 1 ELSE least(l.attempts+1,301) END,
 expires_at=CASE WHEN l.expires_at<=now() THEN excluded.expires_at ELSE l.expires_at END
 RETURNING attempts
) SELECT tenant_id,attempts FROM binding CROSS JOIN counted`
				: "SELECT tenant_id FROM crm.sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()",
			[key],
		);
		if (!binding) return null;
		if (binding.attempts > 300) throw new TenantLimit();
		return tx(db, binding.tenant_id, async (c) => {
			const {
				rows: [s],
			} = await c.query(
				`SELECT s.id,s.user_id,s.active_membership_id,s.mfa_verified_at,u.password_hash='google-only' google_only FROM crm.sessions s JOIN crm.users u ON u.id=s.user_id
 WHERE s.token_hash=$1 AND s.tenant_id=$2 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.status='active' AND u.email_verified_at IS NOT NULL`,
				[key, binding.tenant_id],
			);
			if (!s) return null;
			const who = await membership(c, s.user_id);
			if (!who || s.active_membership_id !== who.membership_id) return null;
			if (
				!s.mfa_verified_at &&
				action !== "logout" &&
				((await required(c, who)) ||
					(
						await c.query(
							"SELECT 1 FROM crm.mfa_credentials WHERE user_id=$1 AND verified_at IS NOT NULL AND revoked_at IS NULL",
							[s.user_id],
						)
					).rowCount)
			)
				return null;
			if (s.google_only) who.googleOnly = true;
			if (s.mfa_verified_at && action !== "logout")
				who.operator = (
					await c.query("SELECT crm.is_operator($1) ok", [who.membership_id])
				).rows[0].ok;
			if (typeof action === "function")
				return { who, page: await action(c, who) };
			if (action === "logout") {
				const revoked = await c.query(
					"UPDATE crm.sessions SET revoked_at=now(),revoked_reason='logout' WHERE id=$1 AND revoked_at IS NULL",
					[s.id],
				);
				if (revoked.rowCount) await audit(c, info, who, "session.logout", s.id);
			}
			if (action === "audit") {
				if (
					!allowsTenant(
						{
							tenantId: who.tenant_id,
							membershipId: who.membership_id,
							membershipStatus: "active",
							tenantStatus: "active",
							role: who.role,
							teamIds: [],
						},
						who.tenant_id,
						"audit",
					)
				)
					return { who, denied: true };
				const { rows } = await c.query(
					`SELECT id,actor_membership_id,action,occurred_at FROM crm.audit_events
 WHERE $1::uuid IS NULL OR (occurred_at,id)<(SELECT occurred_at,id FROM crm.audit_events WHERE id=$1)
 ORDER BY occurred_at DESC,id DESC LIMIT 51`,
					[cursor ?? null],
				);
				return {
					who,
					page: auditPage.parse({
						items: rows
							.slice(0, 50)
							.map((r) => ({ ...r, occurred_at: r.occurred_at.toISOString() })),
						next_cursor: rows.length > 50 ? rows[49].id : null,
					}),
				};
			}
			return { who };
		});
	}
	async function confirm(token: string, password: string, info: RequestInfo) {
		const result = await access(token, "session", info, undefined, false);
		if (!result?.who || !(await consume(db, `export:${result.who.user_id}`, 5)))
			return false;
		if (result.who.googleOnly) {
			if (!/^\d{6}$/.test(password)) return false;
			return tx(
				db,
				result.who.tenant_id,
				async (c) =>
					(await factor(
						c,
						result.who,
						{ email: "", code: password },
						info.requestId,
						true,
					)) === true,
			);
		}
		const user = (
			await db.query(
				"SELECT password_hash FROM crm.users WHERE id=$1 AND status='active'",
				[result.who.user_id],
			)
		).rows[0];
		return (
			!!user &&
			user.password_hash !== "google-only" &&
			(await verify(user.password_hash, password))
		);
	}
	async function operations(token: string, info: RequestInfo, body?: unknown) {
		const result = await access(
			token,
			async (c, who) =>
				(
					await c.query(
						"SELECT crm.is_operator($1) AND EXISTS(SELECT FROM crm.sessions WHERE token_hash=$2 AND mfa_verified_at IS NOT NULL) ok",
						[who.membership_id, digest(token)],
					)
				).rows[0].ok === true,
			info,
		);
		if (!result?.page) return null;
		return {
			tenant: result.who.tenant_id,
			data:
				body === undefined
					? await dashboard(worker)
					: await review(db, digest(token), body, info.requestId),
		};
	}
	return {
		async googleStatus(g: GoogleIdentity) {
			const {
				rows: [user],
			} = await db.query(
				"SELECT email_verified_at,google_subject,password_hash='invited' invited FROM crm.users WHERE email=$1",
				[g.email],
			);
			return user?.invited
				? "invited"
				: !user?.email_verified_at
					? "new"
					: user.google_subject === g.subject
						? "login"
						: user.google_subject
							? "conflict"
							: "link";
		},
		googleSignup: (body: unknown, ip: string, g: GoogleIdentity) =>
			register(db, body, ip, g),
		operations,
		login,
		access,
		confirm,
		forgot: (body: unknown, ip: string) => forgot(db, body, ip),
		reset: (body: unknown, ip: string) => reset(db, body, ip),
		pendingEmail: (token: unknown) => pendingEmail(db, token),
		signup: (body: unknown, ip: string) => register(db, body, ip),
		activate: (body: unknown, ip: string) => activate(db, body, ip),
	};
}
class InactiveMembership extends Error {}

import { activate, forgot, pendingEmail, register, reset } from "./signup.ts";

export {
	googleCallback,
	googleEnabled,
	googleIdentity,
	googleStart,
} from "./google.ts";
export { trialDays } from "./signup.ts";
