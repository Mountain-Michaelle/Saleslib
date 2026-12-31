import { createMiddleware } from "hono/factory";

export function adminHost(env: NodeJS.ProcessEnv) {
	const host = env.ADMIN_HOST?.toLowerCase();
	if (
		host !== undefined &&
		(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ||
			!env.ALLOWED_ORIGINS?.split(",").includes(`https://${host}`))
	)
		throw Error(
			"ADMIN_HOST must be a DNS hostname with its exact HTTPS origin in ALLOWED_ORIGINS",
		);
	if (!host && env.APP_ENV === "production")
		throw Error("ADMIN_HOST is required in production");
	return host;
}
export function hostGuard(host: string | undefined) {
	return createMiddleware(async (c, next) => {
		const path = c.req.path;
		const admin = host && c.req.header("host")?.toLowerCase() === host;
		if (host) {
			if (path === "/admin" || path.startsWith("/admin/")) return c.notFound();
			if (admin) {
				if (
					!/^\/(?:$|assets\/|mark\.svg$|health$|ready$|api\/v1\/(?:sessions(?:\/current)?|operations|platform\/[a-z-]+|audit-events|billing\/(?:approve|pricing))$)/.test(
						path,
					)
				)
					return c.notFound();
				const origin = c.req.header("Origin");
				if (origin && origin !== `https://${host}`) return c.notFound();
			} else if (
				/^\/api\/v1\/(?:operations|platform(?:\/|$)|billing\/(?:approve|pricing))/.test(
					path,
				)
			)
				return c.notFound();
		}
		await next();
	});
}
