import { createHash, createHmac, randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import {
	activation,
	googleActivation,
	resetPassword,
	resetRequest,
	signup,
} from "@saleslib/contracts/v1/identity";
import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { changeUsage } from "../authz/index.ts";
import { context, samples } from "../crm/index.ts";
import type { Send } from "../daily/alerts.ts";
import { enqueue, type Job } from "../daily/queue.ts";
import { addressKey } from "../daily/suppression.ts";
import type { GoogleIdentity } from "./google.ts";
import { consume } from "./index.ts";
import { securityNotice } from "./mfa.ts";

const digest = (s: string) => createHash("sha256").update(s).digest();
export function verification(id: string, reset = false) {
	const key = process.env.SESSION_KEY;
	if (!key || !/^[0-9a-f]{64}$/i.test(key))
		throw Error("SESSION_KEY missing for verification");
	return createHmac("sha256", key)
		.update((reset ? "reset-password/" : "verify-email/") + id)
		.digest("base64url");
}
export async function pendingEmail(db: Database, token: unknown) {
	const value = activation.shape.token.safeParse(token);
	if (!value.success) return;
	const {
		rows: [owner],
	} = await db.query(
		`SELECT u.email FROM crm.auth_tokens a JOIN crm.users u ON u.id=a.user_id
 WHERE a.token_hash=$1 AND a.purpose='verify_email' AND a.used_at IS NULL AND a.expires_at>now()
 AND a.onboarding->>'pending'='true' AND u.email_verified_at IS NULL AND u.status='locked' AND u.password_hash='pending'`,
		[digest(value.data)],
	);
	return owner?.email as string | undefined;
}
export async function register(
	db: Database,
	body: unknown,
	ip: string,
	google?: GoogleIdentity,
) {
	const submission = body as {
		workspace?: unknown;
		activation?: Record<string, unknown>;
	};
	const start = google ? undefined : resetRequest.safeParse(body);
	const result = signup.safeParse(
		google
			? submission?.workspace
			: start?.success
				? { ...start.data, name: "New workspace" }
				: body,
	);
	if (!result.success) return 400;
	const { name, email, profile } = result.data;
	if (google && (google.email !== email || !profile)) return 400;
	if (
		google &&
		(!process.env.ENCRYPTION_KEY ||
			!(await db.query("SELECT crm.google_owner_allowed($1) ok", [email]))
				.rows[0].ok)
	)
		return 503;
	if (!process.env.SESSION_KEY) return 503;
	if (!(await db.query("SELECT crm.can_register($1) ok", [email])).rows[0].ok)
		return 202;
	if (
		!(await consume(db, `signup:${ip}`, 20)) ||
		!(await consume(db, `signup-mail:${email}`, 5))
	)
		return 429;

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
	const created = await tx(db, tenant, async (c) => {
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
			"INSERT INTO crm.auth_tokens(id,user_id,purpose,token_hash,expires_at,onboarding) VALUES($1,$2,'verify_email',$3,now()+interval '30 minutes',$4)",
			[
				id,
				user,
				digest(verification(id)),
				start?.success
					? { pending: true, name }
					: profile
						? { ...profile, name }
						: null,
			],
		);
		if (!google) await enqueue(c, tenant, "auth.verify", id, { id });
		return true;
	});
	if (google && created)
		return activate(
			db,
			{ ...submission.activation, token: verification(id) },
			ip,
			google,
		);
	return 202;
}
export async function deliverVerification(
	db: Database,
	j: Job,
	id: string,
	send?: Send,
) {
	const reset = j.type === "auth.reset";
	const {
		rows: [row],
	} = await db.query(
		"SELECT u.email,a.onboarding->>'pending'='true' onboarding,u.password_hash='invited' staff,a.expires_at-a.created_at>=interval '23 hours' first_claim FROM crm.auth_tokens a JOIN crm.users u ON u.id=a.user_id WHERE a.id=$1 AND u.default_tenant_id=$2 AND a.token_hash=$3 AND a.used_at IS NULL AND a.expires_at>now() AND a.purpose=$4 AND (u.email_verified_at IS NULL)=($4='verify_email')",
		[
			id,
			j.tenant_id,
			digest(verification(id, reset)),
			reset ? "reset_password" : "verify_email",
		],
	);
	if (!row) return;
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
		j.type,
		j.id,
		`${origin}/${reset ? "reset-password" : row.staff ? "verify-email?claim=member" : row.first_claim ? "verify-email?claim=first" : row.onboarding ? "verify-email?claim=workspace" : "verify-email"}#${verification(id, reset)}`,
	);
}
export async function activate(
	db: Database,
	body: unknown,
	ip: string,
	google?: GoogleIdentity,
) {
	const parsed = google
		? googleActivation.safeParse(body)
		: activation.safeParse(body);
	if (!parsed.success) return 400;
	const { token, timezone, locale, currency } = parsed.data;
	const local = google ? undefined : activation.parse(parsed.data);
	const password = local?.password,
		workspace = local?.workspace;
	if (!(await consume(db, `activate:${ip}`, 20))) return 429;
	if (password !== undefined && weak(password)) return 422;
	try {
		new Intl.DateTimeFormat(locale, { timeZone: timezone });
	} catch {
		return 400;
	}
	const {
		rows: [r],
	} = await db.query(
		"SELECT u.default_tenant_id,u.email,a.onboarding->>'pending'='true' pending,u.password_hash='invited' staff FROM crm.auth_tokens a JOIN crm.users u ON u.id=a.user_id WHERE token_hash=$1 AND a.purpose='verify_email' AND used_at IS NULL AND expires_at>now() AND u.email_verified_at IS NULL",
		[digest(token)],
	);
	if (!r || (google && (r.staff || google.email !== r.email))) return 400;
	if (
		r.pending ? !workspace?.profile || workspace.email !== r.email : !!workspace
	)
		return 400;
	if (
		(
			await db.query(
				"SELECT to_regprocedure('crm.claim_check(bytea)') IS NOT NULL enabled",
			)
		).rows[0].enabled
	) {
		const claim = (
			await db.query("SELECT crm.claim_check($1) secret", [digest(token)])
		).rows[0].secret;
		if (
			claim &&
			(!password || claim === "expired" || !(await verify(claim, password)))
		)
			return 400;
	}
	// Only the verified Google callback can create an identity without a local password.
	if (!google && !password) return 400;
	const secret =
		password === undefined
			? "google-only"
			: await hash(password, {
					memoryCost: 19456,
					timeCost: 2,
					parallelism: 1,
				});
	const days = trialDays();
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
		if (r.staff) {
			if (
				!(
					await c.query("SELECT crm.accept_staff($1,$2) ok", [
						digest(token),
						secret,
					])
				).rows[0].ok
			)
				return 400;
			await changeUsage(c, r.default_tenant_id, "seats", 1);
			return 201;
		}
		if (
			workspace &&
			!(
				await c.query("SELECT crm.prepare_signup($1,$2) ok", [
					digest(token),
					{ ...workspace.profile, name: workspace.name },
				])
			).rows[0].ok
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
		if (google)
			await c.query("SELECT crm.link_google($1,$2,$3)", [
				google.email,
				google.subject,
				digest(token),
			]);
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
export async function forgot(db: Database, body: unknown, ip: string) {
	const result = resetRequest.safeParse(body);
	if (!result.success) return 400;
	const { email } = result.data;
	if (!(await consume(db, `forgot:${ip}`, 20))) return 429;
	if (!(await consume(db, `forgot-mail:${email}`, 5))) return 202;
	const {
		rows: [user],
	} = await db.query(
		"SELECT id,default_tenant_id FROM crm.users WHERE lower(email)=$1 AND email_verified_at IS NOT NULL AND status='active' AND password_hash<>'google-only'",
		[email],
	);
	if (!user) return 202;
	await tx(db, user.default_tenant_id, async (c) => {
		const id = randomUUID();
		await c.query(
			"INSERT INTO crm.auth_tokens(id,user_id,purpose,token_hash,expires_at) VALUES($1,$2,'reset_password',$3,now()+interval '30 minutes')",
			[id, user.id, digest(verification(id, true))],
		);
		await enqueue(c, user.default_tenant_id, "auth.reset", id, { id });
	});
	return 202;
}
export async function reset(db: Database, body: unknown, ip: string) {
	const parsed = resetPassword.safeParse(body);
	if (!parsed.success) return 400;
	if (!(await consume(db, `reset:${ip}`, 20))) return 429;
	const { token, password } = parsed.data;
	if (weak(password)) return 422;
	const {
		rows: [u],
	} = await db.query(
		"SELECT u.id,u.default_tenant_id FROM crm.users u JOIN crm.auth_tokens a ON a.user_id=u.id WHERE a.purpose='reset_password' AND u.password_hash<>'google-only' AND a.token_hash=$1 AND a.used_at IS NULL AND a.expires_at>now()",
		[digest(token)],
	);
	if (!u) return 400;
	const secret = await hash(password, {
		memoryCost: 19456,
		timeCost: 2,
		parallelism: 1,
	});
	return tx(db, u.default_tenant_id, async (c) => {
		const {
			rows: [m],
		} = await c.query(
			"SELECT id,role FROM crm.memberships WHERE user_id=$1 AND status='active'",
			[u.id],
		);
		if (
			!m ||
			!(
				await c.query("SELECT crm.reset_password($1,$2,$3) ok", [
					u.id,
					digest(token),
					secret,
				])
			).rows[0].ok
		)
			return 400;
		await securityNotice(
			c,
			{
				user_id: u.id,
				tenant_id: u.default_tenant_id,
				membership_id: m.id,
				role: m.role,
			},
			"password_reset",
			randomUUID(),
		);
		return 201;
	});
}

export function weak(password: string) {
	return /^(?:password|letmein|qwerty|123456|admin|welcome|iloveyou|saleslib)|^(.)\1+$/i.test(
		password,
	);
}

export function trialDays() {
	return Number(process.env.TRIAL_DAYS ?? 7);
}
