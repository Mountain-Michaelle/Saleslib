import { fork } from "node:child_process";
import { once } from "node:events";

// Render staging can host a supervised sender without a second service.
export function startEmailWorker() {
	const env = process.env;
	const runner =
		env.EMAIL_RUNNER ?? (env.APP_ENV === "staging" ? "api" : "worker");
	if (runner !== "api" || env.EMAIL_PROVIDER !== "resend")
		return async () => {};
	const childEnv: NodeJS.ProcessEnv = { DB_POOL_MAX: "1" };
	for (const key of [
		"APP_ENV",
		"API_URL",
		"WORKER_URL",
		"ALLOWED_ORIGINS",
		"SESSION_KEY",
		"EMAIL_PROVIDER",
		"EMAIL_FROM",
		"RESEND_API_KEY",
		"EMAIL_API_KEY",
	]) {
		if (env[key] !== undefined) childEnv[key] = env[key];
	}
	let stopping = false;
	const child = fork("apps/worker/src/server.ts", ["--email-only"], {
		env: childEnv,
	});
	function failed() {
		if (stopping) return;
		console.error(
			"Email worker stopped unexpectedly. Check database access and Resend configuration. Restarting service.",
		);
		process.exit(1);
	}
	child.once("error", failed);
	child.once("exit", failed);
	return async () => {
		stopping = true;
		if (child.exitCode !== null || child.signalCode !== null) return;
		const exited = once(child, "exit");
		child.kill("SIGTERM");
		const force = setTimeout(() => child.kill("SIGKILL"), 15000);
		try {
			await exited;
		} finally {
			clearTimeout(force);
		}
	};
}
