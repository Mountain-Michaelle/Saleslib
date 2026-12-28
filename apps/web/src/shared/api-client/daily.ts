import { receipt } from "@saleslib/contracts/v1/crm";
import { useQuery } from "@tanstack/react-query";
import { useTenant } from "../../app/contexts/tenant/index.tsx";
import { recordKey } from "../query/query-keys.ts";
import { request } from "./index.ts";
export function useDaily<T>(
	path: string,
	schema: { parse: (v: unknown) => T },
	interval: number,
) {
	const session = useTenant(),
		tenant = session?.tenant_id ?? "";
	const result = useQuery({
		queryKey: recordKey(
			session?.user_id ?? "",
			tenant,
			session?.role ?? "",
			path,
		),
		enabled: !!tenant,
		queryFn: async ({ signal }) =>
			schema.parse((await request(path, { signal }, tenant)).data),
		refetchInterval: interval,
	});
	async function submit(
		url: string,
		body: object,
		key: string = crypto.randomUUID(),
	) {
		const result = await request(
			url,
			{
				method: "POST",
				headers: {
					"X-CSRF": "1",
					"Content-Type": "application/json",
					"Idempotency-Key": key,
				},
				body: JSON.stringify(body),
			},
			tenant,
		);
		return receipt.parse(result.data);
	}
	return { result, submit, tenant };
}
export function uploadFile(tenant: string, id: string, file: File) {
	return request(
		`imports/${id}/upload`,
		{
			method: "PUT",
			headers: { "X-CSRF": "1", "Content-Type": "text/csv" },
			body: file,
		},
		tenant,
	);
}
