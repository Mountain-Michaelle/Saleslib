import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AwsClient } from "aws4fetch";
import { check } from "../crm/transaction.ts";
export const checksum = (b: Uint8Array) =>
	createHash("sha256").update(b).digest("hex");
export async function object(
	method: "GET" | "PUT" | "DELETE",
	key: string,
	limit: number,
	bytes?: Uint8Array,
) {
	check(/^[a-f0-9-]{36}$/.test(key));
	if (process.env.APP_ENV === "test" && process.env.TEST_CSV_DIRECTORY) {
		const file = join(process.env.TEST_CSV_DIRECTORY, key);
		if (method === "GET") {
			const data = await readFile(file);
			check(data.length <= limit);
			return data;
		}
		if (bytes) await writeFile(file, bytes, { mode: 0o600 });
		else await rm(file, { force: true });
		return Buffer.alloc(0);
	}
	const {
		CRM_R2_ENDPOINT: endpoint,
		CRM_R2_BUCKET: bucket,
		CRM_R2_ACCESS_KEY_ID: accessKeyId,
		CRM_R2_SECRET_ACCESS_KEY: secretAccessKey,
	} = process.env;
	if (
		!endpoint ||
		!/^https:\/\/[a-f0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(
			endpoint,
		) ||
		!bucket ||
		!/^[a-z0-9-]+$/.test(bucket) ||
		!accessKeyId ||
		!secretAccessKey
	)
		throw Error("Storage unavailable");
	const client = new AwsClient({
		accessKeyId,
		secretAccessKey,
		service: "s3",
		region: "auto",
		retries: 0,
	});
	const res = await client.fetch(`${endpoint}/${bucket}/${key}`, {
		method,
		body: bytes ? new Uint8Array(bytes) : undefined,
		signal: AbortSignal.timeout(20000),
		redirect: "error",
	});
	if (!res.ok) throw Error("Storage unavailable");
	check(Number(res.headers.get("content-length")) <= limit);
	const chunks: Buffer[] = [];
	let size = 0;
	if (res.body)
		for await (const part of res.body) {
			size += part.length;
			check(size <= limit);
			chunks.push(Buffer.from(part));
		}
	return Buffer.concat(chunks);
}
