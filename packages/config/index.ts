import { z } from "zod";
export const config = z
	.object({
		APP_ENV: z.enum(["local", "test", "staging"]),
		PORT: z.coerce.number().int().min(0).max(65535),
	})
	.parse(process.env);
