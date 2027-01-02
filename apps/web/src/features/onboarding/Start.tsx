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
		[step, move] = useState<"email" | "choose" | "sent">("email"),
		[busy, set] = useState(false),
		[problem, error] = useState("");
	function edit() {
		error("");
		move("email");
	}
	async function start(method: "google" | "email") {
		if (busy) return;
		set(true);
		error("");
		try {
			if (method === "google") {
				const { url } = await post("google/start", { email });
				location.assign(url);
			} else {
				await post("signup", { email });
				move("sent");
			}
		} catch (e) {
			error(
				e instanceof ApiError && e.status === 429
					? "Too many requests. Try again later."
					: "Couldn’t start signup. Please try again.",
			);
		} finally {
			set(false);
		}
	}
	return (
		<div className="grid gap-5">
			<h1 aria-live="polite">
				{step === "email"
					? "Create your workspace"
					: step === "choose"
						? "Verify your email"
						: "Check your inbox"}
			</h1>
			{step === "email" ? (
				<form
					className="grid gap-5"
					onSubmit={(e) => {
						e.preventDefault();
						const parsed = credentials.shape.email.safeParse(email);
						if (!parsed.success) {
							error("Enter a valid email address.");
							return;
						}
						error("");
						change(parsed.data);
						move("choose");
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
						maxLength={254}
						onChange={(e) => change(e.target.value)}
						error={problem}
					/>
					<Button type="submit">Continue</Button>
				</form>
			) : (
				<>
					<div className={styles.summary}>
						<strong className="break-all">{email}</strong>
						<Button
							className="block text-sm underline mt-1"
							disabled={busy}
							onClick={edit}
						>
							Change email
						</Button>
					</div>
					{step === "choose" ? (
						<>
							{google?.enabled && (
								<>
									<Button
										className={styles.google}
										disabled={busy}
										onClick={() => start("google")}
									>
										<GoogleLabel />
									</Button>
									<p className="text-sm text-[var(--muted)]">
										Choose the Google account that matches this email. No
										Saleslib password needed.
									</p>
								</>
							)}
							<Button disabled={busy} onClick={() => start("email")}>
								Send verification link
							</Button>
							<p className="text-sm text-[var(--muted)]">
								Prefer email? Open the link and set a Saleslib password to
								finish signup.
							</p>
							{problem && <p role="alert">{problem}</p>}
						</>
					) : (
						<p>
							For a new account, use the link within 30 minutes to set up your
							workspace and password. Already registered? Sign in with your
							existing account.
						</p>
					)}
				</>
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
