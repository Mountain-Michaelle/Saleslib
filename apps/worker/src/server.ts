import { setTimeout as delay } from "node:timers/promises";
import { startup } from "@saleslib/config";
import { routePending, stripeProvider } from "@saleslib/core/billing";
import { tick } from "@saleslib/core/daily";
import { startMaintenance } from "@saleslib/core/maintenance";
import { connect, databaseOptions, verifyStartup } from "@saleslib/db/gateway";
import { provider } from "./handlers/email.ts";

const emailOnly = process.argv.includes("--email-only");
startup(emailOnly ? "email" : "worker", databaseOptions);

const payment = emailOnly ? undefined : stripeProvider();
const send = provider(process.env);
const api = connect(process.env.API_URL),
	worker = connect(process.env.WORKER_URL);
let stopping = false;
const stopMaintenance = emailOnly
	? async () => {}
	: startMaintenance(worker, "worker");
if (emailOnly)
	process.once("disconnect", () => {
		stopping = true;
	});
let nextReport = 0;
async function report() {
	const {
		rows: [metrics],
	} = await worker.query(`SELECT count(*) FILTER(WHERE status='dead') AS dead,
count(*) FILTER(WHERE status='failed') AS retrying,
count(*) FILTER(WHERE status IN ('pending','failed') AND available_at<=now()) AS ready,
coalesce(extract(epoch FROM now()-min(available_at) FILTER(WHERE status IN ('pending','failed') AND available_at<=now())),0)::int AS oldest_seconds
FROM crm.outbox_events WHERE status IN ('pending','failed','dead')`);
	console.log(JSON.stringify({ actor: "system", queue: metrics }));
	if (metrics.oldest_seconds >= Number(process.env.QUEUE_ALERT_SECONDS))
		console.error(
			JSON.stringify({
				actor: "system",
				alert: "queue_backlog",
				ready: metrics.ready,
				oldest_seconds: metrics.oldest_seconds,
			}),
		);
}
for (const signal of ["SIGINT", "SIGTERM"])
	process.on(signal, () => {
		stopping = true;
	});
try {
	await verifyStartup(api, worker);
	if (emailOnly)
		console.log(
			JSON.stringify({
				actor: "system",
				event: "email_worker.ready",
				provider: "resend",
			}),
		);
	while (!stopping) {
		try {
			if (!emailOnly && Date.now() >= nextReport) {
				nextReport = Date.now() + 60000;
				await report();
				if (payment) await routePending(api, payment);
			}
			if (!(await tick(worker, api, send, payment, emailOnly)))
				await delay(1000);
		} catch {
			console.error("Queue connection unavailable");
			await delay(5000);
		}
	}
} finally {
	await stopMaintenance();
	await Promise.all([api.end(), worker.end()]);
	if (emailOnly && process.connected) process.disconnect();
}
