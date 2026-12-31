import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { startup } from "@saleslib/config";
import { receive, stripeProvider } from "@saleslib/core/billing";
import { feedback } from "@saleslib/core/daily";
import { identity, TenantLimit } from "@saleslib/core/identity";
import { capture } from "@saleslib/core/leads";
import {
	scheduleOffboarding,
	startMaintenance,
} from "@saleslib/core/maintenance";
import {
	connect,
	databaseOptions,
	verify,
	verifyStartup,
} from "@saleslib/db/gateway";
import { logFailure, release, traffic } from "@saleslib/observability";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { adminHost, hostGuard } from "./admin-host.ts";
import { startEmailWorker } from "./email-worker.ts";
import { request } from "./middleware/request.ts";
import { health } from "./routes/health.ts";
import { publicSite } from "./routes/public/site.ts";
import { statusPage } from "./routes/status.ts";
import { identityRoutes } from "./routes/v1/identity.ts";

const config = startup("api", databaseOptions);
const api = connect(process.env.API_URL);
const worker = connect(process.env.WORKER_URL);
const check = () =>
	Promise.all([verify(api, "sales_api"), verify(worker, "sales_worker")]);
await verifyStartup(api, worker);
const app = new Hono<{ Variables: { id: string } }>();
app.use(request);
app.use(
	secureHeaders({
		contentSecurityPolicy: {
			defaultSrc: ["'self'"],
			scriptSrc: ["'self'"],
			styleSrc: ["'self'"],
			imgSrc: ["'self'", "data:", "blob:"],
			connectSrc: ["'self'"],
			baseUri: ["'self'"],
			formAction: ["'self'"],
			objectSrc: ["'none'"],
			frameAncestors: ["'none'"],
		},
	}),
);
const consoleHost = adminHost(process.env);
app.use(hostGuard(consoleHost));
const cronToken = process.env.OFFBOARD_CRON_TOKEN;
if (cronToken !== undefined && !/^[a-f0-9]{64}$/i.test(cronToken))
	throw Error("OFFBOARD_CRON_TOKEN must be 64 random hexadecimal characters");
const stopMaintenance = startMaintenance(worker, "api");
app.post("/internal/v1/cron/offboarding", async (c) => {
	if (!cronToken) return c.notFound();
	const supplied = Buffer.from(c.req.header("Authorization") ?? "");
	const expected = Buffer.from(`Bearer ${cronToken}`);
	if (
		supplied.length !== expected.length ||
		!timingSafeEqual(supplied, expected)
	)
		return c.json({ error: "unauthorized" }, 401);
	if (
		new URL(c.req.url).search ||
		c.req.header("transfer-encoding") ||
		Number(c.req.header("content-length") ?? 0) !== 0
	)
		return c.json({ error: "empty_request_required" }, 400);
	const state = await scheduleOffboarding(api);
	return c.json(
		{ state },
		state === "failed" ? 503 : state === "completed" ? 200 : 202,
	);
});
app.route("/", health(check));
const root = "apps/web/dist";
app.route("/", statusPage(check));
app.get("/status.css", serveStatic({ root }));
app.get("/site.css", serveStatic({ root }));
app.get("/landing.css", serveStatic({ root }));

app.get(
	"/assets/*",
	serveStatic({
		root,
		precompressed: true,
		onFound(path, c) {
			c.header("Vary", "Accept-Encoding");
			if (/-[a-zA-Z0-9_-]{8}\.(js|css)(?:\.br)?$/.test(path))
				c.header("Cache-Control", "public, max-age=31536000, immutable");
		},
	}),
);
app.get("/mark.svg", serveStatic({ root }));
if (!consoleHost)
	app.get("/admin", serveStatic({ path: `${root}/index.html` }));
else
	app.get("/", async (c, next) => {
		if (c.req.header("host")?.toLowerCase() !== consoleHost) return next();
		return c.html(
			readFileSync(`${root}/index.html`, "utf8").replace(
				"<head>",
				'<head><meta name="saleslib-console" content="host">',
			),
		);
	});
app.route("/", publicSite());
for (const path of [
	"/workspace",
	"/billing",
	"/lead-forms",
	"/forgot-password",
	"/reset-password",
	"/signup",
	"/verify-email",
	"/sign-in",
	"/contacts",
	"/contacts/:id",
	"/accounts",
	"/accounts/:id",
	"/deals",
	"/deals/:id",
	"/activities",
	"/transfers",
	"/notifications",
	"/activities/:id",
	"/tasks",
	"/tasks/:id",
	"/pipelines",
	"/pipelines/:id",
	"/pipeline-stages",
	"/pipeline-stages/:id",
	"/tags",
	"/tags/:id",
	"/lead-sources",
	"/lead-sources/:id",
	"/tenant-settings",
	"/tenant-settings/:id",
])
	app.get(path, serveStatic({ path: `${root}/index.html` }));

