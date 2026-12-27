import type { PoolConfig } from "pg";
import { z } from "zod";

// Parse once. pg's URL parser can overwrite explicit TLS options.
export function databaseOptions(
	raw: string | undefined,
	max = process.env.DB_POOL_MAX ?? "4",
): PoolConfig {
	try {
		const u = new URL(raw ?? "");
		const host = u.hostname.replace(/^\[|\]$/g, "");
		const local = ["localhost", "127.0.0.1", "::1"].includes(host);
		if (
			!["postgresql:", "postgres:"].includes(u.protocol) ||
			!host ||
			!u.username ||
			!u.password ||
			u.hash ||
			u.pathname.length < 2
		)
			throw Error();
		const params = u.searchParams;
		for (const key of params.keys()) {
			if (
				![
					"sslmode",
					"channel_binding",
					"pgbouncer",
					"application_name",
					"connection_limit",
				].includes(key) ||
				params.getAll(key).length !== 1
			)
				throw Error();
		}
		const mode = params.get("sslmode") ?? (local ? "disable" : "verify-full");
		if (
			!["require", "verify-ca", "verify-full"].includes(mode) &&
			!(local && mode === "disable")
		)
			throw Error();
		const binding = params.get("channel_binding") ?? "prefer";
		if (
			!["prefer", "require", "disable"].includes(binding) ||
			(binding === "require" && mode === "disable")
		)
			throw Error();
		const limit = z.coerce.number().int().min(1).max(100);
		return {
			host,
			port: z.coerce
				.number()
				.int()
				.min(1)
				.max(65535)
				.parse(u.port || 5432),
			user: decodeURIComponent(u.username),
			password: decodeURIComponent(u.password),
			database: decodeURIComponent(u.pathname.slice(1)),
			ssl: mode === "disable" ? false : { rejectUnauthorized: true, host },
			enableChannelBinding: binding !== "disable",
			max: Math.min(
				limit.parse(max),
				limit.parse(params.get("connection_limit") ?? max),
			),
			connectionTimeoutMillis: 8000,
			idleTimeoutMillis: 10000,
			query_timeout: 10000,
		};
	} catch {
		throw Error(
			"Invalid PostgreSQL configuration. Check credentials, host, database, TLS and pool settings.",
		);
	}
}
