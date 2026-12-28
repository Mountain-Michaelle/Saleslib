import assert from "node:assert/strict";
import { test } from "node:test";
import { maxBytes, maxRows, upload } from "@saleslib/contracts/v1/daily";
import { provider } from "../../apps/worker/src/handlers/email.ts";
import { csvLine, parseFile } from "../../packages/core/daily/csv.ts";

test("malformed binary, oversized CSV, wrong widths, forbidden mapping and invalid records", () => {
	const parse = (b: Buffer) =>
		parseFile(b, "contacts", ["first_name", "email"]);
	for (const bytes of [
		Buffer.from([0xff]),
		Buffer.from('Name,Email\n"missing,quote'),
		Buffer.from("Name,Email\nNUL,\x00"),
		Buffer.from(`Name,Email\n${"A,a@example.org\n".repeat(maxRows + 1)}`),
		Buffer.alloc(maxBytes + 1),
	])
		assert.throws(() => parse(bytes));
	assert.equal(
		parse(
			Buffer.from(
				'Name,Email\n"Hello, Pat",pat@example.org\nBad,bad\nextra,field,here',
			),
		).filter((r) => r.error).length,
		2,
	);
	assert.equal(
		parse(Buffer.from(`Name,Email\n${"A,a@example.org\n".repeat(maxRows)}`))
			.length,
		maxRows,
	);
	assert.equal(
		upload.safeParse({
			mapping: ["email"],
			size: 1,
			tenant_id: "forged",
			kind: "contacts",
			policy: "skip",
			checksum: "a".repeat(64),
		}).success,
		false,
	);
});
test("CSV output neutralizes formulas and quotes embedded separators", () => {
	for (const formula of [
		"=1+2",
		"-10",
		"+SUM",
		"@foo",
		"  =1",
		"\t+2",
		"\r@foo",
		"＠x",
	])
		assert.ok(csvLine([formula]).startsWith("\"'"));
	assert.equal(csvLine(['x",y']), '"x"",y"\r\n');
});
test("Resend adapter reuses delivery key after a timeout and rejects bad templates", async () => {
	const keys: string[] = [];
	const send = provider(
		{
			EMAIL_PROVIDER: "resend",
			EMAIL_FROM: "alerts@example.org",
			RESEND_API_KEY: "local",
		},
		async (_, init) => {
			keys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
			if (keys.length === 1) throw Error("timeout");
			return new Response("{}", { status: 200 });
		},
	);
	assert.ok(send);
	await assert.rejects(send("test@example.org", "task.reminder", "stable"));
	await send("test@example.org", "task.reminder", "stable");
	await assert.rejects(send("test@example.org", "other", "stable"));
	assert.deepEqual(keys, ["stable", "stable"]);
});
