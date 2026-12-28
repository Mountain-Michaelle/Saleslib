import { definition, formsList } from "@saleslib/contracts/v1/leads";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, request } from "../../shared/api-client/index.ts";
import { Button, Field, Select } from "../../shared/ui/index.tsx";
import { embed } from "../../shared/ui/lead-form.ts";

type Form = ReturnType<typeof formsList.parse>["items"][number];
export default function LeadForms({
	tenant,
	member,
}: {
	tenant: string;
	member: string;
}) {
	const { data, error, refetch } = useQuery({
		queryKey: [tenant, member, "lead-forms"],
		queryFn: async () =>
			formsList.parse((await request("lead-forms", {}, tenant)).data),
	});
	const [edit, setEdit] = useState<Form | "new" | null>(null),
		[busy, setBusy] = useState(false),
		[problem, say] = useState(""),
		[confirm, ask] = useState("");
	if (error) return <p role="alert">Lead forms are unavailable.</p>;
	if (!data) return <p role="status">Loading forms…</p>;
	const row = edit && edit !== "new" ? edit : null;
	async function save(body: object) {
		setBusy(true);
		say("");
		try {
			await request(
				"lead-forms",
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"X-CSRF": "1",
						"Idempotency-Key": crypto.randomUUID(),
					},
					body: JSON.stringify(body),
				},
				tenant,
			);
			setEdit(null);
			ask("");
			await refetch();
		} catch (e) {
			say(
				e instanceof ApiError && e.status === 403
					? "Check your access and active form limit."
					: "Check the settings and refresh before retrying.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<section className="max-w-3xl mx-auto grid gap-5 py-8">
			<div className="flex items-center justify-between gap-3">
				<h2 className="font-semibold text-2xl">Lead forms</h2>
				{!edit && <Button onClick={() => setEdit("new")}>New form</Button>}
			</div>
			{problem && <p role="alert">{problem}</p>}
			{edit ? (
				<form
					className="grid gap-4 rounded-xl border p-5"
					onSubmit={(e) => {
						e.preventDefault();
						const raw = Object.fromEntries(new FormData(e.currentTarget));
						const parsed = definition.safeParse({
							...raw,
							allowed_origins: String(raw.allowed_origins)
								.split(",")
								.map((s) => s.trim().replace(/\/$/, "")),
						});
						if (!parsed.success) {
							say(
								"Enter valid HTTPS origins without paths, and complete every field.",
							);
							return;
						}
						void save(
							row
								? {
										action: "edit",
										id: row.id,
										version: row.version,
										fields: parsed.data,
									}
								: parsed.data,
						);
					}}
				>
					<Field
						id="name"
						name="name"
						label="Form name"
						required
						maxLength={100}
						defaultValue={row?.name}
					/>
					<Field
						id="sites"
						name="allowed_origins"
						label="Allowed sites (comma-separated HTTPS origins)"
						required
						placeholder="https://example.com"
						defaultValue={row?.allowed_origins.join(", ")}
					/>
					<p>Assign new contacts to</p>
					<Select
						name="default_owner_id"
						label="Default owner"
						required
						defaultValue={row?.default_owner_id ?? member}
						className="border rounded-md p-3 bg-inherit"
					>
						{data.members.map((m) => (
							<option key={m.id} value={m.id}>
								{m.email}
							</option>
						))}
					</Select>
					<p>Lead source</p>
					<Select
						name="default_source_id"
						label="Lead source"
						required
						defaultValue={row?.default_source_id}
						className="border rounded-md p-3 bg-inherit"
					>
						{data.sources.map((s) => (
							<option key={s.id} value={s.id}>
								{s.name}
							</option>
						))}
					</Select>
					<Field
						label="Consent statement"
						name="consent_text"
						id="consent"
						required
						maxLength={500}
						defaultValue={row?.consent_text}
					/>
					<p className="text-sm">
						Update your website embed after changing consent wording or rotating
						the key.
					</p>
					<div className="flex gap-3">
						<Button type="submit" disabled={busy}>
							Save form
						</Button>
						<Button
							onClick={() => {
								setEdit(null);
								say("");
							}}
						>
							Cancel
						</Button>
					</div>
				</form>
			) : !data.items.length ? (
				<p>
					Create a form to capture leads from your website and assign them to
					your team.
				</p>
			) : (
				data.items.map((item) => (
					<article
						className="rounded-xl border p-5 grid gap-3 min-w-0"
						key={item.id}
					>
						<h3 className="font-semibold">
							{item.name} · {item.is_active ? "Active" : "Disabled"}
						</h3>
						<p className="text-sm break-all">
							{item.allowed_origins.join(", ")}
						</p>
						<div className="flex flex-wrap gap-2">
							<Button disabled={busy} onClick={() => setEdit(item)}>
								Edit
							</Button>
							<Button
								disabled={busy}
								onClick={() =>
									save({
										action: item.is_active ? "disable" : "enable",
										id: item.id,
										version: item.version,
									})
								}
							>
								{item.is_active ? "Disable" : "Enable"}
							</Button>
							<Button disabled={busy} onClick={() => ask(item.id)}>
								Rotate key
							</Button>
						</div>
						{confirm === item.id && (
							<div className="grid gap-2">
								<p>The current embed will stop working immediately.</p>
								<div className="flex gap-2">
									<Button
										onClick={() =>
											save({
												action: "rotate",
												id: item.id,
												version: item.version,
											})
										}
									>
										Replace key
									</Button>
									<Button onClick={() => ask("")}>Keep key</Button>
								</div>
							</div>
						)}
						{item.is_active && (
							<details className="min-w-0">
								<summary className="cursor-pointer">Website embed</summary>
								<pre className="max-h-64 overflow-auto text-xs my-3 border rounded-lg p-3">
									{embed(item)}
								</pre>
								<Button
									onClick={async () => {
										try {
											await navigator.clipboard.writeText(embed(item));
											say("Embed copied.");
										} catch {
											say("Select the embed and copy it manually.");
										}
									}}
								>
									Copy embed
								</Button>
							</details>
						)}
					</article>
				))
			)}
		</section>
	);
}
