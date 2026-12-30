import {
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { type Provider, processPayment } from "../billing/events.ts";
import {
	expireTrial,
	processCheckout,
	processRenewal,
} from "../billing/index.ts";
import { securityMail } from "../identity/mfa.ts";
import { deliverVerification } from "../identity/signup.ts";
import { redact } from "../leads/index.ts";
import { notify, type Send } from "./alerts.ts";
import { transfer } from "./csv.ts";
import { processOne } from "./queue.ts";

export { inbox, preference } from "./alerts.ts";
export { checksum, object } from "./storage.ts";
export { accessFile, initiate, jobs, transition } from "./transfers.ts";
export function tick(
	worker: Database,
	api: Database,
	send?: Send,
	billing?: Provider,
	emailOnly = false,
) {
	return processOne(
		worker,
		api,
		(j, data) =>
			j.type === "report.redact"
				? tx(api, j.tenant_id, async (c) => {
						await c.query(
							"UPDATE crm.problem_reports SET note=NULL WHERE id=$1 AND created_at<=now()-interval '30 days'",
							[data.id],
						);
					})
				: j.type === "lead.redact"
					? redact(api, j.tenant_id, data.id)
					: j.type === "auth.security"
						? securityMail(api, j, data, send)
						: j.type === "billing.renewal"
							? processRenewal(api, j, data.id)
							: j.type === "billing.checkout"
								? processCheckout(api, j, data.id)
								: [
											"billing.refresh",
											"billing.event",
											"billing.reconcile",
										].includes(j.type)
									? processPayment(api, j, data.id, billing)
									: j.type === "billing.trial"
										? expireTrial(api, j.tenant_id)
										: j.type === "auth.verify" || j.type === "auth.reset"
											? deliverVerification(api, j, data.id, send)
											: j.type.startsWith("csv.")
												? transfer(api, j, data.id)
												: notify(api, j, data, send),
		emailOnly,
	);
}
export { csvLine } from "./csv.ts";
export { reportProblem } from "./report.ts";
export { feedback } from "./suppression.ts";
export { validationReport } from "./transfers.ts";
