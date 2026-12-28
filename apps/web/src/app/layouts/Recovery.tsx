import { type ReactNode, useEffect, useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field } from "../../shared/ui/index.tsx";
import styles from "./identity.module.css";
export default function Recovery({ bar }: { bar: ReactNode }) {
	const reset = location.pathname === "/reset-password";
	const [token] = useState(() => location.hash.slice(1));
	const [problem, error] = useState(""),
		[sent, done] = useState(false),
		[busy, setBusy] = useState(false);
	useEffect(() => {
		if (token) history.replaceState(history.state, "", location.pathname);
	}, [token]);
	return (
		<main className={styles.login}>
			<div className={styles.panel}>
				{bar}
				<section className={styles.form}>
					<h1>
						{sent
							? "Check your email"
							: reset
								? "Choose a new password"
								: "Reset password"}
					</h1>
					{sent ? (
						<p className={styles.sub}>
							If this email matches a verified account, a link will arrive
							shortly. It expires in 30 minutes.
						</p>
					) : (
						<form
							className="grid gap-5 mt-5"
							onSubmit={async (e) => {
								e.preventDefault();
								setBusy(true);
								error("");
								const input = Object.fromEntries(new FormData(e.currentTarget));
								try {
									await request(reset ? "reset" : "forgot", {
										method: "POST",
										headers: {
											"Content-Type": "application/json",
											"X-CSRF": "1",
										},
										body: JSON.stringify(reset ? { ...input, token } : input),
									});
									if (reset) location.replace("/sign-in");
									else done(true);
								} catch (e) {
									error(
										e instanceof ApiError && e.status === 429
											? "Please wait 15 minutes before trying again."
											: e instanceof ApiError && e.status === 422
												? "Choose a less predictable password."
												: reset
													? "This link may have expired. Request another link."
													: "Check your email address and try again.",
									);
								} finally {
									setBusy(false);
								}
							}}
						>
							{reset ? (
								<>
									<p>
										All devices will be signed out. Your authenticator stays
										enabled.
									</p>
									<Field
										label="New password (12 or more characters)"
										id="password"
										name="password"
										type="password"
										autoComplete="new-password"
										minLength={12}
										maxLength={128}
										required
									/>
								</>
							) : (
								<Field
									id="email"
									name="email"
									label="Work email"
									type="email"
									autoComplete="email"
									required
								/>
							)}
							{problem && <p role="alert">{problem}</p>}
							<Button disabled={busy} type="submit">
								{reset ? "Save new password" : "Send reset link"}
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
