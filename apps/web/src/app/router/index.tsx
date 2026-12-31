import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, useLocation } from "react-router";
import { copy } from "../../shared/messages.ts";
import { Appearance, Brand, Button } from "../../shared/ui/index.tsx";
import { useApp } from "../contexts/app/index.tsx";
import { useAuth } from "../contexts/auth/index.tsx";

const Admin = lazy(() => import("../../features/admin/index.tsx"));
const dedicated = !!document.querySelector('meta[name="saleslib-console"]');
const SignIn = lazy(() =>
	import("../layouts/SignIn.tsx").then((m) => ({ default: m.SignIn })),
);

const Recovery = lazy(() => import("../layouts/Recovery.tsx"));
const GoogleReturn = lazy(
	() => import("../../features/onboarding/GoogleReturn.tsx"),
);
const Signup = lazy(() => import("../layouts/Signup.tsx"));
const Workspace = lazy(() => import("../layouts/Workspace.tsx"));
function Screen({ login }: { login: boolean }) {
	const { pathname } = useLocation();
	const consolePage = dedicated || pathname === "/admin";
	const { status, refresh, session } = useAuth();
	const { theme, change } = useApp();
	const bar = (
		<header className="flex items-center justify-between gap-3">
			<Brand />
			<Appearance value={theme} change={change} />
		</header>
	);
	if (status === "error" || status === "loading")
		return (
			<main className="min-h-dvh grid place-content-center gap-4 text-center">
				{status === "error" ? (
					<>
						<p role="alert">{copy.network}</p>
						<Button onClick={refresh}>{copy.retry}</Button>
					</>
				) : (
					<p role="status">{copy.loading}</p>
				)}
			</main>
		);
	if (login && location.pathname.endsWith("-password"))
		return (
			<Suspense fallback={bar}>
				<Recovery bar={bar} />
			</Suspense>
		);
	if (
		!session &&
		login &&
		pathname === "/sign-in" &&
		location.search === "?google=continue"
	)
		return (
			<Suspense fallback={bar}>
				<GoogleReturn bar={bar} />
			</Suspense>
		);
	if (!session && login && location.pathname !== "/sign-in")
		return (
			<Suspense fallback={bar}>
				<Signup bar={bar} />
			</Suspense>
		);
	if (!session)
		return login || consolePage ? (
			<Suspense fallback={bar}>
				<SignIn bar={bar} admin={consolePage} />
			</Suspense>
		) : (
			<Navigate to="/sign-in" replace />
		);
	if (consolePage)
		return (
			<Suspense fallback={bar}>
				<Admin
					bar={bar}
					dedicated={dedicated}
					session={session}
					key={session.membership_id}
				/>
			</Suspense>
		);
	return login ? (
		<Navigate to="/workspace" replace />
	) : (
		<Suspense fallback={<p role="status">{copy.loading}</p>}>
			<Workspace bar={bar} />
		</Suspense>
	);
}
export const router = createBrowserRouter([
	{ path: "/forgot-password", element: <Screen login /> },
	{ path: "/reset-password", element: <Screen login /> },
	{ path: "/signup", element: <Screen login /> },
	{ path: "/verify-email", element: <Screen login /> },
	{ path: "/sign-in", element: <Screen login /> },
	{ path: "/", element: <Screen login={false} /> },
	{ path: "/workspace", element: <Screen login={false} /> },
	{ path: "/contacts/:id?", element: <Screen login={false} /> },
	{ path: "/accounts/:id?", element: <Screen login={false} /> },
	{ path: "/deals/:id?", element: <Screen login={false} /> },
	{ path: "/transfers", element: <Screen login={false} /> },
	{ path: "/lead-forms", element: <Screen login={false} /> },
	{ path: "/admin", element: <Screen login={false} /> },
	{ path: "/billing", element: <Screen login={false} /> },
	{ path: "/notifications", element: <Screen login={false} /> },
	{ path: "/activities/:id?", element: <Screen login={false} /> },
	{ path: "/tasks/:id?", element: <Screen login={false} /> },
	{ path: "/pipelines/:id?", element: <Screen login={false} /> },
	{ path: "/pipeline-stages/:id?", element: <Screen login={false} /> },
	{ path: "/tags/:id?", element: <Screen login={false} /> },
	{ path: "/lead-sources/:id?", element: <Screen login={false} /> },
	{ path: "/tenant-settings/:id?", element: <Screen login={false} /> },
	{ path: "*", element: <Navigate to="/workspace" replace /> },
]);
