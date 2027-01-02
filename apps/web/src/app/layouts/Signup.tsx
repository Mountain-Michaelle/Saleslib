import { type ReactNode, useEffect, useState } from "react";
import { Start, VerifiedWorkspace } from "../../features/onboarding/Start.tsx";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field } from "../../shared/ui/index.tsx";
import { LegalLinks } from "../../shared/ui/LegalLinks.tsx";
import styles from "./identity.module.css";
export default function Signup({ bar }: { bar: ReactNode }) {
	const verify = location.pathname === "/verify-email";
	const [claim] = useState(() =>
		verify ? new URLSearchParams(location.search).get("claim") : null,
	);
	const first = claim === "first";
	const member = claim === "member";
	const [token] = useState(() => location.hash.slice(1));
	useEffect(() => {
		if (token) history.replaceState(history.state, "", location.pathname);
	}, [token]);
	const [busy, setBusy] = useState(false),
		[problem, error] = useState("");
	return (
		<main className={styles.center}>
			<div className={styles.panel}>
				{bar}
				<section className={styles.form}>
					{!verify ? (
						<Start />
					) : claim === "workspace" ? (
						<VerifiedWorkspace token={token} />
					) : (
						<>
							<h1 className="mb-7">
								{first
									? "Claim administrator access"
									: member
										? "Join your workspace"
										: "Set your password"}
							</h1>
							<form
								className="grid gap-5 mt-5"
								onSubmit={async (e) => {
									e.preventDefault();
									setBusy(true);
									error("");
									const data = Object.fromEntries(
										new FormData(e.currentTarget),
									);
									try {
										await request("activate", {
											method: "POST",
											headers: {
												"Content-Type": "application/json",
												"X-CSRF": "1",
											},
											body: JSON.stringify({
												...data,
												token,
												timezone:
													Intl.DateTimeFormat().resolvedOptions().timeZone,
												locale: navigator.language,
												currency: "USD",
											}),
										});
										location.replace("/sign-in");
									} catch (e) {
										error(
											e instanceof ApiError && e.status === 503
												? "Workspace setup is unavailable. Contact your administrator."
												: e instanceof ApiError && e.status === 429
													? "Too many attempts. Try again later."
													: e instanceof ApiError && e.status === 422
														? "Choose a less predictable password."
														: first
															? "Check the setup password. The claim link works once within 24 hours."
															: member
																? "This invitation is invalid or expired. Ask your administrator for a new invitation."
																: "This link may have expired. Request a new one.",
										);
									} finally {
										setBusy(false);
									}
								}}
							>
								<Field
									id="password"
									name="password"
									label={
										first
											? "Password set during administrator setup"
											: "Password (12 or more characters)"
									}
									type="password"
									autoComplete={first ? "current-password" : "new-password"}
									required
									minLength={12}
									maxLength={128}
								/>
								{problem && <p role="alert">{problem}</p>}
								<Button type="submit" disabled={busy}>
									{first
										? "Claim access"
										: member
											? "Accept invitation"
											: "Activate workspace"}
								</Button>
							</form>
						</>
					)}
					<a className="block mt-5 underline text-center" href="/sign-in">
						Back to sign in
					</a>
					<LegalLinks />
				</section>
			</div>
		</main>
	);
}
