import { type ComponentProps, useState } from "react";
import { copy } from "../messages.ts";
import css from "./controls.module.css";

const paths = {
	sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0",
	moon: "M21 14A9 9 0 0 1 10 3a9.1 9.1 0 1 0 11 11Z",
	system: "M4 4h16a1 1 0 0 1 1 1v11H3V5a1 1 0 0 1 1-1M12 16v4m-4 0h8",
	eye: "M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
	hidden: "M3 3l18 18M9 5q8-2 13 7l-3 4M5 8l-3 4q6 10 14 6",
	arrow: "M4 12h16m-6-6 6 6-6 6",
	lock: "M5 10h14v11H5zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3",
};
export function Icon({ name }: { name: keyof typeof paths }) {
	return (
		<svg
			aria-hidden="true"
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.75"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={paths[name]} />
		</svg>
	);
}
export function Brand() {
	return (
		<div className="flex items-center gap-2 text-2xl font-semibold tracking-tighter">
			<img src="/mark.svg" width="26" height="26" alt="" />
			{copy.brand}
		</div>
	);
}
export function Button(props: ComponentProps<"button">) {
	return <button type="button" className={css.button} {...props} />;
}
export function Field({
	label,
	error,
	id,
	type,
	...rest
}: ComponentProps<"input"> & { label: string; id: string; error?: string }) {
	const [visible, toggle] = useState(false);
	const title = visible ? copy.hide : copy.show;
	return (
		<div>
			<label className="block mb-2 text-sm font-medium" htmlFor={id}>
				{label}
			</label>
			<div className="relative">
				<input
					className={css.input}
					id={id}
					aria-invalid={!!error}
					aria-describedby={error ? `${id}-error` : undefined}
					type={visible ? "text" : type}
					{...rest}
				/>
				{type === "password" && (
					<button
						className={css.eye}
						type="button"
						aria-label={title}
						onClick={() => toggle((v) => !v)}
					>
						<Icon name={visible ? "hidden" : "eye"} />
					</button>
				)}
			</div>
			{error && (
				<p id={`${id}-error`} role="alert" className="mt-2">
					{error}
				</p>
			)}
		</div>
	);
}
export type Theme = "light" | "dark" | "system";
export function Appearance({
	value,
	change,
}: {
	value: Theme;
	change: (v: Theme) => void;
}) {
	return (
		<fieldset aria-label={copy.theme} className={css.theme}>
			{(["system", "light", "dark"] as const).map((mode) => (
				<button
					type="button"
					key={mode}
					aria-label={copy[mode]}
					title={copy[mode]}
					aria-pressed={value === mode}
					onClick={() => change(mode)}
				>
					<Icon
						name={
							mode === "light" ? "sun" : mode === "dark" ? "moon" : "system"
						}
					/>
				</button>
			))}
		</fieldset>
	);
}
export function Select({
	label,
	children,
	...props
}: ComponentProps<"select"> & { label: string }) {
	return (
		<select aria-label={label} {...props}>
			{children}
		</select>
	);
}
export function Input(props: ComponentProps<"input">) {
	return <input {...props} />;
}
export function TextArea(props: ComponentProps<"textarea">) {
	return <textarea {...props} />;
}
