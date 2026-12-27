import { Pool, type PoolClient } from "pg";
import { z } from "zod";
export function connect(url: string | undefined) {
	const u = new URL(z.url().parse(url));
	if (!["postgres:", "postgresql:"].includes(u.protocol) || !u.password)
		throw Error("Database credentials required");
	return new Pool({
		connectionString: url,
		max: 4,
		connectionTimeoutMillis: 3000,
		statement_timeout: 5000,
	});
}
export async function withTenantTransaction<T>(
	pool: Pool,
	tenant: string,
	run: (client: PoolClient) => Promise<T>,
) {
	z.uuid().parse(tenant);
	const client = await pool.connect();
	let destroy = false;
	try {
		await client.query("BEGIN");
		await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
		const value = await run(client);
		await client.query("COMMIT");
		return value;
	} catch (e) {
		try {
			await client.query("ROLLBACK");
		} catch {
			destroy = true;
		}
		throw e;
	} finally {
		client.release(destroy);
	}
}
export async function verify(pool: Pool, role: "sales_api" | "sales_worker") {
	const { rows } = await pool.query(
		`
 SELECT current_user=$1 AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole
 AND NOT pg_has_role('migrator','MEMBER')
 AND NOT has_schema_privilege('crm','CREATE')
 AND (SELECT array_agg(version) FROM crm.schema_version)=ARRAY[1]
 AND NOT EXISTS (
 SELECT FROM pg_class c WHERE relnamespace='crm'::regnamespace AND relkind IN ('r','p')
 AND (relowner <> 'migrator'::regrole OR (relname <> 'schema_version' AND (
 NOT relrowsecurity OR NOT relforcerowsecurity
 OR NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND contype='p'
 AND pg_get_constraintdef(k.oid)='PRIMARY KEY (tenant_id, id)')
 OR (SELECT count(*) FROM pg_policy WHERE polrelid=c.oid)<>1
 OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid=c.oid AND polname='tenant_isolation'
 AND polcmd='*' AND pg_get_expr(polqual,polrelid)=pg_get_expr(polwithcheck,polrelid)
 AND pg_get_expr(polqual,polrelid)=$2)
 OR has_table_privilege(c.oid,'TRUNCATE,TRIGGER,REFERENCES')
 )))) AS safe FROM pg_roles WHERE rolname=current_user`,
		[
			role,
			"(tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)",
		],
	);
	if (rows[0]?.safe !== true) throw Error("Unsafe database configuration");
}
