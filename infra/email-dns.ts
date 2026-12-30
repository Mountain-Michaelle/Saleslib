import { createPublicKey } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const hostname = z.hostname().transform((v) => v.toLowerCase());
const setup = z.object({
	EMAIL_FROM: z
		.email()
		.transform((v) => v.split("@")[1])
		.pipe(hostname),
	EMAIL_ORG_DOMAIN: hostname,
	EMAIL_DKIM_SELECTOR: hostname,
	EMAIL_RETURN_PATH_DOMAIN: hostname,
});
function tags(record: string) {
	const fields = new Map<string, string>();
	for (const part of record.split(";")) {
		if (!part.trim()) continue;
		const i = part.indexOf("=");
		const key = part.slice(0, i).trim().toLowerCase();
		if (i <= 0 || fields.has(key)) return new Map<string, string>();
		fields.set(key, part.slice(i + 1).trim());
	}
	return fields;
}
function validKey(s: string) {
	const fields = tags(s),
		p = fields.get("p")?.replace(/\s/g, "");
	if (
		!p ||
		!/^[A-Za-z0-9+/]+={0,2}$/.test(p) ||
		(fields.has("v") && fields.get("v") !== "DKIM1")
	)
		return false;
	const bytes = Buffer.from(p, "base64");
	if (fields.get("k") === "ed25519") return bytes.length === 32;
	if (fields.has("k") && fields.get("k") !== "rsa") return false;
	try {
		const key = createPublicKey({ key: bytes, type: "spki", format: "der" });
		return (
			key.asymmetricKeyType === "rsa" &&
			(key.asymmetricKeyDetails?.modulusLength ?? 0) >= 1024
		);
	} catch {
		return false;
	}
}
export async function checkMail(
	env: NodeJS.ProcessEnv,
	dns: Pick<Resolver, "resolveTxt" | "resolveMx"> = new Resolver({
		timeout: 4000,
		tries: 2,
	}),
) {
	const parsed = setup.safeParse(env);
	if (!parsed.success)
		return parsed.error.issues.map(
			(i) => `${String(i.path[0])} missing or invalid`,
		);
	const {
		EMAIL_FROM: sender,
		EMAIL_ORG_DOMAIN: org,
		EMAIL_DKIM_SELECTOR: selector,
		EMAIL_RETURN_PATH_DOMAIN: bounce,
	} = parsed.data;
	if (!org.includes(".") || (sender !== org && !sender.endsWith(`.${org}`)))
		return ["EMAIL_FROM must use EMAIL_ORG_DOMAIN or its subdomain"];
	if (bounce !== org && !bounce.endsWith(`.${org}`))
		return ["EMAIL_RETURN_PATH_DOMAIN must align with EMAIL_ORG_DOMAIN"];
	const issues: string[] = [];
	async function txt(name: string) {
		try {
			return (await dns.resolveTxt(name)).map((v) => v.join("").trim());
		} catch (e) {
			if (
				!["ENODATA", "ENOTFOUND"].includes(
					(e as NodeJS.ErrnoException).code ?? "",
				)
			)
				throw e;
			return [];
		}
	}
	const dkimName = `${selector}._domainkey.${sender}`;
	const spf = (await txt(bounce)).filter((s) => /^v=spf1(\s|$)/i.test(s));
	if (
		spf.length !== 1 ||
		!/(?:^|\s)(?:include:|ip4:|ip6:|redirect=|mx\b|a\b)/i.test(spf[0] ?? "") ||
		/(?:^|\s)\+?all(?:\s|$)/i.test(spf[0] ?? "")
	)
		issues.push(`Check SPF at ${bounce}`);
	const keys = await txt(dkimName);
	if (keys.length !== 1 || !validKey(keys[0] ?? ""))
		issues.push(`Check DKIM at ${dkimName}`);
	let scope = sender;
	let policies = (await txt(`_dmarc.${sender}`)).filter((s) =>
		/^v=DMARC1\s*;/i.test(s),
	);
	if (!policies.length && sender !== org) {
		scope = org;
		policies = (await txt(`_dmarc.${org}`)).filter((s) =>
			/^v=DMARC1\s*;/i.test(s),
		);
	}
	const policy = tags(policies[0] ?? "");
	if (
		policies.length !== 1 ||
		!["reject", "quarantine", "none"].includes(policy.get("p") ?? "")
	)
		issues.push(`Check DMARC at _dmarc.${scope}`);
	if (policy.get("aspf") === "s" && sender !== bounce)
		issues.push("Strict DMARC SPF alignment requires the exact sender domain");
	if (env.EMAIL_PROVIDER === "resend") {
		try {
			if (
				!(await dns.resolveMx(bounce)).some((x) =>
					/^(?:feedback-smtp\.[a-z0-9-]+\.amazonses\.com|feedback\.forge\.rmta\.net)\.?$/i.test(
						x.exchange,
					),
				)
			)
				issues.push(`Check Resend MX at ${bounce}`);
		} catch (e) {
			if (
				!["ENODATA", "ENOTFOUND"].includes(
					(e as NodeJS.ErrnoException).code ?? "",
				)
			)
				throw e;
			issues.push(`Missing Resend MX at ${bounce}`);
		}
	}
	return issues;
}
if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	try {
		const issues = await checkMail(process.env);
		if (issues.length) {
			for (const issue of issues) console.error(issue);
			process.exitCode = 1;
		} else
			console.log(
				"Sender DNS record checks passed. Confirm provider verification and message alignment separately.",
			);
	} catch {
		console.error("DNS lookup failed. Check resolver connectivity and retry.");
		process.exitCode = 1;
	}
}
