import { getConnInfo } from "@hono/node-server/conninfo";
import { lifecycle } from "@saleslib/contracts/v1/contacts";
import { credentials, failure } from "@saleslib/contracts/v1/identity";
import { type Collection, listRecords } from "@saleslib/core/crm";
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
function deny(c: C, status: 400 | 401 | 403 | 404 | 429 | 503, code: string) {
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
			[...new URL(c.req.url).searchParams.keys()].some((k) =>
				/\/(contacts|accounts|deals|tasks|activities)$/.test(c.req.path)
					? !["limit", "cursor"].includes(k) &&
						!(k === "lifecycle_status" && c.req.path.endsWith("/contacts"))
					: k !== "cursor" || !c.req.path.endsWith("/audit-events"),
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
	async function access(
		c: C,
		action: "session" | "audit" | "logout" | Collection,
		id?: string,
	) {
		if (
			id !== undefined &&
			!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
		)
			return deny(c, 400, "invalid_request");
		const cursor = new URL(c.req.url).searchParams.get("cursor") ?? undefined;
		if (
			cursor !== undefined &&
			!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cursor)
		)
			return deny(c, 400, "invalid_cursor");
		const params = new URL(c.req.url).searchParams;
		const status = params.get("lifecycle_status") ?? undefined;
		if (
			status !== undefined &&
			(params.getAll("lifecycle_status").length !== 1 ||
				!lifecycle.safeParse(status).success)
		)
			return deny(c, 400, "invalid_request");
		const raw = params.get("limit") ?? "50";
		if (
			params.getAll("cursor").length > 1 ||
			params.getAll("limit").length > 1 ||
			!/^([1-9][0-9]?|1[0-9]{2}|200)$/.test(raw)
		)
			return deny(c, 400, "invalid_request");
		const token = getCookie(c, cookie);
		const result = token
			? await service.access(
					token,
					action !== "audit" && action !== "session" && action !== "logout"
						? (db, who) =>
								listRecords(db, who, cursor, Number(raw), action, id, status)
						: action,
					info(c),
					cursor,
				)
			: null;
		if (action === "logout") setCookie(c, cookie, "", { ...flags, maxAge: 0 });
		if (!result) return deny(c, 401, "session_required");
		c.header("X-Tenant-Id", result.who.tenant_id);
		if ("denied" in result) return deny(c, 403, "forbidden");
		if (action === "logout") return c.body(null, 204);
		if (id !== undefined) {
			const row = result.page?.items[0];
			return row ? c.json(row) : deny(c, 404, "not_found");
		}
		return c.json("page" in result ? result.page : result.who);
	}
	app.get("/sessions/current", (c) => access(c, "session"));
	app.delete("/sessions/current", (c) => access(c, "logout"));
	for (const name of [
		"contacts",
		"accounts",
		"deals",
		"tasks",
		"activities",
	] as const) {
		app.get(`/${name}`, (c) => access(c, name));
		app.get(`/${name}/:id`, (c) => access(c, name, c.req.param("id")));
	}
	app.get("/audit-events", (c) => access(c, "audit"));
	return app;
}
