import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { launch } from "chrome-launcher";
import lighthouse from "lighthouse";

assert.equal(process.env.APP_ENV, "test");
for (const key of ["API_URL", "WORKER_URL"])
	assert.equal(new URL(process.env[key]).hostname, "127.0.0.1");
const api = spawn(process.execPath, ["apps/api/src/server.ts"], {
	stdio: ["ignore", "pipe", "inherit"],
});
let chrome;
try {
	const lines = createInterface({ input: api.stdout });
	const [first] = await once(lines, "line", {
		signal: AbortSignal.timeout(15000),
	});
	const url = new URL("http://127.0.0.1");
	url.port = JSON.parse(first).port;
	url.pathname = "/sign-in";
	assert.ok(url.port);
	chrome = await launch({
		chromePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
		chromeFlags: ["--headless", "--no-sandbox", "--disable-dev-shm-usage"],
		env: { PATH: process.env.PATH, HOME: process.env.HOME },
	});
	await mkdir("dist/mobile", { recursive: true });
	for (const cache of ["cold", "warm"]) {
		const { lhr } = await lighthouse(url.href, {
			port: chrome.port,
			onlyCategories: ["performance"],
			disableStorageReset: cache === "warm",
			logLevel: "error",
		});
		assert.equal(lhr.runtimeError, undefined);
		assert.equal(lhr.configSettings.formFactor, "mobile");
		const metrics = {};
		for (const key of [
			"largest-contentful-paint",
			"cumulative-layout-shift",
			"total-blocking-time",
			"first-contentful-paint",
		]) {
			const value = lhr.audits[key].numericValue;
			assert.ok(Number.isFinite(value), key);
			metrics[key] = value;
		}
		console.log(cache, metrics);
		await writeFile(`dist/mobile/${cache}.json`, JSON.stringify(lhr));
	}
} finally {
	api.kill();
	await chrome?.kill();
}
