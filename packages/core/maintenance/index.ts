import {
	connect,
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { object } from "../daily/storage.ts";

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
export async function scheduleOffboarding(api: Database) {
	const result = await api.query("SELECT crm.schedule_offboarding() state");
	return result.rows[0].state as "queued" | "running" | "completed" | "failed";
}
export async function processMaintenance(
	worker: Database,
	db: Database,
	ledger: Database,
	days: number,
	mode: "preview" | "live",
) {
	const lease = (await worker.query("SELECT crm.claim_offboarding() lease"))
		.rows[0].lease;
	if (!lease) return;
	try {
		const result =
			mode === "live"
				? await offboard(db, ledger, days)
				: await preview(db, ledger, days);
		await worker.query("SELECT crm.finish_offboarding($1,true)", [lease]);
		return result;
	} catch (e) {
		await worker.query("SELECT crm.finish_offboarding($1,false)", [lease]);
		throw e;
	}
}
// Run independently from the HTTP request and the interactive job loop.
export function startMaintenance(worker: Database, host: "api" | "worker") {
	const env = process.env;
	if (env.OFFBOARD_RUNNER !== host) return async () => {};
	const mode = env.OFFBOARD_MODE ?? "preview";
	if (mode !== "preview" && mode !== "live")
		throw Error("OFFBOARD_MODE must be preview or live");
	const days = Number(env.OFFBOARD_RETENTION_DAYS ?? 30);
	if (!Number.isSafeInteger(days) || days < 30)
		throw Error("OFFBOARD_RETENTION_DAYS must be an integer of at least 30");
	for (const [name, user] of [
		["OFFBOARD_URL", "sales_offboard"],
		["DELETION_LEDGER_URL", "sales_ledger"],
	] as const) {
		try {
			const url = new URL(env[name] ?? "");
			if (url.username !== user || url.hostname.includes("-pooler."))
				throw Error();
		} catch {
			throw Error(`${name} requires a direct PostgreSQL URL for ${user}`);
		}
	}
	const db = connect(env.OFFBOARD_URL),
		ledger = connect(env.DELETION_LEDGER_URL);
	let pending: Promise<void> | undefined;
	const poll = () => {
		if (pending) return;
		pending = processMaintenance(worker, db, ledger, days, mode)
			.then((result) => {
				if (result)
					console.log(
						JSON.stringify({
							actor: "system",
							event: "offboarding.completed",
							mode,
							...result,
						}),
					);
			})
			.catch(() =>
				console.error(
					JSON.stringify({
						actor: "system",
						alert: "offboarding_failed",
						mode,
						message:
							"Check migration 16, restricted database connections, holds and CRM storage.",
					}),
				),
			)
			.finally(() => {
				pending = undefined;
			});
	};
	const timer = setInterval(poll, 15000);
	timer.unref();
	poll();
	return async () => {
		clearInterval(timer);
		await pending;
		await Promise.all([db.end(), ledger.end()]);
	};
}
