import { createHash, randomBytes } from "node:crypto";
import { credentials } from "@saleslib/contracts/v1/identity";
import { createRemoteJWKSet, EncryptJWT, jwtDecrypt, jwtVerify } from "jose";

const keys = createRemoteJWKSet(
	new URL("https://www.googleapis.com/oauth2/v3/certs"),
);
const random = () => randomBytes(32).toString("base64url");
export type GoogleIdentity = { email: string; subject: string; name: string };
function config() {
	const {
		GOOGLE_CLIENT_ID: id,
		GOOGLE_CLIENT_SECRET: secret,
		SESSION_KEY: key,
		ALLOWED_ORIGINS,
	} = process.env;
	const origin = ALLOWED_ORIGINS?.split(",")[0];
	if (!id || !secret || !key || !origin) return null;
	return {
		id,
		secret,
		redirect: `${origin}/api/v1/google/callback`,
		key: createHash("sha256").update(`google-login/${key}`).digest(),
	};
}
export function googleEnabled() {
	return !!config();
}
async function seal(data: Record<string, string>, audience: string) {
	const cfg = config();
	if (!cfg) throw Error("Google sign-in unavailable");
	return new EncryptJWT(data)
		.setProtectedHeader({ alg: "dir", enc: "A256GCM" })
		.setAudience(audience)
		.setIssuedAt()
		.setExpirationTime("10m")
		.encrypt(cfg.key);
}
async function open(value: string, audience: string) {
	const cfg = config();
	if (!cfg) throw Error("Google sign-in unavailable");
	return (
		await jwtDecrypt(value, cfg.key, {
			audience,
			keyManagementAlgorithms: ["dir"],
			contentEncryptionAlgorithms: ["A256GCM"],
		})
	).payload;
}
export async function googleStart(expectedEmail = "") {
	const cfg = config();
	if (!cfg) return null;
	const state = random(),
		nonce = random(),
		verifier = random();
	const params = new URLSearchParams({
		client_id: cfg.id,
		redirect_uri: cfg.redirect,
		response_type: "code",
		scope: "openid email profile",
		state,
		nonce,
		code_challenge_method: "S256",
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		prompt: "select_account",
		...(expectedEmail ? { login_hint: expectedEmail } : {}),
	});
	return {
		url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
		cookie: await seal(
			{ state, nonce, verifier, expectedEmail },
			"google-state",
		),
	};
}
export async function googleCallback(
	cookie: string,
	state: string,
	code: string,
) {
	const cfg = config();
	const flow = await open(cookie, "google-state");
	if (
		!cfg ||
		!state ||
		state !== flow.state ||
		!code ||
		typeof flow.verifier !== "string"
	)
		throw Error("Invalid Google authorization");
	const response = await fetch("https://oauth2.googleapis.com/token", {
		method: "POST",
		redirect: "error",
		signal: AbortSignal.timeout(8000),
		body: new URLSearchParams({
			code,
			client_id: cfg.id,
			client_secret: cfg.secret,
			redirect_uri: cfg.redirect,
			grant_type: "authorization_code",
			code_verifier: flow.verifier,
		}),
	});
	if (!response.ok) throw Error("Google authorization expired");
	const { payload } = await jwtVerify((await response.json()).id_token, keys, {
		algorithms: ["RS256"],
		issuer: ["https://accounts.google.com", "accounts.google.com"],
		audience: cfg.id,
		requiredClaims: ["exp", "iat", "sub", "nonce"],
	});
	if (
		!payload.sub ||
		payload.nonce !== flow.nonce ||
		payload.email_verified !== true ||
		(payload.azp && payload.azp !== cfg.id)
	)
		throw Error("Unverified Google identity");
	const email = credentials.shape.email.parse(payload.email);
	if (flow.expectedEmail && flow.expectedEmail !== email)
		throw Error("Different Google account");
	// Third-party mailbox ownership may have changed since Google first verified it.
	if (!email.endsWith("@gmail.com") && !payload.hd)
		throw Error("Verify using work email");
	return seal(
		{
			email,
			subject: payload.sub,
			name: typeof payload.name === "string" ? payload.name.slice(0, 100) : "",
		},
		"google-login",
	);
}
export async function googleIdentity(
	value?: string,
): Promise<GoogleIdentity | undefined> {
	if (!value) return;
	const data = await open(value, "google-login").catch(() => null);
	if (
		data &&
		typeof data.email === "string" &&
		typeof data.subject === "string" &&
		typeof data.name === "string"
	)
		return { email: data.email, subject: data.subject, name: data.name };
}
