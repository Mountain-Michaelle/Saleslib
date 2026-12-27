import {
	createContext,
	type PropsWithChildren,
	useContext,
	useLayoutEffect,
	useMemo,
	useReducer,
} from "react";
import type { Theme } from "../../../shared/ui/index.tsx";

const AppContext = createContext<{
	theme: Theme;
	change: (mode: Theme) => void;
} | null>(null);
function read(key: string) {
	try {
		const value =
			localStorage.getItem(key) ?? localStorage.getItem("saleslib:theme:guest");
		if (value === "light" || value === "dark") return value;
	} catch {}
	return "system";
}
export function AppProvider({
	children,
	user,
}: { user?: string } & PropsWithChildren) {
	const key = `saleslib:theme:${user ?? "guest"}`;
	const [theme, change] = useReducer((_: Theme, v: Theme) => v, key, read);
	useLayoutEffect(() => {
		document.documentElement.dataset.theme = theme;
		try {
			localStorage.setItem(key, theme);
		} catch {}
	}, [theme, key]);
	const state = useMemo(() => ({ theme, change }), [theme]);
	return <AppContext.Provider value={state}>{children}</AppContext.Provider>;
}
export function useApp() {
	const state = useContext(AppContext);
	if (!state) throw Error("AppProvider required");
	return state;
}
