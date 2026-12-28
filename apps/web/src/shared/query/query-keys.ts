export const sessionKey = ["session"] as const;
export const auditKey = (user: string, tenant: string) =>
	[user, tenant, "audit"] as const;
export const contactsKey = (
	user: string,
	tenant: string,
	role: string,
	cursor?: string,
	status?: string,
	q?: string,
) => [user, tenant, "contacts", role, cursor, status, q] as const;
export const contactKey = (
	user: string,
	tenant: string,
	role: string,
	id: string,
) => [user, tenant, "contact", role, id] as const;
export const recordKey = (
	user: string,
	tenant: string,
	role: string,
	path: string,
) => [user, tenant, "records", role, path] as const;
