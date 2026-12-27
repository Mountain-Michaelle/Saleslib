import { getConnInfo } from "@hono/node-server/conninfo";
import { credentials, failure } from "@saleslib/contracts/v1/identity";
import type { identity } from "@saleslib/core/identity";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";

type Env = { Variables: { id: string } };
type C = Context<Env>;
const cookie = "__Host-saleslib";
const flags = {
	httpOnly: true,
	secure: true,
	sameSite: "Lax",
	path: "/",
} as const;
const info = (c: C) => ({
	requestId: c.get("id"),
	ip: getConnInfo(c).remote.address ?? "127.0.0.1",
});
function deny(c: C, status: 400 | 401 | 403 | 429 | 503, code: string) {
	return c.json(
		failure.parse({
			error: {
				code,
				message: "Request could not be completed",
				request_id: c.get("id"),
			},
		}),
		status,
	);
}
export function identityRoutes(
	service: ReturnType<typeof identity>,
	origins: string[],
) {
	const app = new Hono<Env>();
	app.use(
		bodyLimit({
			maxSize: 4096,
			onError: (c) => deny(c, 400, "invalid_request"),
		}),
	);
	app.use(async (c, next) => {
		if (
			c.req.header("X-Tenant-Id") !== undefined ||
			[...new URL(c.req.url).searchParams.keys()].some(
				(k) => k !== "cursor" || !c.req.path.endsWith("/audit-events"),
			)
		)
			return deny(c, 400, "invalid_request");
		if (c.req.method !== "GET") {
			const origin = c.req.header("Origin");
			if (
				!origin ||
				!origins.includes(origin) ||
				c.req.header("X-CSRF") !== "1"
			)
				return deny(c, 403, "csrf");
		}
		await next();
	});
	app.post("/sessions", async (c) => {
		if (c.req.header("content-type")?.split(";")[0] !== "application/json")
			return deny(c, 400, "invalid_request");
		const input = credentials.safeParse(await c.req.json().catch(() => null));
		if (!input.success) return deny(c, 400, "invalid_request");
		const result = await service.login(
			input.data,
			info(c),
			getCookie(c, cookie),
		);
		if (result === "limited") {
			c.header("Retry-After", "900");
			return deny(c, 429, "rate_limited");
		}
		if (!result) return deny(c, 401, "invalid_credentials");
		setCookie(c, cookie, result.token, { ...flags, maxAge: 43200 });
		c.header("X-Tenant-Id", result.who.tenant_id);
		return c.json(result.who, 201);
	});
	async function access(c: C, action: "session" | "audit" | "logout") {
		const cursor = new URL(c.req.url).searchParams.get("cursor") ?? undefined;
		if (
			cursor !== undefined &&
			!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cursor)
		)
			return deny(c, 400, "invalid_cursor");
		const token = getCookie(c, cookie);
		const result = token
			? await service.access(token, action, info(c), cursor)
			: null;
		if (action === "logout") setCookie(c, cookie, "", { ...flags, maxAge: 0 });
		if (!result) return deny(c, 401, "session_required");
		c.header("X-Tenant-Id", result.who.tenant_id);
		if ("denied" in result) return deny(c, 403, "forbidden");
		if (action === "logout") return c.body(null, 204);
		return c.json("page" in result ? result.page : result.who);
	}
	app.get("/sessions/current", (c) => access(c, "session"));
	app.delete("/sessions/current", (c) => access(c, "logout"));
	app.get("/audit-events", (c) => access(c, "audit"));
	return app;
}
