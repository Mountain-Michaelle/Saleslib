import { Hono } from "hono";
export function health(check: () => Promise<unknown>) {
	const app = new Hono();
	app.get("/live", (c) => c.json({ status: "live" }));
	app.get("/ready", async (c) => {
		await check();
		return c.json({ status: "ready" });
	});
	return app;
}
