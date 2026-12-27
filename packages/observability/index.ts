export function logRequest(id: string, status: number, ms: number) {
	console.log(JSON.stringify({ id, status, ms }));
}
export function logFailure(id: string, error: Error) {
	console.error(JSON.stringify({ id, error: error.name }));
}
