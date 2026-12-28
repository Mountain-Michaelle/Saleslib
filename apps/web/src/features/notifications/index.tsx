import { events, notifications } from "@saleslib/contracts/v1/daily";
import { useState } from "react";
import { Link } from "react-router";
import { useDaily } from "../../shared/api-client/daily.ts";
import css from "../../shared/records/records.module.css";
import { Button, Input } from "../../shared/ui/index.tsx";

const labels = {
	"task.assigned": "Task assigned",
	"task.reminder": "Task due",
	"contact.assigned": "New lead assigned",
};
export default function Notifications() {
	const { result, submit } = useDaily("notifications", notifications, 30000);
	const [prefs, set] = useState(false),
		[busy, lock] = useState(false),
		[error, fail] = useState(false);
	const data = result.data;
	const [pending, changePending] = useState<Record<string, boolean>>({});
	async function change(path: string, body: object) {
		lock(true);
		fail(false);
		try {
			await submit(path, body);
			await result.refetch();
		} catch {
			fail(true);
		} finally {
			changePending({});
			lock(false);
		}
	}
	return (
		<section>
			<div className={css.title}>
				<h2>Notifications</h2>
				<Button
					className={css.secondary}
					aria-pressed={prefs}
					onClick={() => set(!prefs)}
				>
					{prefs ? "Back to inbox" : "Preferences"}
				</Button>
			</div>
			{(error || result.isError) && (
				<p role="alert">Couldn’t sync notifications. Please retry.</p>
			)}
			{!data ? (
				<p role="status">Loading…</p>
			) : prefs ? (
				<div className={css.list}>
					{events.map((event) => (
						<div className={css.line} key={event}>
							<strong>{labels[event]}</strong>
							<div className={css.tools}>
								{["in_app", "email"]
									.filter((c) => c !== "email" || event !== "task.assigned")
									.map((channel) => (
										<label htmlFor={event + channel} key={channel}>
											<Input
												id={event + channel}
												type="checkbox"
												aria-label={`${labels[event]} ${channel}`}
												disabled={busy}
												checked={
													pending[event + channel] ??
													data.preferences.find(
														(p) =>
															p.channel === channel && p.event_type === event,
													)?.enabled ??
													true
												}
												onChange={(e) => {
													changePending({
														[event + channel]: e.target.checked,
													});
													change("notifications/preferences", {
														channel,
														event,
														enabled: e.target.checked,
													});
												}}
											/>{" "}
											{channel === "email" ? "Email" : "In app"}
										</label>
									))}
							</div>
						</div>
					))}
				</div>
			) : data.items.length ? (
				<div className={css.list}>
					{data.items.map((item) => (
						<div key={item.id} className={css.line}>
							<Link
								className={css.text}
								to={`/${item.entity_type}s/${item.entity_id}`}
							>
								{labels[item.type]}
							</Link>
							<time>{new Date(item.created_at).toLocaleString()}</time>
							{!item.read_at && (
								<Button
									className={css.secondary}
									disabled={busy}
									onClick={() => change(`notifications/${item.id}/read`, {})}
								>
									Mark read
								</Button>
							)}
						</div>
					))}
				</div>
			) : (
				<p className={css.empty}>You’re all caught up.</p>
			)}
		</section>
	);
}
