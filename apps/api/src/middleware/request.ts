import { logRequest } from "@saleslib/observability";
import { createMiddleware } from "hono/factory";
export const request = createMiddleware<{ Variables: { id: string } }>(
	async (c, next) => {
		const id = crypto.randomUUID();
		c.set("id", id);
		c.header("X-Request-ID", id);
		c.header("Cache-Control", "no-store");
		const start = performance.now();
		await next();
		logRequest(id, c.res.status, performance.now() - start);
	},
);
