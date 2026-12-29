import manifest from "./package.json" with { type: "json" };

const sha =
	process.env.BUILD_SHA ??
	process.env.RENDER_GIT_COMMIT ??
	process.env.GITHUB_SHA;
export const release = {
	version: manifest.version,
	commit: sha && /^[0-9a-f]{40}$/i.test(sha) ? sha : "development",
};
export function logRequest(
	id: string,
	status: number,
	ms: number,
	method: string,
	route: string,
	tenant: string | null = null,
) {
	console.log(
		JSON.stringify({
			...release,
			actor: tenant ? "member" : "anonymous",
			tenant_id: tenant ?? undefined,
			request_id: id,
			status,
			ms,
			method,
			route,
		}),
	);
}
export function logFailure(id: string, error: Error) {
	console.error(
		JSON.stringify({
			...release,
			actor: "anonymous",
			request_id: id,
			error: error.name,
		}),
	);
}

// Fixed-size rolling samples. Never retain request paths, search terms or identifiers.
const groups = ["read", "write", "search", "public"] as const;
type Group = (typeof groups)[number];
export function trafficWindow() {
	const buffers = new Map<
		Group,
		{ next: number; rows: { at: number; ms: number; failed: boolean }[] }
	>();
	return {
		record(group: Group, status: number, ms: number, at = Date.now()) {
			const b = buffers.get(group) ?? { next: 0, rows: [] };
			b.rows[b.next] = { at, ms: Math.round(ms), failed: status >= 500 };
			b.next = (b.next + 1) % 4096;
			buffers.set(group, b);
		},
		summary(now = Date.now()) {
			return groups.map((group) => {
				const rows = (buffers.get(group)?.rows ?? [])
					.filter((r) => r.at > now - 300000 && r.at <= now)
					.sort((a, b) => a.ms - b.ms);
				const percentile = (p: number) =>
					rows[Math.ceil(rows.length * p) - 1]?.ms ?? null;
				const failed = rows.filter((r) => r.failed).length;
				return {
					group,
					count: rows.length,
					failed,
					p95: percentile(0.95),
					p99: percentile(0.99),
				};
			});
		},
	};
}
export const traffic = trafficWindow();
