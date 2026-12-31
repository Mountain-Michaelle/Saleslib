import { goals, sizes } from "@saleslib/contracts/v1/identity";
import { useRef, useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field, Select } from "../../shared/ui/index.tsx";
import { GoogleButton, type GoogleInfo } from "./Google.tsx";
import styles from "./onboarding.module.css";

const titles = [
	"Tell us about yourself",
	"Set up your workspace",
	"What’s your main goal?",
];
const hints = [
	"Use the email you’ll sign in with.",
	"Your team will see this name in Saleslib.",
	"Choose what you want to do first in Saleslib.",
];
function Choice({
	label,
	name,
	values,
}: {
	label: string;
	name: string;
	values: readonly string[];
}) {
	return (
		<label htmlFor={name} className="grid gap-2">
			{label}
			<Select id={name} label={label} name={name} defaultValue="" required>
				<option disabled value="">
					Select an option
				</option>
				{values.map((v) => (
					<option key={v}>{v}</option>
				))}
			</Select>
		</label>
	);
}
export default function Wizard({
	google,
	signIn,
}: {
	google?: GoogleInfo;
	signIn?: () => Promise<void>;
}) {
	const [step, move] = useState(0),
		[busy, set] = useState(false),
		[problem, error] = useState(""),
		[sent, done] = useState("");
	const [draft, save] = useState<Record<string, FormDataEntryValue>>({});
	const heading = useRef<HTMLHeadingElement>(null);
	function go(n: number) {
		move(n);
		error("");
		requestAnimationFrame(() => heading.current?.focus());
	}
	if (sent)
		return (
			<div className="grid gap-5">
				<h1>Check your inbox</h1>
				<p>
					For a new account, open the link sent to{" "}
					<strong className="break-all">{sent}</strong> within 30 minutes to set
					your password.
				</p>
				<p>Already registered? Sign in with your existing account.</p>
				<Button
					onClick={() => {
						done("");
						go(0);
					}}
				>
					Try another email
				</Button>
			</div>
		);
	return (
		<>
			<ol className={styles.progress} aria-label={`Step ${step + 1} of 3`}>
				{["You", "Company", "Goals"].map((label, i) => (
					<li
						key={label}
						data-active={i <= step}
						aria-current={i === step ? "step" : undefined}
					>
						{i + 1} · {label}
					</li>
				))}
			</ol>
			<h1 ref={heading} tabIndex={-1}>
				{titles[step]}
			</h1>
			<p className={styles.hint}>{hints[step]}</p>
			{step === 0 && !google && <GoogleButton />}
			<form
				className="grid gap-5"
				onSubmit={async (e) => {
					e.preventDefault();
					if (busy) return;
					const data = {
						...draft,
						...Object.fromEntries(new FormData(e.currentTarget)),
					};
					if (step < 2) {
						save(data);
						go(step + 1);
						return;
					}
					const { email, name, fullName, size, role, goal, password } = data;
					const workspace = {
						email,
						name,
						profile: { fullName, size, role, goal },
					};
					set(true);
					error("");
					try {
						await request(google ? "google/signup" : "signup", {
							method: "POST",
							headers: { "Content-Type": "application/json", "X-CSRF": "1" },
							body: JSON.stringify(
								google
									? {
											workspace,
											activation: {
												password,
												timezone:
													Intl.DateTimeFormat().resolvedOptions().timeZone,
												locale: navigator.language,
												currency: "USD",
											},
										}
									: workspace,
							),
						});
						if (signIn) await signIn();
						else done(String(email));
					} catch (e) {
						const code = e instanceof ApiError ? e.status : 0;
						error(
							code === 422
								? "Choose a less predictable password."
								: code === 429
									? "Too many attempts. Please try again later."
									: code === 401
										? "Google verification expired. Sign in again."
										: "Could not create your workspace. Check your details and try again.",
						);
					} finally {
						set(false);
					}
				}}
			>
				<fieldset disabled={step !== 0} hidden={step !== 0}>
					<div className="grid gap-4">
						<Field
							id="fullName"
							name="fullName"
							label="Full name"
							autoComplete="name"
							required
							maxLength={100}
							pattern=".*\S.*"
							defaultValue={google?.name}
						/>
						<Field
							id="email"
							name="email"
							label="Work email"
							autoComplete="email"
							type="email"
							required
							maxLength={254}
							readOnly={!!google}
							defaultValue={google?.email}
						/>
					</div>
				</fieldset>
				<fieldset disabled={step !== 1} hidden={step !== 1}>
					<div className="grid gap-4">
						<Field
							id="name"
							name="name"
							label="Workspace name"
							placeholder="Company or team name"
							autoComplete="organization"
							maxLength={100}
							required
							pattern=".*\S.*"
						/>
						<Choice name="size" label="Company size" values={sizes} />
						<Field
							id="role"
							name="role"
							label="Job title"
							placeholder="Sales manager"
							autoComplete="organization-title"
							maxLength={100}
							required
							pattern=".*\S.*"
						/>
					</div>
				</fieldset>
				<fieldset disabled={step !== 2} hidden={step !== 2}>
					<div className="grid gap-4">
						<div className={styles.summary}>
							<strong>{String(draft.name ?? "")}</strong>
							<p>{String(draft.email ?? "")}</p>
						</div>
						<Choice name="goal" label="Primary CRM goal" values={goals} />
						{google && (
							<>
								<Field
									id="password"
									name="password"
									type="password"
									label="Saleslib password"
									autoComplete="new-password"
									minLength={12}
									maxLength={128}
									required
								/>
								<p className="text-sm">
									Use at least 12 characters. You’ll need this password to
									confirm sensitive actions.
								</p>
							</>
						)}
					</div>
				</fieldset>
				{problem && <p role="alert">{problem}</p>}
				<div className={styles.actions}>
					{step > 0 && (
						<Button
							className={styles.back}
							disabled={busy}
							onClick={() => go(step - 1)}
						>
							Back
						</Button>
					)}
					<Button type="submit" disabled={busy}>
						{busy
							? "Setting up…"
							: step < 2
								? "Continue"
								: google
									? "Create workspace"
									: "Send verification link"}
					</Button>
				</div>
			</form>
		</>
	);
}
