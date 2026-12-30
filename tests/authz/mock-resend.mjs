import assert from "node:assert/strict";

assert.equal(process.env.APP_ENV, "test");
if (process.argv.includes("--email-only")) {
	globalThis.fetch = async (url, init) => {
		assert.equal(url, "https://api.resend.com/emails");
		assert.equal(init.headers.Authorization, "Bearer simulated");
		assert.ok(init.headers["Idempotency-Key"]);
		const body = JSON.parse(init.body);
		assert.equal(body.from, "sender@example.org");
		assert.equal(process.env.OFFBOARD_CRON_TOKEN, undefined);
		assert.equal(process.env.MIGRATOR_URL, undefined);
		assert.match(
			body.text,
			/https:\/\/staging\.example\.org\/verify-email#[\w-]{43}/,
		);
		console.log(JSON.stringify({ mockDelivery: body.to[0] }));
		return new Response("{}", { status: 200 });
	};
}
