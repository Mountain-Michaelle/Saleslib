import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
	type Database,
	type TenantQuery,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { CompactEncrypt, compactDecrypt } from "jose";
import { Secret, TOTP } from "otpauth";
import type { Send } from "../daily/alerts.ts";
import { enqueue, type Job } from "../daily/queue.ts";
import { addressKey } from "../daily/suppression.ts";

type Who = {
	role: string;
	membership_id: string;
	tenant_id: string;
	user_id: string;
};
const hash = (code: string) => createHash("sha256").update(code).digest();
function encryptionKey() {
	const key = process.env.ENCRYPTION_KEY;
	if (!key || !/^[0-9a-f]{64}$/i.test(key))
		throw Error("ENCRYPTION_KEY unavailable");
	return Buffer.from(key, "hex");
}
export async function required(c: TenantQuery, who: Who) {
	if (process.env.APP_ENV !== "staging" && !process.env.ENCRYPTION_KEY)
		return false;
	return (
		["owner", "admin"].includes(who.role) ||
		(await c.query("SELECT crm.is_operator($1) required", [who.membership_id]))
			.rows[0].required === true
	);
}
export async function securityNotice(
	c: TenantQuery,
	who: Who,
	action: string,
	request: string,
) {
	await c.query(
		"UPDATE crm.sessions SET revoked_at=now(),revoked_reason=$2 WHERE user_id=$1 AND revoked_at IS NULL",
		[who.user_id, action],
	);
	await c.query(
		"INSERT INTO crm.security_events(user_id,type,request_id) VALUES($1,$2,$3)",
		[who.user_id, action, request],
	);
	await c.query(
		"INSERT INTO crm.audit_events(tenant_id,actor_type,actor_membership_id,action,entity_type,entity_id,request_id) VALUES($1,'user',$2,$3,'membership',$2,$4)",
		[who.tenant_id, who.membership_id, action, request],
	);
	await enqueue(c, who.tenant_id, "auth.security", `auth:${randomUUID()}`, {
		id: who.user_id,
		action,
	});
}
export async function securityMail(
	db: Database,
	j: Job,
	data: Record<string, string>,
	send?: Send,
) {
	const {
		rows: [u],
	} = await db.query(
		"SELECT email FROM crm.users WHERE id=$1 AND default_tenant_id=$2 AND email_verified_at IS NOT NULL",
		[data.id, j.tenant_id],
	);
	if (!u) return;
	if (!send) throw Error("Security mail unavailable");
	if (
		await tx(
			db,
			j.tenant_id,
			async (c) =>
				(
					await c.query(
						"SELECT 1 FROM crm.email_suppressions WHERE address_key=$1",
						[addressKey(j.tenant_id, u.email)],
					)
				).rowCount,
		)
	)
		return;
	await send(u.email, data.action, j.id);
}
export async function factor(
	c: TenantQuery,
	who: Who,
	input: { email: string; code?: string; regenerate?: boolean },
	request: string,
	stepUp = false,
) {
	const user = who.user_id;
	const {
		rows: [cred],
	} = await c.query(
		"SELECT id,secret_encrypted,verified_at,created_at FROM crm.mfa_credentials WHERE user_id=$1 AND revoked_at IS NULL FOR UPDATE",
		[user],
	);
	if (
		stepUp &&
		(!cred?.verified_at || !input.code || !/^\d{6}$/.test(input.code))
	)
		return null;
	if (!cred && !(await required(c, who))) return false;
	if (!cred?.verified_at && !input.code) {
		const id = randomUUID(),
			otp = new TOTP({
				issuer: "Saleslib",
				label: input.email,
				secret: new Secret({ size: 20 }),
			});
		const encrypted = await new CompactEncrypt(Buffer.from(otp.secret.base32))
			.setProtectedHeader({
				alg: "dir",
				enc: "A256GCM",
				kid: "v1",
				sub: user,
				jti: id,
			})
			.encrypt(encryptionKey());
		await c.query(
			"UPDATE crm.mfa_credentials SET revoked_at=now() WHERE user_id=$1 AND verified_at IS NULL AND revoked_at IS NULL",
			[user],
		);
		await c.query(
			"INSERT INTO crm.mfa_credentials(id,user_id,kind,secret_encrypted,key_id) VALUES($1,$2,'totp',$3,'v1')",
			[id, user, encrypted],
		);
		return { challenge: "enroll", uri: otp.toString() } as const;
	}
	if (!input.code) return { challenge: "verify" } as const;
	if (
		!cred ||
		(!cred.verified_at && Date.now() - cred.created_at.getTime() > 600000)
	)
		return null;
	if (cred.verified_at && !input.regenerate && input.code.length === 20) {
		const result = await c.query(
			"UPDATE crm.mfa_backup_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id",
			[user, hash(input.code.toLowerCase())],
		);
		if (!result.rowCount) return null;
		await securityNotice(c, who, "mfa_recovery", request);
		return true;
	}
	const { plaintext, protectedHeader } = await compactDecrypt(
		cred.secret_encrypted,
		encryptionKey(),
		{
			keyManagementAlgorithms: ["dir"],
			contentEncryptionAlgorithms: ["A256GCM"],
		},
	);
	if (protectedHeader.sub !== user || protectedHeader.jti !== cred.id)
		throw Error("Credential mismatch");
	const otp = new TOTP({
		secret: Secret.fromBase32(Buffer.from(plaintext).toString()),
	});
	const now = Date.now(),
		delta = otp.validate({ token: input.code, window: 1, timestamp: now });
	if (delta === null) return null;
	const verified = await c.query(
		"UPDATE crm.mfa_credentials SET verified_at=coalesce(verified_at,now()),last_step=$2 WHERE id=$1 AND (last_step IS NULL OR last_step<$2) RETURNING id",
		[cred.id, Math.floor(now / 30000) + delta],
	);
	if (!verified.rowCount) return null;
	if (cred.verified_at && !input.regenerate) return true;
	const codes = Array.from({ length: 10 }, () =>
		randomBytes(10).toString("hex"),
	);
	await c.query(
		"UPDATE crm.mfa_backup_codes SET used_at=now() WHERE user_id=$1 AND used_at IS NULL",
		[user],
	);
	await c.query(
		"INSERT INTO crm.mfa_backup_codes(user_id,code_hash) SELECT $1,unnest($2::bytea[])",
		[user, codes.map(hash)],
	);
	await securityNotice(
		c,
		who,
		cred.verified_at ? "mfa_regenerated" : "mfa_enrolled",
		request,
	);
	return { challenge: "backup", codes } as const;
}
