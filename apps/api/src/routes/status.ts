import { Hono } from "hono";
export function statusPage(check: () => Promise<unknown>) {
	const app = new Hono();
	app.get("/status", async (c) => {
		const ready = await check().then(
			() => true,
			() => false,
		);
		return c.html(
			`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Saleslib · Status</title><link rel="stylesheet" href="/status.css"></head><body><main><header><strong>Saleslib</strong><a href="/sign-in">Sign in</a></header><h1>Service status</h1><p>${ready ? "API and database checks passed." : "Database readiness check failed. Some requests may be unavailable."}</p><dl><div><dt>Web API</dt><dd>Online</dd></div><div><dt>Database connections and permissions</dt><dd>${ready ? "Ready" : "Unavailable"}</dd></div></dl><p>Checked ${new Date().toUTCString()}</p><p>These checks cover the API and database. Email, storage and payment providers are monitored separately only when configured.</p><a href="/status">Check again</a>${process.env.APP_ENV === "staging" ? '<p>Saleslib support · <a href="mailto:support@saleslip.com">support@saleslip.com</a></p>' : ""}</main></body></html>`,
			ready ? 200 : 503,
		);
	});
	return app;
}
