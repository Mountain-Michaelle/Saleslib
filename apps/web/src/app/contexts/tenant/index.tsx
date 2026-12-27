import type { session } from "@saleslib/contracts/v1/identity";
import { createContext, type PropsWithChildren, useContext } from "react";

type Membership = ReturnType<typeof session.parse>;
const TenantContext = createContext<Membership | null>(null);
export function TenantProvider({
	value,
	children,
}: PropsWithChildren<{ value: Membership | null }>) {
	return (
		<TenantContext.Provider value={value}>{children}</TenantContext.Provider>
	);
}
export const useTenant = () => useContext(TenantContext);
export function usePermission(action: "audit") {
	const role = useTenant()?.role;
	return action === "audit" && (role === "admin" || role === "owner");
}
