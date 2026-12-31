import { type ReactNode, useState } from "react";
import { useAuth } from "../../app/contexts/auth/index.tsx";
import Factor from "../../app/layouts/Factor.tsx";
import styles from "../../app/layouts/identity.module.css";
import { useLoginCooldown } from "../../app/layouts/useLoginCooldown.tsx";
import { FactorStep } from "../../shared/api-client/index.ts";
import { Button, Field } from "../../shared/ui/index.tsx";
import { useGoogle } from "./Google.tsx";
import Wizard from "./Wizard.tsx";
export default function GoogleReturn({ bar }: { bar: ReactNode }) {
	const info = useGoogle(),
		{ login } = useAuth(),
		cooldown = useLoginCooldown();
	const [step, next] = useState<FactorStep["step"]>(),
		[password, setPassword] = useState(""),
		[problem, error] = useState(""),
		[busy, set] = useState(false);
	const link = info?.mode === "link";
	const account = {
		email: info?.email ?? "",
		google: link ? ("link" as const) : ("login" as const),
		password: link ? password : undefined,
	};
	async function submit() {
		if (busy || cooldown.notice) return;
		set(true);
		error("");
		try {
			await login(account);
		} catch (e) {
			if (e instanceof FactorStep) next(e.step);
			else if (!cooldown.handle(e))
				error("Sign-in failed. Check your details or restart Google sign-in.");
		} finally {
			set(false);
		}
	}
	return (
		<main className={styles.center}>
			<div className={styles.panel}>
				{bar}
				<section className={styles.form}>
					{!info ? (
						<p role="status">Checking your account…</p>
					) : !info.email ||
						info.mode === "conflict" ||
						info.mode === "invited" ? (
						<p role="alert">
							Use your invitation or sign in with email to continue.
						</p>
					) : step ? (
						<Factor
							account={account}
							next={next}
							step={step}
							cooldown={cooldown}
						/>
					) : info.mode === "new" && !problem && !cooldown.notice ? (
						<Wizard google={info} signIn={submit} />
					) : (
						<form
							className="grid gap-5"
							onSubmit={(e) => {
								e.preventDefault();
								void submit();
							}}
						>
							<h1>{link ? "Connect Google" : "Welcome back"}</h1>
							<p className="break-all">{info.email}</p>
							{link && (
								<>
									<p>
										Confirm your existing Saleslib password to use this Google
										account for future sign-ins.
									</p>
									<Field
										id="password"
										type="password"
										label="Saleslib password"
										required
										autoComplete="current-password"
										value={password}
										onChange={(e) => setPassword(e.target.value)}
									/>
								</>
							)}
							{problem && <p role="alert">{problem}</p>}
							{cooldown.notice}
							<Button type="submit" disabled={busy || !!cooldown.notice}>
								{link ? "Connect and sign in" : "Sign in"}
							</Button>
						</form>
					)}
					{!step && (
						<a className="block mt-6 text-center underline" href="/sign-in">
							Back to sign in
						</a>
					)}
				</section>
			</div>
		</main>
	);
}
