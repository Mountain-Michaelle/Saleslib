import { z } from "zod";

const env = z.object({
	APP_ENV: z.enum(["local", "test", "staging"]),
	PORT: z.coerce.number().int().min(0).max(65535),
});
const staging = z
	.object({
		SESSION_KEY: z.hex().length(64),
		ENCRYPTION_KEY: z.hex().length(64),
		ALLOWED_ORIGINS: z.string().refine((value) =>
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
		EMAIL_FROM: z.email(),
		EMAIL_API_KEY: z.string().trim().min(1),
		R2_ENDPOINT: z.url({ protocol: /^https$/ }),
		R2_BUCKET: z.string().trim().min(1),
		R2_ACCESS_KEY_ID: z.string().trim().min(1),
		R2_SECRET_ACCESS_KEY: z.string().trim().min(1),
		BUILD_SHA: z.hex().length(40),
	})
	.refine((v) => v.SESSION_KEY !== v.ENCRYPTION_KEY);
export function readConfig(values: NodeJS.ProcessEnv) {
	const config = env.parse(values);
	if (config.APP_ENV === "staging" && !staging.safeParse(values).success)
		throw Error("Invalid staging security configuration");
	return config;
}
