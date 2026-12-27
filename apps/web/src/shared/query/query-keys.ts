export const sessionKey = ["session"] as const;
export const auditKey = (user: string, tenant: string) =>
	[user, tenant, "audit"] as const;
