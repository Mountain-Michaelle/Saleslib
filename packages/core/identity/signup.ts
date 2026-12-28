import { createHash, createHmac, randomUUID } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { activation, signup } from "@saleslib/contracts/v1/identity";
import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { context, samples } from "../crm/index.ts";
import type { Send } from "../daily/alerts.ts";
import { enqueue, type Job } from "../daily/queue.ts";
import { addressKey } from "../daily/suppression.ts";
import { consume } from "./index.ts";

const digest = (s: string) => createHash("sha256").update(s).digest();
function verification(id: string) {
	const key = process.env.SESSION_KEY;
	if (!key || !/^[0-9a-f]{64}$/i.test(key))
		throw Error("SESSION_KEY missing for verification");
	return createHmac("sha256", key)
		.update(`verify-email/${id}`)
		.digest("base64url");
}
function allowed(email: string) {
	return process.env.SIGNUP_EMAILS?.split(",").some(
		(e) => e.trim().toLowerCase() === email,
	);
}
export async function register(db: Database, body: unknown, ip: string) {
	const result = signup.safeParse(body);
	if (!result.success) return 400;
	const { name, email } = result.data;
	if (!process.env.SIGNUP_EMAILS || !process.env.SESSION_KEY) return 503;
	if (
		!(await consume(db, `signup:${ip}`, 20)) ||
		!(await consume(db, `signup-mail:${email}`, 5))
	)
		return 429;
	if (!allowed(email)) return 202;
	const {
		rows: [existing],
	} = await db.query(
		"SELECT id,default_tenant_id,email_verified_at FROM crm.users WHERE lower(email)=$1",
		[email],
	);
	if (existing?.email_verified_at) return 202;
	const tenant = existing?.default_tenant_id ?? randomUUID(),
		user = existing?.id ?? randomUUID(),
		id = randomUUID();
	await tx(db, tenant, async (c) => {
		if (
			!existing &&
			!(
				await c.query("SELECT crm.begin_owner($1,$2,$3,$4) ok", [
					user,
					email,
					name,
					process.env.TENANT_REGION ?? "eu",
				])
			).rows[0].ok
		)
			return;
		if (
			!(await c.query("SELECT 1 FROM crm.tenants WHERE status='provisioning'"))
				.rowCount
		)
			return;
		await c.query(
			"INSERT INTO crm.auth_tokens(id,user_id,purpose,token_hash,expires_at) VALUES($1,$2,'verify_email',$3,now()+interval '30 minutes')",
			[id, user, digest(verification(id))],
		);
		await enqueue(c, tenant, "auth.verify", id, { id });
	});
	return 202;
}
export async function deliverVerification(
	db: Database,
	j: Job,
	id: string,
	send?: Send,
) {
	const {
		rows: [row],
	} = await db.query(
		"SELECT u.email FROM crm.auth_tokens a JOIN crm.users u ON u.id=a.user_id WHERE a.id=$1 AND u.default_tenant_id=$2 AND a.token_hash=$3 AND a.used_at IS NULL AND a.expires_at>now() AND u.email_verified_at IS NULL",
		[id, j.tenant_id, digest(verification(id))],
	);
	if (!row || !allowed(row.email)) return;
	const origin = process.env.ALLOWED_ORIGINS?.split(",")[0];
	if (
		!send ||
		!origin ||
		new URL(origin).origin !== origin ||
		(!origin.startsWith("https://") && process.env.APP_ENV !== "test")
	)
		throw Error("Verification sender unavailable");
	if (
		await tx(
			db,
			j.tenant_id,
			async (c) =>
				(
					await c.query(
						"SELECT 1 FROM crm.email_suppressions WHERE address_key=$1",
						[addressKey(j.tenant_id, row.email)],
					)
				).rowCount,
		)
	)
		return;
	await send(
		row.email,
		"auth.verify",
		j.id,
		`${origin}/verify-email#${verification(id)}`,
	);
}
export async function activate(db: Database, body: unknown, ip: string) {
	const parsed = activation.safeParse(body);
	if (!parsed.success) return 400;
	const { password, token, timezone, locale, currency } = parsed.data;
	if (!(await consume(db, `activate:${ip}`, 20))) return 429;
	if (
		/^(?:password|letmein|qwerty|123456|admin|welcome|iloveyou|saleslib)|^(.)\1+$/i.test(
			password,
		)
	)
		return 422;
	try {
		new Intl.DateTimeFormat(locale, { timeZone: timezone });
	} catch {
		return 400;
	}
	const {
		rows: [r],
	} = await db.query(
		"SELECT u.default_tenant_id,u.email FROM crm.auth_tokens a JOIN crm.users u ON u.id=a.user_id WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() AND u.email_verified_at IS NULL",
		[digest(token)],
	);
	if (!r || !allowed(r.email)) return 400;
	const secret = await hash(password, {
		memoryCost: 19456,
		timeCost: 2,
		parallelism: 1,
	});
	const days = Number(process.env.TRIAL_DAYS);
	if (!Number.isInteger(days) || days <= 0 || days > 3650) return 503;
	return tx(db, r.default_tenant_id, async (c) => {
		if (
			!(
				await c.query("SELECT 1 FROM pg_timezone_names WHERE name=$1", [
					timezone,
				])
			).rowCount
		)
			return 400;
		const {
			rows: [{ member }],
		} = await c.query("SELECT crm.activate_owner($1,$2,$3,$4,$5,$6) member", [
			digest(token),
			secret,
			days,
			timezone,
			locale,
			currency,
		]);
		if (!member) return 400;
		const ctx = await context(
			c,
			{ tenant_id: r.default_tenant_id, membership_id: member },
			randomUUID(),
		);
		await samples(ctx, randomUUID());
		await c.query(
			"INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id) VALUES($1,'user',$2,'workspace.activated','tenant',$1,$3)",
			[ctx.t, member, ctx.requestId],
		);
		await enqueue(
			c,
			ctx.t,
			"billing.trial",
			`trial:${ctx.t}`,
			{},
			new Date(Date.now() + days * 86400000),
		);
		return 201;
	});
}
