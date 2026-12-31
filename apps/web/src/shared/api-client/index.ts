import { contact, contactPage } from "@saleslib/contracts/v1/contacts";
import {
	auditPage,
	challenge,
	credentials,
	failure,
	session,
} from "@saleslib/contracts/v1/identity";

import manifest from "../../../package.json" with { type: "json" };
export class ApiError extends Error {
	readonly status: number;
	readonly requestId: string;
	readonly retryAfter: number | null;
	constructor(response: Response, body: unknown) {
		const { error } = failure.parse(body);
		super(error.code);
		this.requestId = error.request_id;
		this.status = response.status;
		this.retryAfter = response.headers.has("Retry-After")
			? Number(response.headers.get("Retry-After"))
			: null;
	}
}
export async function request(
	path: string,
	init: RequestInit,
	expectedTenant?: string,
) {
	const headers = new Headers(init.headers);
	headers.set("X-Client-Version", manifest.version);
	const response = await fetch(`/api/v1/${path}`, {
		...init,
		headers,
		credentials: "same-origin",
		cache: "no-store",
		redirect: "error",
	});
	const tenant = response.headers.get("X-Tenant-Id");
	if (
		expectedTenant !== undefined &&
		(response.ok || tenant !== null) &&
		tenant !== expectedTenant
	)
		throw Error("tenant_mismatch");
	const data = response.status === 204 ? null : await response.json();
	if (!response.ok) {
		const error = new ApiError(response, data);
		if (error.message === "client_outdated")
			window.dispatchEvent(new Event("saleslib:update"));
		if (expectedTenant && path !== "reports" && response.status !== 401)
			window.dispatchEvent(
				new CustomEvent("saleslib:failure", {
					detail: {
						request_id: error.requestId,
						screen: location.pathname.split("/")[1] || "home",
					},
				}),
			);
		throw error;
	}
	return { tenant, data };
}
export class FactorStep extends Error {
	step: ReturnType<typeof challenge.parse>;
	constructor(data: unknown) {
		super("factor_required");
		this.step = challenge.parse(data);
	}
}
async function sessionRequest(path: string, init: RequestInit) {
	const { data, tenant } = await request(path, init);
	if (data?.challenge) throw new FactorStep(data);
	const current = session.parse(data);
	if (current.tenant_id !== tenant) throw Error("tenant_mismatch");
	return current;
}
export function signIn(
	input: {
		email: string;
		password?: string;
		google?: "login" | "link";
		code?: string;
		regenerate?: boolean;
	},
	key = crypto.randomUUID(),
	signal?: AbortSignal,
) {
	return sessionRequest("sessions", {
		method: "POST",
		signal,
		headers: {
			"X-CSRF": "1",
			"Content-Type": "application/json",
			"Idempotency-Key": key,
		},
		body: JSON.stringify(credentials.parse(input)),
	});
}
export function currentSession(signal?: AbortSignal) {
	return sessionRequest("sessions/current", { signal });
}
export async function signOut(tenant: string) {
	const { data } = await request(
		"sessions/current",
		{ method: "DELETE", headers: { "X-CSRF": "1" } },
		tenant,
	);
	if (data !== null) throw Error("unexpected_response");
}
export async function readAudit(
	tenant: string,
	cursor?: string,
	signal?: AbortSignal,
) {
	const { data } = await request(
		`audit-events${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
		{ signal },
		tenant,
	);
	return auditPage.parse(data);
}

export async function readContacts(
	tenant: string,
	cursor: string | undefined,
	signal: AbortSignal,
	status?: string,
	q?: string,
) {
	const params = new URLSearchParams();
	if (cursor) params.set("cursor", cursor);
	if (q) params.set("q", q);
	if (status) params.set("lifecycle_status", status);
	const { data } = await request(
		`contacts${params.size ? `?${params.toString()}` : ""}`,
		{ signal },
		tenant,
	);
	return contactPage.parse(data);
}
export async function readContact(
	tenant: string,
	id: string,
	signal: AbortSignal,
) {
	const { data } = await request(
		`contacts/${encodeURIComponent(id)}`,
		{ signal },
		tenant,
	);
	const row = contact.parse(data);
	if (row.id !== id) throw Error("contact_mismatch");
	return row;
}
