import { pathToFileURL } from "node:url";
import { offboard, preview } from "@saleslib/core/maintenance";
import { connect } from "@saleslib/db/gateway";

export { offboard, preview };

async function main() {
	const flags = process.argv.slice(2);
	if (
		flags.length > 1 ||
		flags.some((v) => !["--dry-run", "--replay"].includes(v))
	)
		throw Error("Invalid offboarding mode. Use --dry-run to preview.");

	const replay = process.argv.includes("--replay");
	const key = replay ? "ISOLATED_RESTORE_URL" : "OFFBOARD_URL";
	if (
		replay &&
		(process.env.RESTORE_ISOLATED !== "yes" ||
			[
				process.env.MIGRATOR_URL,
				process.env.OFFBOARD_URL,
				process.env.API_URL,
			].includes(process.env[key]))
	)
		throw Error(
			"Replay requires RESTORE_ISOLATED=yes and a separate ISOLATED_RESTORE_URL",
		);
	for (const name of [key, "DELETION_LEDGER_URL"])
		if (!process.env[name]) throw Error(`Missing ${name}`);
	const db = connect(process.env[key]),
		ledger = connect(process.env.DELETION_LEDGER_URL);
	try {
		if (flags.includes("--dry-run")) {
			console.log(
				await preview(db, ledger, Number(process.env.OFFBOARD_RETENTION_DAYS)),
			);
			return;
		}
		console.log(
			await offboard(
				db,
				ledger,
				replay ? 30 : Number(process.env.OFFBOARD_RETENTION_DAYS),
				replay,
			),
		);
	} finally {
		await Promise.all([db.end(), ledger.end()]);
	}
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
	main().catch((e) => {
		console.error(
			e.message.startsWith("Invalid offboarding") ||
				e.message.startsWith("Missing ") ||
				e.message.startsWith("Replay requires") ||
				e.message.startsWith("OFFBOARD_")
				? e.message
				: "Offboarding failed. Check database roles, migration 15, independent ledger and CRM R2 configuration.",
		);
		process.exitCode = 1;
	});
