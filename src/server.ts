import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import { connect, verify } from "./db.ts";

const config = z
	.object({
		APP_ENV: z.enum(["local", "test", "staging"]),
		PORT: z.coerce.number().int().min(0).max(65535),
	})
	.parse(process.env);
const api = connect(process.env.API_URL);
const worker = connect(process.env.WORKER_URL);
const check = () =>
	Promise.all([verify(api, "sales_api"), verify(worker, "sales_worker")]);
await check();
const app = new Hono<{ Variables: { id: string } }>();
app.use(async (c, next) => {
	const id = crypto.randomUUID();
	c.set("id", id);
	c.header("X-Request-ID", id);
	c.header("Cache-Control", "no-store");
	const start = performance.now();
	await next();
	console.log(
		JSON.stringify({ id, status: c.res.status, ms: performance.now() - start }),
	);
});
app.use(
	secureHeaders({
		contentSecurityPolicy: {
			defaultSrc: ["'none'"],
			frameAncestors: ["'none'"],
		},
	}),
);
app.get("/health/live", (c) => c.json({ status: "live" }));
app.get("/health/ready", async (c) => {
	await check();
	return c.json({ status: "ready" });
});
app.onError((error, c) => {
	console.error(JSON.stringify({ id: c.get("id"), error: error.name }));
	return c.json({ status: "unavailable" }, 503);
});
const server = serve(
	{ fetch: app.fetch, hostname: "127.0.0.1", port: config.PORT },
	({ port }) => console.log(JSON.stringify({ port })),
);
for (const signal of ["SIGINT", "SIGTERM"])
	process.once(signal, () =>
		server.close(async () => {
			await Promise.all([api.end(), worker.end()]);
		}),
	);
