import { connect, verify, withTenantTransaction } from "@saleslib/db/gateway";

for (const [role, url] of [
	["sales_api", process.env.API_URL],
	["sales_worker", process.env.WORKER_URL],
] as const) {
	const pool = connect(url);
	try {
		await verify(pool, role);
		await withTenantTransaction(pool, crypto.randomUUID(), async (client) => {
			const result = await client.query(
				"select current_user as db_role, current_setting('server_version_num') as version, current_setting('statement_timeout') as timeout",
			);
			console.log(result.rows[0]);
		});
	} finally {
		await pool.end();
	}
}
