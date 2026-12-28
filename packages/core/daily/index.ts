import type { Database } from "@saleslib/db/gateway";
import { notify, type Send } from "./alerts.ts";
import { transfer } from "./csv.ts";
import { processOne } from "./queue.ts";

export { inbox, preference } from "./alerts.ts";
export { checksum, object } from "./storage.ts";
export { accessFile, initiate, jobs, transition } from "./transfers.ts";
export function tick(worker: Database, api: Database, send?: Send) {
	return processOne(worker, api, (j, data) =>
		j.type.startsWith("csv.")
			? transfer(api, j, data.id)
			: notify(api, j, data, send),
	);
}
export { csvLine } from "./csv.ts";
export { feedback } from "./suppression.ts";
export { validationReport } from "./transfers.ts";
