import { useEffect, useState } from "react";
import { request } from "../../shared/api-client/index.ts";
import styles from "./onboarding.module.css";
export type GoogleInfo = {
	enabled: boolean;
	email?: string;
	name?: string;
	mode?: "new" | "login" | "link" | "invited" | "conflict";
};
export function useGoogle() {
	const [info, set] = useState<GoogleInfo>();
	useEffect(() => {
		let active = true;
		void request("google", {})
			.then(({ data }) => {
				if (active) set(data);
			})
			.catch(() => {
				if (active) set({ enabled: false });
			});
		return () => {
			active = false;
		};
	}, []);
	return info;
}
export function GoogleButton() {
	const info = useGoogle();
	return info?.enabled ? (
		<>
			<a className={styles.google} href="/api/v1/google/start">
				<GoogleLabel />
			</a>
			<div className={styles.or}>or use email</div>
		</>
	) : null;
}
export function GoogleLabel() {
	return (
		<>
			<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
				<path
					fill="#4285F4"
					d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.62Z"
				/>
				<path
					fill="#34A853"
					d="M9 18c2.43 0 4.47-.81 5.95-2.18l-2.91-2.26c-.81.54-1.84.86-3.04.86a5.4 5.4 0 0 1-5.07-3.73H.92v2.33A9 9 0 0 0 9 18Z"
				/>
				<path
					fill="#FBBC05"
					d="M3.93 10.69a5.4 5.4 0 0 1 0-3.38V4.98H.92a9 9 0 0 0 0 8.04Z"
				/>
				<path
					fill="#EA4335"
					d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58A8.65 8.65 0 0 0 9 0 9 9 0 0 0 .92 4.98l3 2.33A5.4 5.4 0 0 1 9 3.58Z"
				/>
			</svg>
			Continue with Google
		</>
	);
}
