// Loaded only by the disposable API subprocess. Keep the real Google URLs and
// signature verification in the application. Replace the two network responses.
import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

if (process.env.APP_ENV !== "test") throw Error("Test provider only");
const { privateKey, publicKey } = await generateKeyPair("RS256");
globalThis.fetch = async (url, init) => {
	if (String(url) === "https://www.googleapis.com/oauth2/v3/certs")
		return Response.json({
			keys: [{ ...(await exportJWK(publicKey)), kid: "testing", alg: "RS256" }],
		});
	assert.equal(String(url), "https://oauth2.googleapis.com/token");
	const body = init?.body;
	assert.ok(body instanceof URLSearchParams);
	assert.equal(body.get("code_verifier")?.length, 43);
	const nonce = body.get("code");
	const token = await new SignJWT({
		nonce,
		email: process.env.TEST_GOOGLE_EMAIL,
		email_verified: true,
		name: "Alex Morgan",
	})
		.setProtectedHeader({ alg: "RS256", kid: "testing" })
		.setIssuer("https://accounts.google.com")
		.setSubject(`test-${process.env.TEST_GOOGLE_EMAIL}`)
		.setAudience("test.apps.googleusercontent.com")
		.setIssuedAt()
		.setExpirationTime("2m")
		.sign(privateKey);
	return Response.json({ id_token: token });
};
