import { z } from "zod";

type Service = "api" | "worker" | "email";
type Environment = NodeJS.ProcessEnv;
const nonempty = z.string().trim().min(1);
const hexKey = z.hex().length(64);
const rules = {
	APP_ENV: [
		z.enum(["local", "test", "staging"]),
		"Use staging on Render, or local or test for development.",
	],
	PORT: [
		z
			.string()
			.regex(/^\d+$/)
			.pipe(z.coerce.number<string>().int().min(0).max(65535)),
		"Use the port assigned by Render (1–65535).",
	],
	SESSION_KEY: [
		hexKey,
		"Generate a private 64-character hexadecimal key with openssl rand -hex 32.",
	],
	ENCRYPTION_KEY: [
		hexKey,
		"Generate a separate 64-character hexadecimal key with openssl rand -hex 32.",
	],
	ALLOWED_ORIGINS: [
		z.string().refine((value) =>
			value.split(",").every((origin) => {
				try {
					return (
						new URL(origin).origin === origin && origin.startsWith("https://")
					);
				} catch {
					return false;
				}
			}),
		),
		"Use comma-separated HTTPS origins without paths, spaces, wildcards or trailing slashes.",
	],
	BUILD_SHA: [
		z.hex().length(40),
		"Use a 40-character Git commit SHA or leave unset for RENDER_GIT_COMMIT.",
	],
	EMAIL_PROVIDER: [z.enum(["resend", "disabled"]), "Use resend or disabled."],
	EMAIL_FROM: [
		z.email(),
		"Use a plain sender email address on a verified domain.",
	],
	EMAIL_API_KEY: [
		nonempty,
		"Set RESEND_API_KEY or EMAIL_API_KEY to a sending API key.",
	],
	CRM_R2_ENDPOINT: [
		z
			.string()
			.regex(
				/^https:\/\/[a-f0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$/,
			),
		"Use the Cloudflare S3 HTTPS endpoint without a bucket path or trailing slash.",
	],
	CRM_R2_BUCKET: [
		z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
		"Use the private CRM bucket name, 3–63 lowercase letters, digits or hyphens.",
	],
	CRM_R2_ACCESS_KEY_ID: [
		nonempty,
		"Set the CRM bucket token's S3 access key ID.",
	],
	CRM_R2_SECRET_ACCESS_KEY: [
		nonempty,
		"Set the matching S3 secret access key.",
	],
	DB_POOL_MAX: [
		z.string().regex(/^(?:[1-9]|[1-9]\d|100)$/),
		"Use a whole number from 1 to 100.",
	],
} as const;
export function readConfig(
	values: Environment,
	service: Service = "api",
	validateDatabase?: (url: string, max: string) => unknown,
) {
	const issues: string[] = [];
	function validate(key: keyof typeof rules, source: string = key) {
		const value = values[source];
		const [schema, hint] = rules[key];
		if (!schema.safeParse(value).success) {
			issues.push(
				`${source} ${value?.trim() ? "invalid" : "missing"}. ${hint}`,
			);
			return false;
		}
		return true;
	}
	validate("APP_ENV");
	if (
		values.EMAIL_RUNNER !== undefined &&
		!["api", "worker"].includes(values.EMAIL_RUNNER)
	)
		issues.push("EMAIL_RUNNER invalid. Use api or worker.");
	if (service === "email" && values.EMAIL_PROVIDER !== "resend")
		issues.push("EMAIL_PROVIDER must be resend for the email worker.");
	if (
		service === "worker" &&
		values.QUEUE_ALERT_SECONDS !== undefined &&
		!/^[1-9]\d{0,6}$/.test(values.QUEUE_ALERT_SECONDS)
	)
		issues.push(
			"QUEUE_ALERT_SECONDS invalid. Set a positive whole number of seconds up to 9999999.",
		);
	if (
		service === "api" &&
		values.API_ERROR_ALERT_PERCENT !== undefined &&
		(!Number.isFinite(Number(values.API_ERROR_ALERT_PERCENT)) ||
			Number(values.API_ERROR_ALERT_PERCENT) <= 0 ||
			Number(values.API_ERROR_ALERT_PERCENT) > 100)
	)
		issues.push(
			"API_ERROR_ALERT_PERCENT invalid. Use a percentage greater than 0 and at most 100.",
		);
	const staging = values.APP_ENV === "staging";
	if (service === "api") {
		if (validate("PORT") && staging && Number(values.PORT) === 0)
			issues.push("PORT invalid. Use the nonzero port assigned by Render.");
		if (staging) {
			const session = validate("SESSION_KEY"),
				encryption = validate("ENCRYPTION_KEY");
			if (
				session &&
				encryption &&
				values.SESSION_KEY?.toLowerCase() ===
					values.ENCRYPTION_KEY?.toLowerCase()
			)
				issues.push("ENCRYPTION_KEY must be different from SESSION_KEY.");
			validate("ALLOWED_ORIGINS");
			validate(
				"BUILD_SHA",
				values.BUILD_SHA == null && values.RENDER_GIT_COMMIT != null
					? "RENDER_GIT_COMMIT"
					: "BUILD_SHA",
			);
		}
	}
	if (staging && service !== "api" && values.EMAIL_PROVIDER === "resend") {
		validate("SESSION_KEY");
		validate("ALLOWED_ORIGINS");
	}
	for (const key of ["TRIAL_DAYS", "PAYMENT_GRACE_DAYS"] as const) {
		const value = values[key];
		if (
			value !== undefined &&
			(!/^[1-9]\d{0,3}$/.test(value) || Number(value) > 3650)
		)
			issues.push(`${key} invalid. Enter a whole number from 1 to 3650.`);
	}
	if (
		values.STRIPE_SECRET_KEY &&
		!values.STRIPE_SECRET_KEY.startsWith("sk_test_")
	)
		issues.push(
			"STRIPE_SECRET_KEY invalid. Only Stripe test mode is supported during staging.",
		);
	if (staging && service !== "email") {
		validate("CRM_R2_ENDPOINT");
		validate("CRM_R2_BUCKET");
		validate("CRM_R2_ACCESS_KEY_ID");
		validate("CRM_R2_SECRET_ACCESS_KEY");
	}
	if (values.EMAIL_PROVIDER !== undefined) validate("EMAIL_PROVIDER");
	if (
		(service === "api" && staging) ||
		(service !== "api" && values.EMAIL_PROVIDER === "resend")
	) {
		validate("EMAIL_FROM");
		validate(
			"EMAIL_API_KEY",
			values.RESEND_API_KEY !== undefined ? "RESEND_API_KEY" : "EMAIL_API_KEY",
		);
	}
	if (values.DB_POOL_MAX !== undefined) validate("DB_POOL_MAX");
	if (validateDatabase)
		for (const key of ["API_URL", "WORKER_URL"] as const) {
			const url = values[key],
				role = key === "API_URL" ? "sales_api" : "sales_worker";
			const hint = `Use the ${role} PostgreSQL URL with an encoded password, host, database and verified TLS.`;
			if (!url?.trim()) issues.push(`${key} missing. ${hint}`);
			else
				try {
					validateDatabase(url, "4");
				} catch {
					issues.push(`${key} invalid. ${hint}`);
				}
		}
	if (issues.length)
		throw Error(
			`Saleslib ${service} startup blocked. Fix ${issues.length} configuration issue(s) in the service environment and redeploy.\n- ${issues.join("\n- ")}`,
		);
	return {
		APP_ENV: values.APP_ENV,
		PORT: Number(values.PORT),
		hostname: staging ? "0.0.0.0" : "127.0.0.1",
	};
}
export function startup(
	service: Service,
	validateDatabase: (url: string, max: string) => unknown,
) {
	try {
		const result = readConfig(process.env, service, validateDatabase);
		if (result.APP_ENV === "staging") {
			if (
				service === "api" &&
				!!process.env.GOOGLE_CLIENT_ID !== !!process.env.GOOGLE_CLIENT_SECRET
			)
				console.warn(
					`${process.env.GOOGLE_CLIENT_ID ? "GOOGLE_CLIENT_SECRET" : "GOOGLE_CLIENT_ID"} missing. Google sign-in is disabled until both are set.`,
				);
			if (service === "api" && !process.env.RESEND_WEBHOOK_SECRET?.trim())
				console.warn(
					"RESEND_WEBHOOK_SECRET missing. Resend feedback will return HTTP 503 until the signing secret is configured.",
				);
			if (service === "worker" && !process.env.EMAIL_PROVIDER)
				console.warn(
					"EMAIL_PROVIDER missing. Email delivery is disabled. Set resend to enable it.",
				);
		}
		return result;
	} catch (error) {
		console.error(
			error instanceof Error
				? error.message
				: "Configuration validation failed.",
		);
		process.exit(1);
	}
}
