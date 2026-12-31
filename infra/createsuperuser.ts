import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { hash } from "@node-rs/argon2";
import { activation, credentials } from "@saleslib/contracts/v1/identity";
import {
	connect,
	type Database,
	withTenantTransaction as tx,
} from "@saleslib/db/gateway";
import { enqueue } from "../packages/core/daily/queue.ts";
import { verification, weak } from "../packages/core/identity/signup.ts";

export async function bootstrap(
	db: Database,
	address: string,
	password: string,
) {
	const email = credentials.shape.email.parse(address);
	activation.shape.password.parse(password);
	if (weak(password)) throw Error("weak");
	const secret = await hash(password, {
		memoryCost: 19456,
		timeCost: 2,
		parallelism: 1,
	});
	const t = randomUUID(),
		user = randomUUID(),
		id = randomUUID();
	const token = createHash("sha256").update(verification(id)).digest();
	await tx(db, t, async (c) => {
		await c.query("LOCK TABLE crm.operators IN SHARE ROW EXCLUSIVE MODE");
		if (
			(
				await c.query(
					"SELECT FROM crm.operators UNION ALL SELECT FROM crm.pilot_access WHERE bootstrap",
				)
			).rowCount
		)
			throw Error("already initialized");
		await c.query(
			"INSERT INTO crm.pilot_access(email,bootstrap,claim_hash,claim_token,promote,expires_at) VALUES($1,true,$2,$3,true,now()+interval '24 hours')",
			[email, secret, id],
		);
		if (
			!(
				await c.query("SELECT crm.begin_owner($1,$2,'Saleslib',$3) ok", [
					user,
					email,
					process.env.TENANT_REGION ?? "eu",
				])
			).rows[0].ok
		)
			throw Error("existing");
		await c.query(
			"INSERT INTO crm.auth_tokens(id,user_id,purpose,token_hash,expires_at) VALUES($1,$2,'verify_email',$3,now()+interval '24 hours')",
			[id, user, token],
		);
		await enqueue(c, t, "auth.verify", id, { id });
		await c.query(
			"INSERT INTO crm.security_events(user_id,type,request_id) VALUES($1,'operator.bootstrap',$2)",
			[user, id],
		);
	});
}
export async function firstAdminStatus(db: Database) {
	const {
		rows: [state],
	} = await db.query(`SELECT CASE
 WHEN EXISTS(SELECT FROM crm.operators) THEN 'active'
 WHEN EXISTS(SELECT FROM crm.pilot_access WHERE bootstrap AND (expires_at<=now() OR used_at IS NOT NULL)) THEN 'reserved - review required'
 WHEN EXISTS(SELECT FROM crm.pilot_access WHERE bootstrap) THEN 'pending'
 ELSE 'available' END AS status`);
	return state.status as string;
}

// Public Actions logs must never include the address, claim link or job payload.
export async function claimReport(db: Database, address: string) {
	const email = credentials.shape.email.parse(address);
	const row = (
		await db.query(
			`SELECT u.default_tenant_id AS tenant,p.claim_token, p.expires_at,
 p.used_at IS NOT NULL AS claimed, u.email_verified_at IS NOT NULL AS verified
 FROM crm.pilot_access p JOIN crm.users u USING(email) WHERE p.bootstrap AND p.email=$1`,
			[email],
		)
	).rows[0];
	if (!row) return null;
	return tx(db, row.tenant, async (c) => {
		const job = (
			await c.query(
				`SELECT status,attempts,completed_at FROM crm.outbox_events
 WHERE tenant_id=$1 AND type='auth.verify' AND dedupe_key=$2`,
				[row.tenant, row.claim_token],
			)
		).rows[0];
		return {
			claimed: row.claimed,
			verified: row.verified,
			expires: row.expires_at,
			job: job?.status ?? "missing",
			attempts: job?.attempts,
			completed: job?.completed_at,
		};
	});
}

async function staging(claim: boolean) {
	const env = process.env;
	let phase = "GitHub Actions on main";
	try {
		if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_REF !== "refs/heads/main")
			throw Error();
		phase = "NEON_ADMIN_URL and MIGRATOR_PASSWORD";
		const url = new URL(env.NEON_ADMIN_URL ?? "");
		if (
			!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(url.hostname) ||
			!env.MIGRATOR_PASSWORD
		)
			throw Error();
		url.hostname = url.hostname.replace(/-pooler\./, ".");
		url.username = "migrator";
		url.password = encodeURIComponent(env.MIGRATOR_PASSWORD);
		const db = connect(url.href);
		try {
			phase = "Neon migration role and schema";
			const status = await firstAdminStatus(db);
			console.log("First administrator status", status);
			if (!claim) {
				if (status !== "available" && env.FIRST_ADMIN_EMAIL) {
					phase = "configured first administrator and email job";
					const report = await claimReport(db, env.FIRST_ADMIN_EMAIL);
					if (!report) throw Error();
					console.log("Claim report", JSON.stringify(report));
				}
				return;
			}
			phase = "first administrator already reserved";
			if (status !== "available") throw Error();
			phase = "FIRST_ADMIN_EMAIL";
			const email = credentials.shape.email.parse(env.FIRST_ADMIN_EMAIL);
			phase = "FIRST_ADMIN_PASSWORD (12 to 128 strong characters)";
			const password = activation.shape.password.parse(
				env.FIRST_ADMIN_PASSWORD,
			);
			if (weak(password)) throw Error();
			phase = "SESSION_KEY (same 64 hex characters as Render)";
			if (!/^[0-9a-f]{64}$/i.test(env.SESSION_KEY ?? "")) throw Error();
			phase = "account availability and bootstrap transaction";
			await bootstrap(db, email, password);
			console.log(
				"Claim queued. Open the email within 24 hours and enroll MFA.",
			);
		} finally {
			await db.end();
		}
	} catch {
		console.error("Staging setup failed. Check", phase);
		process.exitCode = 1;
	}
}

async function main() {
	if (process.argv[2] === "--staging-check") return staging(false);
	if (process.argv[2] === "--staging-claim") return staging(true);
	if (
		!process.stdin.isTTY ||
		!process.env.MIGRATOR_URL ||
		!/^[a-f0-9]{64}$/i.test(process.env.SESSION_KEY ?? "")
	) {
		console.error(
			"Use an interactive terminal with MIGRATOR_URL and the worker SESSION_KEY (64 hex characters).",
		);
		process.exitCode = 1;
		return;
	}
	const db = connect(process.env.MIGRATOR_URL);
	const rl = createInterface({
		input: process.stdin,
		output: process.stdout,
		terminal: false,
	});
	const echo = (mode: string) =>
		execFileSync("stty", [mode], { stdio: "inherit" });
	const restore = () => echo("echo");
	try {
		const email = await rl.question("Email: ");
		process.once("exit", restore);
		process.once("SIGINT", () => process.exit(130));
		echo("-echo");
		const password = await rl.question("Password (12–128 characters): ");
		restore();
		process.off("exit", restore);
		rl.close();
		await bootstrap(db, email, password);
		console.log(
			"\nClaim queued. Open the email within 24 hours, enter the same password and enroll MFA.",
		);
	} catch (e) {
		process.exitCode = 1;
		console.error(
			e instanceof Error && e.message === "already initialized"
				? "Superuser setup has already run."
				: "Setup failed. Check email availability, password strength, migration 15 and the migration role.",
		);
	} finally {
		rl.close();
		await db.end();
	}
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
	await main();
