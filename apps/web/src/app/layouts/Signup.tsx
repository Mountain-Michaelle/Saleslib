import { type ReactNode, useEffect, useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field } from "../../shared/ui/index.tsx";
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
		[problem, error] = useState(""),
		[sent, done] = useState(false);
	return (
		<main className={styles.login}>
			<div className={styles.panel}>
				{bar}
				<section className={styles.form}>
					<h1>
						{sent
							? "Check your inbox"
							: verify
								? first
									? "Claim administrator access"
									: member
										? "Join your workspace"
										: "Set your password"
								: "Create workspace"}
					</h1>
					{sent ? (
						<p className={styles.sub}>
							If your email has an active pilot invitation, you’ll receive a
							verification link valid for 30 minutes.
						</p>
					) : (
						<form
							className="grid gap-5 mt-5"
							onSubmit={async (e) => {
								e.preventDefault();
								setBusy(true);
								error("");
								const data = Object.fromEntries(new FormData(e.currentTarget));
								try {
									await request(verify ? "activate" : "signup", {
										method: "POST",
										headers: {
											"Content-Type": "application/json",
											"X-CSRF": "1",
										},
										body: JSON.stringify(
											verify
												? {
														...data,
														token,
														timezone:
															Intl.DateTimeFormat().resolvedOptions().timeZone,
														locale: navigator.language,
														currency: "USD",
													}
												: data,
										),
									});
									if (verify) location.replace("/sign-in");
									else done(true);
								} catch (e) {
									error(
										e instanceof ApiError && e.status === 503
											? "Workspace setup is unavailable. Contact your administrator."
											: e instanceof ApiError && e.status === 429
												? "Too many attempts. Try again later."
												: e instanceof ApiError && e.status === 422
													? "Choose a less predictable password."
													: verify
														? first
															? "Check the setup password. The claim link works once within 24 hours."
															: member
																? "This invitation is invalid or expired. Ask your administrator for a new invitation."
																: "This link may have expired. Request a new one."
														: "Could not create workspace. Check your details and retry.",
									);
								} finally {
									setBusy(false);
								}
							}}
						>
							{verify ? (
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
							) : (
								<>
									<Field
										id="name"
										name="name"
										label="Workspace name"
										required
										maxLength={100}
									/>
									<Field
										id="email"
										name="email"
										label="Work email"
										type="email"
										autoComplete="email"
										required
									/>
								</>
							)}
							{problem && <p role="alert">{problem}</p>}
							<Button type="submit" disabled={busy}>
								{verify
									? first
										? "Claim access"
										: member
											? "Accept invitation"
											: "Activate workspace"
									: "Send verification link"}
							</Button>
						</form>
					)}
					<a className="block mt-5 underline text-center" href="/sign-in">
						Back to sign in
					</a>
				</section>
			</div>
		</main>
	);
}
