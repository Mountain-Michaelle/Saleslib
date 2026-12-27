import { createContext, type PropsWithChildren, useContext } from "react";

const defaults: Readonly<Record<string, boolean>> = Object.freeze({});
const Flags = createContext(defaults);
export function FeatureFlagsProvider({ children }: PropsWithChildren) {
	return <Flags.Provider value={defaults}>{children}</Flags.Provider>;
}
export const useFeatureFlags = () => useContext(Flags);
