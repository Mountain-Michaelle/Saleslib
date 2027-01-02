import { credentials } from "@saleslib/contracts/v1/identity";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { useForm } from "react-hook-form";
import { GoogleButton } from "../../features/onboarding/Google.tsx";
import { ApiError, FactorStep } from "../../shared/api-client/index.ts";
import { copy } from "../../shared/messages.ts";
import { Button, Field, Icon } from "../../shared/ui/index.tsx";
import { LegalLinks } from "../../shared/ui/LegalLinks.tsx";
import { useAuth } from "../contexts/auth/index.tsx";
import styles from "./identity.module.css";
import { useLoginCooldown } from "./useLoginCooldown.tsx";

const Factor = lazy(() => import("./Factor.tsx"));
export function SignIn({
	bar,
	admin = false,
}: {
	bar: ReactNode;
	admin?: boolean;
}) {
	const { login, status } = useAuth();
	const cooldown = useLoginCooldown();
	const [step, next] = useState<FactorStep["step"]>();
	const [problem, setProblem] = useState("");
	const {
		register,
		reset,
		getValues,
		handleSubmit,
		formState: { errors, isSubmitting },
	} = useForm<{ email: string; password: string }>();
	const submit = handleSubmit(async (data) => {
		if (cooldown.notice || isSubmitting) return;
		setProblem("");
		try {
			await login(data);
		} catch (error) {
			if (error instanceof FactorStep) {
				next(error.step);
				return;
			}
			if (cooldown.handle(error)) return;
			setProblem(
				error instanceof ApiError
					? error.status === 401
						? copy.invalid
						: copy.network
					: copy.network,
			);
		}
	});
	return (
		<main className={admin ? styles.center : styles.login}>
			<div className={styles.panel}>
				{bar}
				<section className={styles.form}>
					{step ? (
						<Suspense fallback={<p role="status">Loading…</p>}>
							<Factor
								cooldown={cooldown}
								step={step}
								next={next}
								account={getValues()}
							/>
						</Suspense>
					) : (
						<>
							<h1>{admin ? "Administrator sign in" : copy.title}</h1>
							<p className={styles.sub}>
								{status === "expired" ? copy.expired : copy.subtitle}
							</p>
							{!admin && (
								<>
									{location.search === "?google=error" && (
										<p role="alert">
											Google sign-in was cancelled or unavailable. Choose the
											Google account matching your work email or use email.
										</p>
									)}
									<GoogleButton />
								</>
							)}
							<form onSubmit={submit} noValidate className="grid gap-5">
								<Field
									id="email"
									label={copy.email}
									type="email"
									autoComplete="username"
									placeholder={copy.example}
									error={errors.email?.message}
									{...register("email", {
										validate: (value) =>
											credentials.shape.email.safeParse(value).success ||
											copy.badEmail,
									})}
								/>
								<Field
									id="password"
									label={copy.password}
									type="password"
									autoComplete="current-password"
									placeholder={copy.placeholder}
									error={errors.password?.message}
									{...register("password", {
										validate: (value) =>
											(!!value &&
												credentials.shape.password.safeParse(value).success) ||
											copy.missing,
									})}
								/>
								{problem && <p role="alert">{problem}</p>}
								{cooldown.notice}
								{cooldown.notice && (
									<Button
										type="button"
										className="underline"
										onClick={() => {
											reset({ email: "", password: "" });
											cooldown.clear();
										}}
									>
										Use another account
									</Button>
								)}
								<div className="mt-1">
									<Button
										type="submit"
										disabled={isSubmitting || !!cooldown.notice}
									>
										{isSubmitting ? copy.pending : copy.signin}
										<Icon name="arrow" />
									</Button>
								</div>
							</form>
							{!admin && (
								<>
									<a
										className="block text-center mt-5 underline"
										href="/forgot-password"
									>
										Forgot password?
									</a>
									<a className={styles.create} href="/signup">
										Create workspace
									</a>
								</>
							)}
							<p className={styles.hint}>
								<Icon name="lock" />
								{copy.note}
							</p>
							{!admin && <LegalLinks />}
						</>
					)}
				</section>
			</div>
			{!admin && (
				<div className={styles.poster} aria-hidden="true">
					<svg
						aria-hidden="true"
						viewBox="0 0 680 880"
						preserveAspectRatio="xMidYMid slice"
					>
						<defs>
							<pattern
								id="grid"
								width="52"
								height="52"
								patternUnits="userSpaceOnUse"
							>
								<path d="M52 0H0V52" fill="none" stroke="#ffffff15" />
								<path d="M0 4V0H4" stroke="#fff5" fill="none" />
							</pattern>
							<linearGradient id="wave" x1="0" y1=".5" x2="1" y2=".3">
								<stop stopColor="#67072e" />
								<stop offset=".28" stopColor="#ff1480" />
								<stop offset=".48" stopColor="#ff9bcf" />
								<stop offset=".6" stopColor="#fff3fc" />
								<stop offset=".73" stopColor="#ff3892" />
								<stop offset="1" stopColor="#ff0066" />
							</linearGradient>
							<radialGradient id="glow">
								<stop stopColor="#d4005c" stopOpacity=".42" />
								<stop offset="1" stopColor="#ca005e" stopOpacity="0" />
							</radialGradient>
						</defs>
						<rect width="680" height="880" fill="url(#grid)" />
						<ellipse cx="370" cy="456" rx="400" ry="340" fill="url(#glow)" />
						<g fill="none" stroke="url(#wave)" strokeWidth="1.45">
							{Array.from({ length: 108 }, (_, i) => {
								const t = i / 107;
								return (
									<path
										key={t}
										d={`M-100 ${610 - 295 * t} C${120 + 50 * t} ${820 - 620 * t} ${310 - 210 * t} ${425 + 470 * t} ${366 - 75 * t} ${336 + 198 * t} S${501 + 210 * t} ${-22 + 810 * t} 810 ${310 - 202 * t}`}
										opacity={0.45 + 0.55 * Math.sin(Math.PI * t)}
									/>
								);
							})}
						</g>
					</svg>
				</div>
			)}
		</main>
	);
}
