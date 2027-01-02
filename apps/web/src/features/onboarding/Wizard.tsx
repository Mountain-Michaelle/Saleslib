import { goals, industries, sizes } from "@saleslib/contracts/v1/identity";
import { useRef, useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field, Select } from "../../shared/ui/index.tsx";
import type { GoogleInfo } from "./Google.tsx";
import styles from "./onboarding.module.css";

const titles = [
	"Tell us about yourself",
	"Set up your workspace",
	"What’s your main goal?",
];
const hints = [
	"Your email is verified. Add your name and job title.",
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
	verified,
	signIn,
}: {
	google?: GoogleInfo;
	verified?: { email: string; token: string };
	signIn?: () => Promise<void>;
}) {
	const [step, move] = useState(0),
		[busy, set] = useState(false),
		[problem, error] = useState("");
	const [draft, save] = useState<Record<string, FormDataEntryValue>>({});
	const heading = useRef<HTMLHeadingElement>(null);
	function go(n: number) {
		move(n);
		error("");
		requestAnimationFrame(() => heading.current?.focus());
	}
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
					const {
						email,
						name,
						fullName,
						size,
						role,
						goal,
						password,
						country,
						industry,
						website,
						timezone,
					} = data;
					const workspace = {
						email,
						name,
						profile: {
							fullName,
							size,
							role,
							goal,
							country,
							industry,
							website: website || undefined,
						},
					};
					set(true);
					error("");
					try {
						const settings = {
							timezone,
							locale: navigator.language,
							currency: "USD",
						};
						await request(google ? "google/signup" : "activate", {
							method: "POST",
							headers: { "Content-Type": "application/json", "X-CSRF": "1" },
							body: JSON.stringify(
								google
									? { workspace, activation: settings }
									: {
											workspace,
											token: verified?.token,
											password,
											...settings,
										},
							),
						});
						if (signIn) await signIn();
						else location.replace("/sign-in");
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
							readOnly
							defaultValue={google?.email ?? verified?.email}
						/>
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
						<Choice name="industry" label="Industry" values={industries} />
						<Field
							id="country"
							name="country"
							label="Country or region"
							autoComplete="country-name"
							maxLength={100}
							required
							pattern=".*\S.*"
						/>
						<Field
							id="website"
							name="website"
							label="Website (optional)"
							placeholder="https://example.com"
							type="url"
							pattern="https?://.+"
							maxLength={300}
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
						<label htmlFor="timezone" className="grid gap-2">
							Time zone
							<Select
								id="timezone"
								name="timezone"
								label="Time zone"
								defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone}
							>
								{Array.from(
									new Set([
										Intl.DateTimeFormat().resolvedOptions().timeZone,
										"UTC",
										...Intl.supportedValuesOf("timeZone"),
									]),
								).map((zone) => (
									<option key={zone}>{zone}</option>
								))}
							</Select>
						</label>
						{!google && (
							<>
								<Field
									id="password"
									name="password"
									type="password"
									label="Password (12 or more characters)"
									autoComplete="new-password"
									minLength={12}
									maxLength={128}
									required
								/>
								<p className="text-sm">
									Use this password to sign in with your work email.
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
									: "Activate workspace"}
					</Button>
				</div>
			</form>
		</>
	);
}
