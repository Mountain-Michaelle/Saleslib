import { logRequest, traffic } from "@saleslib/observability";
import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
export const request = createMiddleware<{ Variables: { id: string } }>(
	async (c, next) => {
		const id = crypto.randomUUID();
		c.set("id", id);
		c.header("X-Request-ID", id);
		c.header("Cache-Control", "no-store");
		const start = performance.now();
		await next();
		const elapsed = performance.now() - start;
		if (c.req.path.startsWith("/public/"))
			traffic.record("public", c.res.status, elapsed);
		else if (
			c.req.path.startsWith("/api/v1/") &&
			c.req.path !== "/api/v1/operations"
		) {
			traffic.record(
				c.req.method !== "GET" ? "write" : c.req.query("q") ? "search" : "read",
				c.res.status,
				elapsed,
			);
		}
		logRequest(
			id,
			c.res.status,
			performance.now() - start,
			c.req.method,
			routePath(c),
			c.res.headers.get("X-Tenant-Id"),
		);
	},
);
