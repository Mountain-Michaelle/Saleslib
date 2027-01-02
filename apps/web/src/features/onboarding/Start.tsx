import { credentials } from "@saleslib/contracts/v1/identity";
import { useEffect, useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field } from "../../shared/ui/index.tsx";
import { GoogleLabel, useGoogle } from "./Google.tsx";
import styles from "./onboarding.module.css";
import Wizard from "./Wizard.tsx";

async function post(path: string, body: object) {
	return (
		await request(path, {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-CSRF": "1" },
			body: JSON.stringify(body),
		})
	).data;
}

export function Start() {
	const google = useGoogle();
	const [email, change] = useState(""),
		[sent, setSent] = useState(false),
		[busy, setBusy] = useState<"email" | "google" | null>(null),
		[problem, error] = useState("");
	async function start(method: "google" | "email") {
		if (busy) return;
		const parsed = credentials.shape.email.safeParse(email);
		if (!parsed.success) {
			error("Enter a valid email address.");
			return;
		}
		change(parsed.data);
		setBusy(method);
		error("");
		try {
			if (method === "google") {
				const { url } = await post("google/start", { email: parsed.data });
				location.assign(url);
			} else {
				await post("signup", { email: parsed.data });
				setSent(true);
			}
		} catch (e) {
			error(
				e instanceof ApiError && e.status === 429
					? "Too many requests. Try again later."
					: "Couldn’t start signup. Please try again.",
			);
		} finally {
			setBusy(null);
		}
	}
	return (
		<div className="grid gap-5">
			<h1 aria-live="polite">
				{sent ? "Check your inbox" : "Create your workspace"}
			</h1>
			{sent ? (
				<>
					<div className={styles.summary}>
						<strong className="break-all">{email}</strong>
						<Button
							className="block text-sm underline mt-1"
							onClick={() => setSent(false)}
						>
							Change email
						</Button>
					</div>
					<p>
						For a new account, use the link within 30 minutes to set up your
						workspace and password. Already registered? Sign in with your
						existing account.
					</p>
				</>
			) : (
				<form
					className="grid gap-5"
					onSubmit={(e) => {
						e.preventDefault();
						const { submitter } = e.nativeEvent as SubmitEvent;
						void start(
							submitter?.getAttribute("value") === "google"
								? "google"
								: "email",
						);
					}}
				>
					<Field
						label="Work email"
						type="email"
						id="email"
						name="email"
						autoComplete="email"
						placeholder="you@company.com"
						value={email}
						required
						readOnly={!!busy}
						maxLength={254}
						onChange={(e) => {
							change(e.target.value);
							error("");
						}}
						error={problem}
					/>
					<div className="grid gap-2">
						<Button type="submit" value="email" disabled={!!busy}>
							{busy === "email" ? "Sending link…" : "Continue with email"}
						</Button>
						<p className="text-sm text-[var(--muted)]">
							We’ll email you a link to verify your address and set a password.
						</p>
					</div>
					{google?.enabled && (
						<div>
							<div className={styles.or}>or</div>
							<div className="grid gap-2">
								<Button
									type="submit"
									value="google"
									className={styles.google}
									disabled={!!busy}
								>
									<GoogleLabel />
								</Button>
								<p className="text-sm text-[var(--muted)]">
									Use the Google account for this email. No Saleslib password
									needed.
								</p>
							</div>
						</div>
					)}
				</form>
			)}
		</div>
	);
}

// Reading a link never consumes it. Only the final password submission activates it.
export function VerifiedWorkspace({ token }: { token: string }) {
	const [email, set] = useState<string>();
	useEffect(() => {
		let active = true;
		void post("signup/verify", { token })
			.then((data) => {
				if (active) set(data.email);
			})
			.catch(() => {
				if (active) set("");
			});
		return () => {
			active = false;
		};
	}, [token]);
	if (email === undefined)
		return <p role="status">Checking your verification link…</p>;
	if (!email)
		return (
			<p role="alert">
				We couldn’t verify this link.{" "}
				<a className="underline" href="/signup">
					Request another link
				</a>
			</p>
		);
	return <Wizard verified={{ email, token }} />;
}
