import {
	type Action,
	overview,
	type Resource,
	receipt,
	references,
} from "@saleslib/contracts/v1/crm";
import { dealPage } from "@saleslib/contracts/v1/deals";
import { useQuery } from "@tanstack/react-query";
import { useTenant } from "../../app/contexts/tenant/index.tsx";
import { request } from "../api-client/index.ts";
import { recordKey } from "../query/query-keys.ts";
import { ui } from "./messages.ts";
export type Row = Record<string, string | number | boolean | null>;
export type Editor = {
	name: Resource;
	action: Action | "samples";
	row?: Row;
	initial?: Row;
};
export function nameOf(row: Row) {
	return String(
		row.title ||
			row.name ||
			[row.first_name, row.last_name].filter(Boolean).join(" ") ||
			row.email ||
			row.phone_e164 ||
			row.whatsapp_e164 ||
			row.subject ||
			row.type ||
			row.locale ||
			ui.unavailable,
	);
}
export function useData(path: string, enabled = true) {
	const session = useTenant();
	const tenant = session?.tenant_id ?? "";
	return useQuery({
		queryKey: recordKey(
			session?.user_id ?? "",
			tenant,
			session?.role ?? "",
			path,
		),
		enabled: enabled && !!session,
		queryFn: async ({ signal }) => {
			const { data } = await request(path, { signal }, tenant);
			if (path.split("?")[0] === "deals") {
				const result = dealPage.parse(data);
				return {
					items: result.items.map(
						({ amount, ...r }): Row => ({ ...r, ...amount }),
					),
					next_cursor: result.next_cursor,
				};
			}
			return references.parse(data);
		},
		staleTime: 5000,
		gcTime: 60000,
	});
}
export function useDetail(name: Resource, id: string) {
	const session = useTenant(),
		tenant = session?.tenant_id ?? "",
		path = `${name}/${id}/overview`;
	return useQuery({
		queryKey: recordKey(
			session?.user_id ?? "",
			tenant,
			session?.role ?? "",
			path,
		),
		enabled: !!session && !!id,
		queryFn: async ({ signal }) =>
			overview.parse((await request(path, { signal }, tenant)).data),
	});
}
export async function submit(
	tenant: string,
	{ name, action, row }: Editor,
	body: Record<string, unknown>,
	key: string,
) {
	const method =
		action === "update" ? "PATCH" : action === "delete" ? "DELETE" : "POST";
	const path =
		action === "create"
			? name
			: action === "samples"
				? "pipelines/samples"
				: `${name}/${row?.id}${method === "POST" ? `/${action}` : ""}`;
	const res = await request(
		path,
		{
			method,
			headers: {
				"Content-Type": "application/json",
				"X-CSRF": "1",
				"Idempotency-Key": key,
			},
			body: JSON.stringify(body),
		},
		tenant,
	);
	return receipt.parse(res.data);
}
