import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Input } from "../ui/index.tsx";
import css from "./records.module.css";
export function Search({ label }: { label: string }) {
	const [params, setParams] = useSearchParams();
	const current = params.get("q") ?? "";
	const [value, set] = useState(current);
	useEffect(() => set(current), [current]);
	useEffect(() => {
		if (value === current) return;
		const timer = setTimeout(() => {
			const next = new URLSearchParams(params);
			next.delete("cursor");
			if (value.trim()) next.set("q", value.trim());
			else next.delete("q");
			setParams(next, { replace: true });
		}, 300);
		return () => clearTimeout(timer);
	}, [value, current, params, setParams]);
	return (
		<Input
			type="search"
			maxLength={120}
			className={css.search}
			aria-label={label}
			placeholder={label}
			value={value}
			onChange={(e) => set(e.target.value)}
			onKeyDown={(e) => {
				if (e.key === "Escape") set("");
			}}
		/>
	);
}
