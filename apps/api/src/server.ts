import { serve } from "@hono/node-server";
import { readConfig } from "@saleslib/config";
import { connect, verify } from "@saleslib/db/gateway";
import { logFailure } from "@saleslib/observability";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { request } from "./middleware/request.ts";
import { health } from "./routes/health.ts";

const config = readConfig(process.env);
const api = connect(process.env.API_URL);
const worker = connect(process.env.WORKER_URL);
const check = () =>
	Promise.all([verify(api, "sales_api"), verify(worker, "sales_worker")]);
await check();
const app = new Hono<{ Variables: { id: string } }>();
app.use(request);
app.use(
	secureHeaders({
		contentSecurityPolicy: {
			defaultSrc: ["'none'"],
			frameAncestors: ["'none'"],
		},
	}),
);
app.route("/", health(check));
app.onError((error, c) => {
	logFailure(c.get("id"), error);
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
