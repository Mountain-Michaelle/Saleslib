import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "../api-client/index.ts";
export const queries = new QueryClient({
	defaultOptions: {
		queries: {
			retry: (count, error) =>
				count < 1 && (!(error instanceof ApiError) || error.status >= 500),
			refetchOnReconnect: true,
		},
		mutations: { retry: false },
	},
});
