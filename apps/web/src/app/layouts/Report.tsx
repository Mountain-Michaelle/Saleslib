import { useEffect, useState } from "react";
import { request } from "../../shared/api-client/index.ts";
import { Button, Field } from "../../shared/ui/index.tsx";
export default function Report({ tenant }: { tenant: string }) {
	const [incident, update] = useState<{ screen: string; request_id: string }>();
	const [open, toggle] = useState(false),
		[busy, set] = useState(false),
		[message, say] = useState("");
	useEffect(() => {
		function failed(event: Event) {
			const { request_id, screen } = (event as CustomEvent).detail;
			update({ request_id, screen });
			say("");
		}
		window.addEventListener("saleslib:failure", failed);
		return () => window.removeEventListener("saleslib:failure", failed);
	}, []);
	return (
		<aside className="mt-8 pt-4 border-t text-sm grid gap-3">
			<div className="flex flex-wrap items-center gap-4">
				<a href="/status" className="underline">
					Service status
				</a>
				{incident && (
					<span>
						Request {incident.request_id.slice(0, 8)} · {incident.screen}
					</span>
				)}
				<Button
					onClick={() => {
						toggle(!open);
						say("");
					}}
				>
					{open ? "Cancel report" : "Report a problem"}
				</Button>
			</div>
			{open && (
				<form
					className="grid gap-3 max-w-xl"
					onSubmit={async (e) => {
						e.preventDefault();
						const form = e.currentTarget;
						const note = new FormData(form).get("note");
						set(true);
						try {
							const { data } = await request(
								"reports",
								{
									method: "POST",
									headers: {
										"Content-Type": "application/json",
										"Idempotency-Key": crypto.randomUUID(),
										"X-CSRF": "1",
									},
									body: JSON.stringify({
										screen: location.pathname.split("/")[1] || "home",
										...incident,
										note,
										consent: true,
									}),
								},
								tenant,
							);
							say(`Report saved. Reference ${data.id.slice(0, 8)}`);
							toggle(false);
							update(undefined);
						} catch {
							say(
								"Unable to save this report. Keep the request ID and retry later.",
							);
						} finally {
							set(false);
						}
					}}
				>
					<Field
						id="note"
						label="What happened?"
						name="note"
						type="text"
						minLength={5}
						maxLength={1000}
						required
					/>
					<p>
						Leave out passwords and personal or customer details. Your note is
						kept for 30 days.
					</p>
					<Field
						type="checkbox"
						name="consent"
						label="Include my note, screen, request ID and app version for troubleshooting"
						required
						id="agree"
					/>
					<Button type="submit" disabled={busy}>
						Submit report
					</Button>
				</form>
			)}
			{message && <p role="status">{message}</p>}
		</aside>
	);
}
