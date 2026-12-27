export const sessionKey = ["session"] as const;
export const auditKey = (user: string, tenant: string) =>
	[user, tenant, "audit"] as const;
export const contactsKey = (
	user: string,
	tenant: string,
	role: string,
	cursor?: string,
) => [user, tenant, "contacts", role, cursor] as const;
