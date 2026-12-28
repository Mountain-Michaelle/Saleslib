import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { readContact, readContacts } from "../../../shared/api-client/index.ts";
import { listPolicy } from "../../../shared/query/cache-policy.ts";
import { contactKey, contactsKey } from "../../../shared/query/query-keys.ts";
export type Scope = { user: string; tenant: string; role: string };
export const listOptions = (
	{ user, tenant, role }: Scope,
	cursor?: string,
	status?: string,
	q?: string,
) =>
	infiniteQueryOptions({
		...listPolicy,
		initialPageParam: cursor,
		queryKey: contactsKey(user, tenant, role, cursor, status, q),
		queryFn: ({ signal, pageParam }) =>
			readContacts(tenant, pageParam, signal, status, q),
		getNextPageParam: (last) => last.next_cursor ?? undefined,
	});
export const detailOptions = ({ user, tenant, role }: Scope, id: string) =>
	queryOptions({
		queryKey: contactKey(user, tenant, role, id),
		queryFn: ({ signal }) => readContact(tenant, id, signal),
		gcTime: 60000,
	});
