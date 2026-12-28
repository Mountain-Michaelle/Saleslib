import { randomUUID } from "node:crypto";
import { checksum, object } from "@saleslib/core/daily";

const key = randomUUID();
const bytes = Buffer.from(
	"first_name,email\r\nTest,example@example.invalid\r\n",
);
try {
	if (!process.env.CRM_R2_BUCKET)
		console.log(
			"::warning::Private CRM transfer bucket unavailable. R2 transfer verification skipped.",
		);
	else {
		try {
			await object("PUT", key, bytes.length, bytes);
			const restored = await object("GET", key, bytes.length);
			if (checksum(bytes) !== checksum(restored)) throw Error();
		} finally {
			await object("DELETE", key, bytes.length);
		}
		console.log(
			"Private CRM R2 CSV upload, checksum verification and cleanup passed.",
		);
	}
} catch {
	console.error(
		"::error::Private CRM storage check failed. Check the staging bucket, credentials and endpoint.",
	);
	process.exitCode = 1;
}
