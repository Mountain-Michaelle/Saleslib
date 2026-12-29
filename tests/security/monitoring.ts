import assert from "node:assert/strict";
import { test } from "node:test";
import { trafficWindow } from "../../packages/observability/index.ts";

test("API traffic percentiles, errors, expiry and bounded samples", () => {
	const w = trafficWindow();
	for (let n = 1; n <= 100; n++) w.record("read", n > 95 ? 503 : 200, n, 100);
	assert.deepEqual(w.summary(100)[0], {
		group: "read",
		count: 100,
		failed: 5,
		p95: 95,
		p99: 99,
	});
	assert.equal(w.summary(300100)[0]?.p95, null);
	for (let i = 0; i < 5000; i++) w.record("public", 404, 10, 200);
	assert.equal(w.summary(200)[3]?.count, 4096);
	assert.equal(w.summary(200)[3]?.failed, 0);
});
