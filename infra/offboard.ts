import { pathToFileURL } from "node:url";
import {
	connect,
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { object } from "../packages/core/daily/storage.ts";

export async function offboard(
	db: Database,
	ledger: Database,
	days: number,
	replay = false,
) {
	if (!Number.isSafeInteger(days) || days < 30)
		throw Error("OFFBOARD_RETENTION_DAYS must be an integer of at least 30");
	if (
		(await db.query("SELECT to_regclass('recovery.deletions') ledger")).rows[0]
			.ledger ||
		(await ledger.query("SELECT to_regclass('crm.tenants') crm")).rows[0].crm
	)
		throw Error("Deletion ledger requires a separate database");
	const candidates = replay
		? await ledger.query(
				"SELECT tenant_id FROM recovery.deletions ORDER BY recorded_at",
			)
		: await db.query("SELECT crm.purge_candidates($1) tenant_id", [days]);
	let purged = 0,
		skipped = 0,
		failed = 0;
	for (const { tenant_id: t } of candidates.rows) {
		const guard = await ledger.connect();
		try {
			await guard.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [t]);
			if (
				(
					await guard.query("SELECT 1 FROM recovery.holds WHERE tenant_id=$1", [
						t,
					])
				).rowCount
			) {
				if (replay) throw Error("Hold conflict");
				skipped++;
				continue;
			}
			if (replay) {
				const frozen = await tx(db, t, (c) =>
					c.query(
						"UPDATE crm.tenants SET status='purged' WHERE tenant_id=$1 RETURNING id",
						[t],
					),
				);
				if (!frozen.rowCount) {
					skipped++;
					continue;
				}
			} else {
				if (
					!(await db.query("SELECT crm.freeze_workspace($1,$2) ok", [t, days]))
						.rows[0].ok
				) {
					skipped++;
					continue;
				}
				await guard.query(
					"INSERT INTO recovery.deletions(tenant_id) VALUES($1) ON CONFLICT DO NOTHING",
					[t],
				);
			}
			const keys = (
				await db.query("SELECT crm.purge_objects($1) key", [t])
			).rows.map((x) => x.key as string);
			if (!replay) for (const key of keys) await object("DELETE", key, 1024);
			await db.query("SELECT crm.finish_purge($1,$2)", [t, keys]);
			purged++;
		} catch (e) {
			failed++;
			console.error(
				JSON.stringify({
					event: "offboarding.failed",
					tenant_id: t,
					code:
						e && typeof e === "object" && "code" in e
							? e.code
							: "cleanup_failed",
				}),
			);
		} finally {
			guard.release(true);
		}
	}
	if (failed)
		throw Error(
			"Offboarding incomplete. Inspect holds, privileges, storage and ledger connectivity.",
		);
	return { purged, skipped };
}
export async function preview(db: Database, ledger: Database, days: number) {
	if (!Number.isSafeInteger(days) || days < 30)
		throw Error("OFFBOARD_RETENTION_DAYS must be an integer of at least 30");
	const rows = await db.query("SELECT crm.purge_candidates($1) tenant_id", [
		days,
	]);
	const holds = await ledger.query(
		"SELECT count(*)::int held FROM recovery.holds WHERE tenant_id=ANY($1::uuid[])",
		[rows.rows.map((r) => r.tenant_id)],
	);
	return {
		dryRun: true,
		retentionDays: days,
		candidates: rows.rows.length,
		held: holds.rows[0].held,
	};
}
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
