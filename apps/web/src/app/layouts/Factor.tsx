import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { FactorStep } from "../../shared/api-client/index.ts";
import { Button, Field } from "../../shared/ui/index.tsx";
import { useAuth } from "../contexts/auth/index.tsx";
import type { useLoginCooldown } from "./useLoginCooldown.tsx";

type Step = FactorStep["step"];
export default function Factor({
	account,
	cooldown,
	step,
	next,
}: {
	cooldown: ReturnType<typeof useLoginCooldown>;
	account: { email: string; password?: string; google?: "login" | "link" };
	step: Step;
	next: (step?: Step) => void;
}) {
	const { login } = useAuth();

	const [qr, show] = useState(""),
		[problem, error] = useState(""),
		[busy, set] = useState(false);
	useEffect(() => {
		if (step.challenge === "enroll")
			void QRCode.toDataURL(step.uri, { width: 210, margin: 3 })
				.then(show)
				.catch(() => show(""));
	}, [step]);
	if (step.challenge === "backup")
		return (
			<section className="grid gap-4">
				<h1>Save your recovery codes</h1>
				<p>
					Store these in a password manager. Each works once and won’t be shown
					again.
				</p>
				<ul className="font-mono text-sm">
					{step.codes.map((code) => (
						<li key={code}>{code}</li>
					))}
				</ul>
				<Button
					onClick={() => {
						error("");
						next({ challenge: "verify" });
					}}
				>
					I’ve saved my codes
				</Button>
			</section>
		);
	const setup = step.challenge === "enroll";
	return (
		<form
			key={step.challenge}
			className="grid gap-4"
			onSubmit={async (e) => {
				e.preventDefault();
				if (busy || cooldown.notice) return;
				const fields = new FormData(e.currentTarget);
				set(true);
				error("");
				try {
					await login({
						...account,
						code: String(fields.get("code")),
						regenerate: fields.has("replace"),
					});
				} catch (e) {
					if (e instanceof FactorStep) next(e.step);
					else if (!cooldown.handle(e))
						error("Use a fresh code or start again.");
				} finally {
					set(false);
				}
			}}
		>
			<h1>{setup ? "Set up your authenticator" : "Two-step verification"}</h1>
			{setup ? (
				<>
					<p>
						Scan this code with your authenticator, then enter its six-digit
						code.
					</p>
					{qr && (
						<img
							src={qr}
							alt="Authenticator setup QR code"
							className="mx-auto"
						/>
					)}
					<details>
						<summary>Enter a setup key instead</summary>
						<code className="break-all">
							{new URL(step.uri).searchParams.get("secret")}
						</code>
					</details>
				</>
			) : (
				<p>
					Enter a fresh code from your authenticator or one unused recovery
					code.
				</p>
			)}
			<Field
				label="Verification code"
				id="code"
				name="code"
				autoComplete="one-time-code"
				required
				maxLength={20}
			/>
			{!setup && (
				<Field
					label="Replace recovery codes using my authenticator"
					name="replace"
					id="replace"
					type="checkbox"
				/>
			)}
			{problem && <p role="alert">{problem}</p>}
			{cooldown.notice}
			<Button disabled={busy || !!cooldown.notice} type="submit">
				Verify code
			</Button>
			<a href={location.pathname} className="underline text-center">
				Start again
			</a>
		</form>
	);
}
