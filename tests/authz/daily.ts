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

test("Email links explain their actual claim and reset windows", async () => {
	const messages: { subject: string; text: string }[] = [];
	const send = provider(
		{
			EMAIL_PROVIDER: "resend",
			EMAIL_FROM: "alerts@example.org",
			RESEND_API_KEY: "local",
		},
		async (_, init) => {
			messages.push(JSON.parse(String(init?.body)));
			return new Response("{}");
		},
	);
	assert.ok(send);
	for (const [path, event, window] of [
		["verify-email?claim=first", "auth.verify", "24 hours"],
		["verify-email?claim=member", "auth.verify", "24 hours"],
		["verify-email", "auth.verify", "30 minutes"],
		["reset-password", "auth.reset", "30 minutes"],
	] as const) {
		const url = `https://app.example.org/${path}#example`;
		await send("user@example.org", event, path, url);
		const doc = messages.at(-1);
		assert.ok(doc?.text.includes(window) && doc.text.includes(url));
	}
	assert.match(messages[0]?.subject ?? "", /administrator/);
	assert.match(messages[1]?.subject ?? "", /invitation/);
});

test("Sender DNS preflight joins split records, checks alignment and rejects duplicate policies", async () => {
	const { checkMail } = await import("../../infra/email-dns.ts");
	const env = {
		EMAIL_PROVIDER: "resend",
		EMAIL_ORG_DOMAIN: "example.org",
		EMAIL_FROM: "alerts@mail.example.org",
		EMAIL_RETURN_PATH_DOMAIN: "send.mail.example.org",
		EMAIL_DKIM_SELECTOR: "resend",
	};
	const records: Record<string, string[][]> = {
		"send.mail.example.org": [["v=spf1 include:amazonses.com ~all"]],
		"resend._domainkey.mail.example.org": [
			["v=DKIM1; k=ed25519; ", `p=${Buffer.alloc(32, 2).toString("base64")}`],
		],
		"_dmarc.example.org": [["v=DMARC1; p=quarantine"]],
	};
	const dns = {
		resolveTxt: async (name: string) => records[name] ?? [],
		resolveMx: async () => [
			{ priority: 10, exchange: "feedback-smtp.eu-west-1.amazonses.com" },
		],
	};
	assert.deepEqual(await checkMail(env, dns), []);
	assert.ok(
		(await checkMail({ ...env, EMAIL_FROM: "test@example.org" }, dns)).length,
	);
	records["send.mail.example.org"]?.push(["v=spf1 +all"]);
	records["resend._domainkey.mail.example.org"] = [["v=DKIM1; p="]];
	records["_dmarc.mail.example.org"] = [
		["v=DMARC1; p=none"],
		["v=DMARC1; p=reject"],
	];
	assert.equal((await checkMail(env, dns)).length, 3);
});
test("Root-domain Resend sender checks DKIM, SPF, DMARC and the exact Forge MX", async () => {
	const { checkMail } = await import("../../infra/email-dns.ts");
	const env = {
		EMAIL_PROVIDER: "resend",
		EMAIL_FROM: "saleslib@dodumo.com",
		EMAIL_ORG_DOMAIN: "dodumo.com",
		EMAIL_DKIM_SELECTOR: "resend",
		EMAIL_RETURN_PATH_DOMAIN: "send.dodumo.com",
	};
	const records: Record<string, string[][]> = {
		"send.dodumo.com": [["v=spf1 include:_spf.forge.rmta.net ~all"]],
		"resend._domainkey.dodumo.com": [
			[`v=DKIM1; k=ed25519; p=${Buffer.alloc(32, 2).toString("base64")}`],
		],
		"_dmarc.dodumo.com": [["v=DMARC1; p=none; aspf=r"]],
	};
	let exchange = "feedback.forge.rmta.net.";
	const dns = {
		resolveTxt: async (name: string) => records[name] ?? [],
		resolveMx: async () => [{ priority: 10, exchange }],
	};
	assert.deepEqual(await checkMail(env, dns), []);
	exchange = "feedback.forge.rmta.net.invalid";
	assert.deepEqual(await checkMail(env, dns), [
		"Check Resend MX at send.dodumo.com",
	]);
	assert.match(
		(await checkMail({ ...env, EMAIL_FROM: "sender@fakedodumo.com" }, dns))[0],
		/EMAIL_FROM/,
	);
});
