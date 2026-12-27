import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate } from "react-router";
import { copy } from "../../shared/messages.ts";
import { Appearance, Brand, Button } from "../../shared/ui/index.tsx";
import { useApp } from "../contexts/app/index.tsx";
import { useAuth } from "../contexts/auth/index.tsx";
import { SignIn } from "../layouts/SignIn.tsx";

const Workspace = lazy(() => import("../layouts/Workspace.tsx"));
function Screen({ login }: { login: boolean }) {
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
	if (!session)
		return login ? <SignIn bar={bar} /> : <Navigate to="/sign-in" replace />;
	return login ? (
		<Navigate to="/" replace />
	) : (
		<Suspense fallback={<p role="status">{copy.loading}</p>}>
			<Workspace bar={bar} />
		</Suspense>
	);
}
export const router = createBrowserRouter([
	{ path: "/sign-in", element: <Screen login /> },
	{ path: "/", element: <Screen login={false} /> },
	{ path: "/contacts/:id?", element: <Screen login={false} /> },
	{ path: "*", element: <Navigate to="/" replace /> },
]);
