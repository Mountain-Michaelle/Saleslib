import { createHash } from "node:crypto";
import { changeRole } from "@saleslib/contracts/v1/billing";
import { allowsTenant } from "../authz/index.ts";
import { type Context, check } from "../crm/transaction.ts";

export async function members(ctx: Context, cursor: string | null) {
	check(
		allowsTenant(ctx.p, ctx.t, "members", {
			member: { current: "invite", next: "rep" },
		}),
		"forbidden",
		403,
	);
	const { rows } = await ctx.db.query(
		`SELECT m.id,u.email,m.role,m.status,m.version,crm.is_operator(m.id) AS operator
 FROM crm.memberships m JOIN crm.users u ON u.id=m.user_id
 WHERE m.tenant_id=$1 AND ($2::uuid IS NULL OR m.id>$2) ORDER BY m.id LIMIT 51`,
		[ctx.t, cursor],
	);
	return {
		status: 200 as const,
		body: {
			items: rows.slice(0, 50),
			next_cursor: rows.length > 50 ? rows[49].id : null,
		},
	};
}

export async function setRole(ctx: Context, token: string, body: unknown) {
	const parsed = changeRole.safeParse(body);
	check(parsed.success, "invalid_role");
	const { id, role, version } = parsed.data;
	const member = (
		await ctx.db.query(
			"SELECT role FROM crm.memberships WHERE tenant_id=$1 AND id=$2",
			[ctx.t, id],
		)
	).rows[0];
	check(
		member &&
			ctx.m !== id &&
			allowsTenant(ctx.p, ctx.t, "members", {
				member: { current: member.role, next: role },
			}),
		"forbidden",
		403,
	);
	const result = await ctx.db.query(
		"SELECT crm.change_member_role($1,$2,$3,$4,$5) ok",
		[
			createHash("sha256").update(token).digest(),
			id,
			version,
			role,
			ctx.requestId,
		],
	);
	check(result.rows[0].ok, "member_changed", 409);
	return { status: 200 as const, body: { ok: true } };
}
