import { release } from "@saleslib/observability";
import { Hono } from "hono";
export function health(check: () => Promise<unknown>) {
	const app = new Hono();
	app.get("/health", (c) => c.json({ status: "live", ...release }));
	app.get("/health/live", (c) => c.json({ status: "live" }));
	for (const path of ["/ready", "/health/ready"])
		app.get(path, async (c) => {
			await check();
			return c.json({ status: "ready" });
		});
	return app;
}
