import { useQuery } from "@tanstack/react-query";
import {
	createContext,
	type PropsWithChildren,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	ApiError,
	currentSession,
	signIn,
	signOut,
} from "../../../shared/api-client/index.ts";
import { queries } from "../../../shared/query/query-client.ts";
import { sessionKey } from "../../../shared/query/query-keys.ts";
export type Session = Awaited<ReturnType<typeof currentSession>>;
async function load(signal: AbortSignal) {
	try {
		return await currentSession(signal);
	} catch (error) {
		if (error instanceof ApiError && error.status === 401) return null;
		throw error;
	}
}
function useSessionState() {
	const result = useQuery({
		queryKey: sessionKey,
		queryFn: ({ signal }) => load(signal),
		refetchOnWindowFocus: "always",
		retry: false,
	});
	const channel = useRef<BroadcastChannel | null>(null);
	const [expired, setExpired] = useState(false);
	const previous = useRef<Session | null>(null);
	const session = result.data ?? null;
	const refresh = useCallback(async () => {
		await queries.invalidateQueries({ queryKey: sessionKey });
	}, []);
	const notify = useCallback(() => {
		if (channel.current) channel.current.postMessage("refresh");
		else
			try {
				localStorage.setItem("saleslib:refresh", crypto.randomUUID());
			} catch {}
	}, []);
	useEffect(() => {
		function reset() {
			queries.removeQueries({ predicate: (q) => q.queryKey[0] !== "session" });
			void queries.resetQueries({ queryKey: sessionKey });
		}
		const storage = (e: StorageEvent) => {
			if (e.key === "saleslib:refresh") reset();
		};
		if (typeof BroadcastChannel === "function") {
			channel.current = new BroadcastChannel("saleslib-session");
			channel.current.onmessage = reset;
		} else window.addEventListener("storage", storage);
		const focus = () => void refresh();
		window.addEventListener("focus", focus);
		return () => {
			channel.current?.close();
			channel.current = null;
			window.removeEventListener("storage", storage);
			window.removeEventListener("focus", focus);
		};
	}, [refresh]);
	useEffect(() => {
		if (result.isPending || result.isError) return;
		const old = previous.current;
		if (
			old &&
			(old.user_id !== session?.user_id ||
				old.tenant_id !== session?.tenant_id ||
				old.tenant_status !== session?.tenant_status ||
				old.role !== session?.role ||
				old.operator !== session?.operator)
		) {
			queries.removeQueries({ predicate: (q) => q.queryKey[0] !== "session" });
			if (!session) setExpired(true);
		}
		previous.current = session;
	}, [session, result.isPending, result.isError]);
	const login = useCallback(
		async (input: Parameters<typeof signIn>[0]) => {
			const next = await signIn(input);
			await queries.cancelQueries();
			queries.removeQueries({ predicate: (q) => q.queryKey[0] !== "session" });
			setExpired(false);
			queries.setQueryData(sessionKey, next);
			notify();
		},
		[notify],
	);
	const logout = useCallback(async () => {
		if (!session) return;
		try {
			await signOut(session.tenant_id);
		} catch (error) {
			if (!(error instanceof ApiError && error.status === 401)) throw error;
		}
		await queries.cancelQueries();
		previous.current = null;
		queries.removeQueries({ predicate: (q) => q.queryKey[0] !== "session" });
		queries.getMutationCache().clear();
		queries.setQueryData(sessionKey, null);
		setExpired(false);
		notify();
	}, [notify, session]);
	const status = result.isError
		? "error"
		: result.isPending
			? "loading"
			: session
				? "authenticated"
				: expired
					? "expired"
					: "unauthenticated";
	return useMemo(
		() => ({ session, status, login, logout, refresh }),
		[session, status, login, logout, refresh],
	);
}
const AuthContext = createContext<ReturnType<typeof useSessionState> | null>(
	null,
);
export function AuthProvider({ children }: PropsWithChildren) {
	return (
		<AuthContext.Provider value={useSessionState()}>
			{children}
		</AuthContext.Provider>
	);
}
export function useAuth() {
	const value = useContext(AuthContext);
	if (!value) throw Error("AuthProvider required");
	return value;
}
