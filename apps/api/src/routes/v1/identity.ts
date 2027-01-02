import { getConnInfo } from "@hono/node-server/conninfo";
import { lifecycle } from "@saleslib/contracts/v1/contacts";
import {
	type Action,
	actions,
	resources,
	uuid,
} from "@saleslib/contracts/v1/crm";
import { download, maxBytes } from "@saleslib/contracts/v1/daily";
import { credentials, failure } from "@saleslib/contracts/v1/identity";
import { workspaceRoles } from "@saleslib/core/authz";
import {
	approve,
	checkout,
	members,
	offers,
	overview,
	publish,
	renewal,
	setRole,
} from "@saleslib/core/billing";
import {
	type Collection,
	type Context as ContextCRM,
	context,
	details,
	listRecords,
	mutate,
	Rejection,
	reference,
	referenceNames,
	samples,
} from "@saleslib/core/crm";
import {
	accessFile,
	checksum,
	csvLine,
	inbox,
	initiate,
	jobs,
	object,
	preference,
	reportProblem,
	transition,
	validationReport,
} from "@saleslib/core/daily";
import type { identity } from "@saleslib/core/identity";
import {
	googleCallback,
	googleEnabled,
	googleIdentity,
	googleStart,
} from "@saleslib/core/identity";
import { list as listForms, manage } from "@saleslib/core/leads";
import { release, traffic } from "@saleslib/observability";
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
function deny(
	c: C,
	status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503,
	code: string,
) {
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
	app.use((c, next) =>
		bodyLimit({
			maxSize:
				c.req.method === "PUT" && c.req.path.endsWith("/upload")
					? maxBytes
					: 4096,
			onError: (c) => deny(c, 400, "invalid_request"),
		})(c, next),
	);
	const googleCookie = "__Host-saleslib-google",
		flowCookie = "__Host-saleslib-oauth";
	app.get("/google/callback", async (c) => {
		const flow = getCookie(c, flowCookie) ?? "";
		setCookie(c, flowCookie, "", { ...flags, maxAge: 0 });
		c.header("Referrer-Policy", "no-referrer");
		try {
			const proof = await googleCallback(
				flow,
				new URL(c.req.url).searchParams.get("state") ?? "",
				new URL(c.req.url).searchParams.get("code") ?? "",
			);
			setCookie(c, googleCookie, proof, { ...flags, maxAge: 600 });
			return c.redirect("/sign-in?google=continue");
		} catch {
			return c.redirect("/sign-in?google=error");
		}
	});
	app.use(async (c, next) => {
		if (
			c.req.header("X-Tenant-Id") !== undefined ||
			[...new URL(c.req.url).searchParams.keys()].some((k) =>
				/\/(contacts|accounts|deals|tasks|activities|pipelines|pipeline-stages|lead-sources|tenant-settings|teams|members|tags|currencies)$/.test(
					c.req.path,
				)
					? !["limit", "cursor"].includes(k) &&
						!(
							k === "q" &&
							/\/(accounts|contacts|deals|tasks|activities)$/.test(c.req.path)
						) &&
						!(k === "status" && /\/(tasks|activities)$/.test(c.req.path)) &&
						!(k === "overdue" && c.req.path.endsWith("/tasks")) &&
						!(k === "pipeline_id" && c.req.path.endsWith("/deals")) &&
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
	app.post("/google/start", async (c) => {
		const email = credentials.shape.email.safeParse(
			(await c.req.json<{ email?: unknown }>().catch(() => null))?.email,
		);
		if (!email.success) return deny(c, 400, "invalid_request");
		const flow = await googleStart(email.data);
		if (!flow) return deny(c, 503, "google_unavailable");
		setCookie(c, googleCookie, "", { ...flags, maxAge: 0 });
		setCookie(c, flowCookie, flow.cookie, { ...flags, maxAge: 600 });
		c.header("Cache-Control", "no-store");
		return c.json({ url: flow.url });
	});
	app.post("/signup/verify", async (c) => {
		const email = await service.pendingEmail(
			(await c.req.json<{ token?: unknown }>().catch(() => null))?.token,
		);
		c.header("Cache-Control", "no-store");
		return email ? c.json({ email }) : deny(c, 400, "invalid_request");
	});
	app.get("/google/start", async (c) => {
		const flow = await googleStart();
		if (!flow) return deny(c, 503, "google_unavailable");
		setCookie(c, googleCookie, "", { ...flags, maxAge: 0 });
		setCookie(c, flowCookie, flow.cookie, { ...flags, maxAge: 600 });
		return c.redirect(flow.url);
	});
	app.get("/google", async (c) => {
		c.header("Cache-Control", "no-store");
		const g = await googleIdentity(getCookie(c, googleCookie));
		return c.json(
			g
				? {
						enabled: true,
						email: g.email,
						name: g.name,
						mode: await service.googleStatus(g),
					}
				: { enabled: googleEnabled() },
		);
	});
	app.post("/google/signup", async (c) => {
		const g = await googleIdentity(getCookie(c, googleCookie));
		if (!g || (await service.googleStatus(g)) !== "new")
			return deny(c, 401, "google_expired");
		const code = await service.googleSignup(
			await c.req.json().catch(() => null),
			info(c).ip,
			g,
		);
		return code === 201
			? c.json({ ok: true }, 201)
			: deny(c, code === 202 ? 409 : code, "invalid_request");
	});
	for (const name of ["signup", "activate", "forgot", "reset"] as const)
		app.post(`/${name}`, async (c) => {
			if (c.req.header("content-type")?.split(";")[0] !== "application/json")
				return deny(c, 400, "invalid_request");
			const code = await service[name](
				await c.req.json().catch(() => null),
				info(c).ip,
			);
			if (code === 201 || code === 202) return c.json({ ok: true }, code);
			return deny(
				c,
				code === 429 ? 429 : code === 503 ? 503 : code === 422 ? 422 : 400,
				"invalid_request",
			);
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
			input.data.google
				? await googleIdentity(getCookie(c, googleCookie))
				: undefined,
		);
		if (result && "retryAfter" in result) {
			c.header("Retry-After", String(result.retryAfter));
			return deny(c, 429, "rate_limited");
		}
		if (!result) return deny(c, 401, "invalid_credentials");
		if ("challenge" in result) return c.json(result, 202);
		if (getCookie(c, googleCookie))
			setCookie(c, googleCookie, "", { ...flags, maxAge: 0 });
		setCookie(c, cookie, result.token, { ...flags, maxAge: 43200 });
		c.header("X-Tenant-Id", result.who.tenant_id);
		if (
			process.env.ADMIN_HOST &&
			c.req.header("host")?.toLowerCase() !==
				process.env.ADMIN_HOST.toLowerCase()
		)
			delete result.who.operator;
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
		const pipeline = params.get("pipeline_id") ?? undefined;
		if (
			pipeline !== undefined &&
			(!uuid.safeParse(pipeline).success ||
				params.getAll("pipeline_id").length > 1)
		)
			return deny(c, 400, "invalid_request");
		const status = params.get("lifecycle_status") ?? undefined;
		if (
			status !== undefined &&
			(params.getAll("lifecycle_status").length !== 1 ||
				!lifecycle.safeParse(status).success)
		)
			return deny(c, 400, "invalid_request");
		if (params.has("overdue") && params.getAll("overdue").join() !== "true")
			return deny(c, 400, "invalid_request");
		const q = params.get("q") ?? "",
			state = params.get("status");
		if (
			q.length > 120 ||
			q.includes("\0") ||
			params.getAll("q").length > 1 ||
			params.getAll("status").length > 1 ||
			(state !== null &&
				!(
					action === "tasks"
						? ["open", "done", "cancelled"]
						: ["completed", "planned", "cancelled"]
				).includes(state))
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
								listRecords(
									db,
									who,
									cursor,
									Number(raw),
									action,
									id,
									status,
									pipeline,
									params.has("overdue"),
									q.trim(),
									state,
								)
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
		if (
			process.env.ADMIN_HOST &&
			c.req.header("host")?.toLowerCase() !==
				process.env.ADMIN_HOST.toLowerCase()
		)
			delete result.who.operator;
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
	async function crm(
		c: C,
		run: (
			ctx: ContextCRM,
			key: string,
			body: unknown,
		) => Promise<{ body: unknown; status: 200 | 201 }>,
		operatorOnly = false,
	) {
		const token = getCookie(c, cookie);
		if (!token) return deny(c, 401, "session_required");
		const key = c.req.header("Idempotency-Key") ?? "";
		let body: unknown;
		if (c.req.method !== "GET") {
			if (
				!key ||
				key.length > 255 ||
				!key.trim() ||
				c.req.header("content-type")?.split(";")[0] !== "application/json" ||
				new URL(c.req.url).search
			)
				return deny(c, 400, "invalid_request");
			body = await c.req.json().catch(() => null);
			if (!body || typeof body !== "object" || Array.isArray(body))
				return deny(c, 400, "invalid_request");
		}
		try {
			const result = await service.access(
				token,
				async (db, who) => {
					if (operatorOnly && !who.operator)
						throw new Rejection(403, "forbidden");
					if (
						["suspended", "cancelling"].includes(who.tenant_status ?? "") &&
						c.req.method !== "GET" &&
						!c.req.path.endsWith("/exports") &&
						!c.req.path.endsWith("/billing/checkout")
					)
						throw new Rejection(403, "read_only");
					return run(await context(db, who, c.get("id")), key, body);
				},
				info(c),
			);
			if (!result?.page || !("body" in result.page))
				return deny(c, 401, "session_required");
			c.header("X-Tenant-Id", result.who.tenant_id);
			return c.json(result.page.body as object, result.page.status);
		} catch (error) {
			if (error instanceof Rejection)
				return deny(c, error.status, error.message);
			if (error instanceof Error && error.message === "Assignment denied")
				return deny(c, 403, "assignment_denied");
			if (error instanceof Error && error.message === "Usage change denied")
				return deny(c, 403, "limit_reached");
			if (error instanceof RangeError) return deny(c, 422, "invalid_fields");
			const code = (error as { code?: string }).code;
			if (code === "55P03" || code === "40P01")
				return deny(c, 409, "in_progress");
			if (code === "23505") return deny(c, 409, "duplicate");
			if (code?.startsWith("22") || code?.startsWith("23"))
				return deny(c, 422, "invalid_fields");
			throw error;
		}
	}
	app.on(["GET", "POST"], "/operations", async (c) => {
		const write = c.req.method === "POST";
		if (
			write &&
			(!c.req.header("Idempotency-Key") ||
				c.req.header("Content-Type")?.split(";")[0] !== "application/json")
		)
			return deny(c, 400, "invalid_request");
		try {
			const out = await service.operations(
				getCookie(c, cookie) ?? "",
				info(c),
				write ? await c.req.json().catch(() => null) : undefined,
			);
			if (!out) return deny(c, 403, "forbidden");
			c.header("X-Tenant-Id", out.tenant);
			return c.json(
				write ? out.data : { ...out.data, traffic: traffic.summary() },
			);
		} catch (e) {
			if (e instanceof Rejection) return deny(c, e.status, e.message);
			throw e;
		}
	});
	app.post("/reports", (c) =>
		crm(c, (ctx, key, body) =>
			reportProblem(ctx, key, body, `${release.version}-${release.commit}`),
		),
	);
	app.get("/lead-forms", (c) => crm(c, listForms));
	app.post("/lead-forms", (c) => crm(c, manage));
	app.get("/billing/offers", (c) => crm(c, (ctx) => offers(ctx)));
	app.get("/platform/roles", (c) =>
		crm(
			c,
			async () => ({ status: 200 as const, body: workspaceRoles() }),
			true,
		),
	);
	app.get("/platform/offers", (c) => crm(c, (ctx) => offers(ctx, true), true));
	app.get("/platform/members", (c) => {
		const cursor = new URL(c.req.url).searchParams.get("cursor") ?? undefined;
		if (cursor !== undefined && !uuid.safeParse(cursor).success)
			return deny(c, 400, "invalid_request");
		return crm(c, (ctx) => members(ctx, cursor ?? null), true);
	});
	app.post("/billing/checkout", (c) => crm(c, checkout));
	for (const command of ["pricing", "renewal", "approve", "role"])
		for (const path of command === "role"
			? ["/platform/role"]
			: command === "renewal"
				? ["/billing/renewal"]
				: [`/platform/${command}`, `/billing/${command}`])
			app.post(path, async (c) => {
				const body = await c.req.json().catch(() => null);
				if (
					!body ||
					typeof body !== "object" ||
					!("password" in body) ||
					typeof body.password !== "string" ||
					!(await service.confirm(
						getCookie(c, cookie) ?? "",
						body.password,
						info(c),
					))
				)
					return deny(c, 403, "password_required");
				return crm(
					c,
					command === "role"
						? (ctx, _key, input) =>
								setRole(ctx, getCookie(c, cookie) ?? "", input)
						: command === "pricing"
							? publish
							: command === "approve"
								? approve
								: renewal,
					command !== "renewal",
				);
			});
	app.get("/billing", (c) => crm(c, overview));
	app.get("/notifications", (c) => crm(c, inbox));
	app.post("/notifications/preferences", (c) => crm(c, preference));
	app.post("/notifications/:id/read", (c) =>
		crm(c, (ctx, key, body) => preference(ctx, key, body, c.req.param("id"))),
	);
	app.get("/transfers", (c) => crm(c, jobs));
	app.post("/imports", (c) =>
		crm(c, (ctx, key, body) => initiate(ctx, key, body, false)),
	);
	app.post("/exports", async (c) => {
		const data = download.safeParse(await c.req.json().catch(() => null));
		if (!data.success) return deny(c, 422, "invalid_fields");
		if (
			!(await service.confirm(
				getCookie(c, cookie) ?? "",
				data.data.password,
				info(c),
			))
		)
			return deny(c, 403, "password_required");
		return crm(c, (ctx, key, body) => initiate(ctx, key, body, true));
	});
	for (const action of ["validate", "apply", "cancel"])
		app.post(`/imports/:id/${action}`, (c) =>
			crm(c, (ctx, key, body) =>
				transition(ctx, key, c.req.param("id"), action, body),
			),
		);
	async function file(c: C, mode: string) {
		const id = c.req.param("id");
		if (!uuid.safeParse(id).success || !id)
			return deny(c, 400, "invalid_request");
		try {
			const result = await service.access(
				getCookie(c, cookie) ?? "",
				async (db, who) => {
					if (
						mode === "upload" &&
						["suspended", "cancelling"].includes(who.tenant_status ?? "")
					)
						throw new Rejection(403, "read_only");
					return accessFile(await context(db, who, c.get("id")), id, mode);
				},
				info(c),
			);
			if (!result?.page || !("object_key" in result.page))
				return deny(c, 401, "session_required");
			const f = result.page;
			c.header("X-Tenant-Id", result.who.tenant_id);
			if (mode === "upload") {
				const bytes = Buffer.from(await c.req.arrayBuffer());
				if (
					bytes.length !== Number(f.size_bytes) ||
					checksum(bytes) !== f.checksum_sha256
				)
					return deny(c, 422, "checksum_mismatch");
				await object("PUT", f.object_key, maxBytes, bytes);
				return c.json({ stored: true });
			}
			const workspace = f.kind === "workspace" && mode === "download";
			const bytes = await object(
				"GET",
				f.object_key,
				workspace ? 128 * 1024 * 1024 : maxBytes,
			);
			if (checksum(bytes) !== f.checksum_sha256)
				return deny(c, 503, "storage_unavailable");
			return c.body(new Uint8Array(bytes), 200, {
				"Content-Type": workspace
					? "application/json"
					: "text/csv;charset=utf-8",
				"Content-Disposition": workspace
					? 'attachment; filename="saleslib-workspace.json"'
					: `attachment; filename="${mode}.csv"`,
				"Cache-Control": "private, no-store",
			});
		} catch (e) {
			if (e instanceof Rejection) return deny(c, e.status, e.message);
			return deny(c, 503, "storage_unavailable");
		}
	}
	app.put("/imports/:id/upload", (c) => file(c, "upload"));
	app.get("/imports/:id/review", async (c) => {
		const id = c.req.param("id");
		if (!uuid.safeParse(id).success) return deny(c, 400, "invalid_request");
		try {
			const response = await service.access(
				getCookie(c, cookie) ?? "",
				async (db, who) =>
					validationReport(await context(db, who, c.get("id")), id),
				info(c),
			);
			if (!Array.isArray(response?.page))
				return deny(c, 401, "session_required");
			c.header("X-Tenant-Id", response.who.tenant_id);
			return c.body(
				csvLine(["Row", "Reason"]) +
					response.page
						.map((r) => csvLine([r.row_number, r.error_code]))
						.join(""),
				200,
				{
					"Content-Type": "text/csv;charset=utf-8",
					"Content-Disposition": 'attachment; filename="validation.csv"',
					"Cache-Control": "private, no-store",
				},
			);
		} catch (e) {
			if (e instanceof Rejection) return deny(c, e.status, e.message);
			throw e;
		}
	});
	app.get("/imports/:id/report", (c) => file(c, "report"));
	app.get("/exports/:id/download", (c) => file(c, "download"));
	for (const name of referenceNames) {
		app.get(`/${name}`, (c) => {
			const params = new URL(c.req.url).searchParams;
			const cursor = params.get("cursor") ?? undefined;
			if (
				params.getAll("cursor").length > 1 ||
				params.getAll("limit").length > 1 ||
				(cursor && !uuid.safeParse(cursor).success) ||
				!/^([1-9][0-9]?|1[0-9]{2}|200)$/.test(params.get("limit") ?? "50")
			)
				return deny(c, 400, "invalid_request");
			return crm(c, async (ctx) => ({
				status: 200,
				body: await reference(
					ctx,
					name,
					cursor,
					Number(params.get("limit") ?? 50),
				),
			}));
		});
	}
	app.post("/pipelines/samples", (c) =>
		crm(c, (ctx, key, body) =>
			Object.keys(body as object).length
				? Promise.reject(new Rejection(400, "invalid_request"))
				: samples(ctx, key),
		),
	);
	for (const n of resources) {
		app.get(`/${n}/:id/overview`, (c) =>
			crm(c, async (ctx) => ({
				status: 200,
				body: await details(ctx, n, c.req.param("id")),
			})),
		);
		const command = (c: C, a: Action, id?: string) => {
			if (id !== undefined && !uuid.safeParse(id).success)
				return deny(c, 400, "invalid_request");
			return crm(c, (ctx, key, body) => mutate(ctx, n, id, a, body, key));
		};
		app.post(`/${n}`, (c) => command(c, "create"));
		app.patch(`/${n}/:id`, (c) => command(c, "update", c.req.param("id")));
		app.delete(`/${n}/:id`, (c) => command(c, "delete", c.req.param("id")));
		for (const action of actions.slice(3))
			app.post(`/${n}/:id/${action}`, (c) =>
				command(c, action, c.req.param("id")),
			);
	}

	return app;
}
