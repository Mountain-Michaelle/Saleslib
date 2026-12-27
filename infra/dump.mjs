import { spawnSync } from "node:child_process";

// Stream a direct Neon connection into the encryptor. Keep credentials out of argv.
try {
	const url = new URL(process.env.NEON_ADMIN_URL);
	if (
		!["postgres:", "postgresql:"].includes(url.protocol) ||
		!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(url.hostname) ||
		!url.password ||
		!url.username ||
		url.pathname.length < 2
	)
		throw Error();
	const pg = {
		PGHOST: url.hostname.replace(/-pooler\./, "."),
		PGPORT: url.port || "5432",
		PGUSER: decodeURIComponent(url.username),
		PGPASSWORD: decodeURIComponent(url.password),
		PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
		PGSSLMODE: "verify-full",
		PGSSLROOTCERT: "system",
		PGCONNECT_TIMEOUT: "15",
	};
	const result = spawnSync(
		"docker",
		[
			"run",
			"--rm",
			...Object.keys(pg).flatMap((k) => ["-e", k]),
			"postgres:18-alpine",
			"pg_dump",
			"-w",
			"--format=custom",
			"--lock-wait-timeout=10s",
		],
		{
			env: { PATH: process.env.PATH, ...pg },
			stdio: ["ignore", "inherit", "pipe"],
		},
	);
	if (result.status !== 0) throw Error();
} catch {
	console.error(
		"Staging dump failed. Check the direct endpoint, TLS and backup permissions.",
	);
	process.exitCode = 1;
}
