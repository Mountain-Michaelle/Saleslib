import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router/dom";
import { queries } from "../../shared/query/query-client.ts";
import { ToastProvider } from "../../shared/ui/ToastProvider.tsx";
import { AppProvider } from "../contexts/app/index.tsx";
import { AuthProvider, useAuth } from "../contexts/auth/index.tsx";
import { FeatureFlagsProvider } from "../contexts/feature-flags/index.tsx";
import { TenantProvider } from "../contexts/tenant/index.tsx";
import { router } from "../router/index.tsx";

function ShellProviders() {
	const { session } = useAuth();
	return (
		<TenantProvider value={session}>
			<FeatureFlagsProvider>
				<AppProvider key={session?.user_id ?? "guest"} user={session?.user_id}>
					<ToastProvider>
						<RouterProvider router={router} />
					</ToastProvider>
				</AppProvider>
			</FeatureFlagsProvider>
		</TenantProvider>
	);
}
export function AppProviders() {
	return (
		<QueryClientProvider client={queries}>
			<AuthProvider>
				<ShellProviders />
			</AuthProvider>
		</QueryClientProvider>
	);
}