const payment = stripeProvider();
app.post(
	"/public/v1/webhooks/stripe",
	bodyLimit({ maxSize: 262144 }),
	async (c) => {
		if (!payment || !process.env.STRIPE_WEBHOOK_SECRET)
			return c.body(null, 503);
		const status = await receive(
			api,
			payment,
			await c.req.text(),
			c.req.raw.headers,
		);
		return c.body(null, status as 204 | 400 | 503);
	},
);
const origins = process.env.ALLOWED_ORIGINS?.split(",") ?? [];
app.on(
	["OPTIONS", "POST"],
	"/public/v1/leads",
	bodyLimit({ maxSize: 8192, onError: (c) => c.body(null, 413) }),
	async (c) => {
		const preflight = c.req.method === "OPTIONS";
		const origin = c.req.header("Origin") ?? "";
		if (
			!preflight &&
			c.req.header("Content-Type")?.split(";")[0] !== "application/json"
		)
			return c.body(null, 415);
		const status = await capture(api, {
			key: c.req.query("key") ?? "",
			origin,
			token: c.req.header("Idempotency-Key") ?? "",
			ip: getConnInfo(c).remote.address ?? "unknown",
			request: c.get("id"),
			preflight,
			raw: preflight ? null : await c.req.json().catch(() => null),
		});
		if (status === 403 || status === 429) return c.body(null, status);
		c.header("Vary", "Origin");
		c.header("Access-Control-Allow-Origin", origin);
		if (preflight) {
			c.header("Access-Control-Allow-Headers", "Content-Type, Idempotency-Key");
			c.header("Access-Control-Allow-Methods", "POST");
			return c.body(null, 204);
		}
		return c.body(null, status === 202 ? 202 : 400);
	},
);
app.post(
	"/public/v1/webhooks/resend",
	bodyLimit({ maxSize: 65536 }),
	async (c) => {
		const secret = process.env.RESEND_WEBHOOK_SECRET;
		if (!secret) return c.body(null, 503);
		const ok = await feedback(
			api,
			new Uint8Array(await c.req.arrayBuffer()),
			c.req.raw.headers,
			secret,
		);
		return ok ? c.body(null, 204) : c.body(null, 400);
	},
);
app.use("/api/v1/*", async (c, next) => {
	const version = c.req.header("X-Client-Version");
	if (version && /^0[.]/.test(version)) {
		c.header("Cache-Control", "no-store");
		return c.json(
			{
				error: {
					code: "client_outdated",
					message: "Reload to update",
					request_id: c.get("id"),
				},
			},
			409,
		);
	}
	await next();
});
app.route("/api/v1", identityRoutes(identity(api, worker), origins));
app.onError((error, c) => {
	if (error instanceof TenantLimit) {
		c.header("Retry-After", "60");
		return c.json(
			{
				error: {
					code: "rate_limited",
					message: "Workspace request limit reached. Retry in one minute.",
					request_id: c.get("id"),
				},
			},
			429,
		);
	}
	logFailure(c.get("id"), error);
	if (c.req.path.startsWith("/api/v1/"))
		return c.json(
			{
				error: {
					code: "unavailable",
					message: "Service unavailable",
					request_id: c.get("id"),
				},
			},
			503,
		);
	return c.json({ status: "unavailable" }, 503);
});
setInterval(() => {
	const samples = traffic.summary();
	const waiting = api.waitingCount + worker.waitingCount;
	console.log(
		JSON.stringify({
			...release,
			actor: "system",
			event: "api_metrics",
			samples,
			connections: api.totalCount + worker.totalCount,
			waiting,
		}),
	);
	for (const row of samples) {
		if (
			row.count >= 20 &&
			(100 * row.failed) / row.count >=
				Number(process.env.API_ERROR_ALERT_PERCENT)
		)
			console.error(
				JSON.stringify({
					...release,
					actor: "system",
					alert: "api_error_rate",
					...row,
				}),
			);
	}
	if (waiting > 0)
		console.error(
			JSON.stringify({
				...release,
				actor: "system",
				alert: "database_pool_wait",
				waiting,
			}),
		);
}, 60000).unref();
const stopEmail = startEmailWorker();
const server = serve(
	{ fetch: app.fetch, hostname: config.hostname, port: config.PORT },
	({ port }) => {
		if (!origins.length && config.APP_ENV !== "staging")
			origins.push(`http://127.0.0.1:${port}`);
		console.log(JSON.stringify({ port }));
	},
);
for (const signal of ["SIGINT", "SIGTERM"])
	process.once(signal, () =>
		server.close(async () => {
			await Promise.all([stopEmail(), stopMaintenance()]);
			await Promise.all([api.end(), worker.end()]);
		}),
	);
