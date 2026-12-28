import { createHash } from "node:crypto";
import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { Webhook } from "standardwebhooks";
import { z } from "zod/mini";

const signal = z.object({
	type: z.enum(["email.bounced", "email.complained"]),
	data: z.object({ to: z.array(z.email()).check(z.length(1)) }),
});
export function addressKey(tenant: string, email: string) {
	return createHash("sha256")
		.update(tenant)
		.update(email.trim().toLowerCase())
		.digest();
}
export async function feedback(
	db: Database,
	payload: Uint8Array,
	headers: Headers,
	secret: string,
) {
	const id = headers.get("svix-id");
	if (!id || id.length > 255) return false;
	let verified: unknown;
	try {
		verified = new Webhook(secret).verify(payload, {
			"webhook-id": id,
			"webhook-signature": headers.get("svix-signature") ?? "",
			"webhook-timestamp": headers.get("svix-timestamp") ?? "",
		});
	} catch {
		return false;
	}
	const result = signal.safeParse(verified);
	if (!result.success) return false;
	const address = result.data.data.to[0].toLowerCase();
	// System email goes to one verified global identity. Never trust a workspace ID from a provider.
	const {
		rows: [user],
	} = await db.query(
		"SELECT default_tenant_id FROM crm.users WHERE lower(email)=$1",
		[address],
	);
	if (!user) return true;
	const tenant = user.default_tenant_id;
	await tx(db, tenant, (c) =>
		c.query(
			"INSERT INTO crm.email_suppressions(tenant_id,address_key,provider,event_id,reason) VALUES($1,$2,'resend',$3,$4) ON CONFLICT DO NOTHING",
			[tenant, addressKey(tenant, address), id, result.data.type],
		),
	);
	return true;
}
