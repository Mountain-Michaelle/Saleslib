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
) {
	console.log(
		JSON.stringify({
			...release,
			actor: "anonymous",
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
