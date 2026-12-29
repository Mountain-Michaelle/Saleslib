import { Rejection } from "@saleslib/core/crm";

const messages: Record<string, string> = {
	mfa_enrolled: "An authenticator was added to your Saleslib account",
	mfa_recovery: "A Saleslib recovery code was used",
	mfa_regenerated: "Your Saleslib recovery codes were replaced",
	password_reset: "Your Saleslib password was changed",
	"auth.reset": "Reset your Saleslib password",
	"auth.verify": "Verify your Saleslib email",
	"task.reminder": "Your task is due",
	"contact.assigned": "A new lead was assigned to you",
};
type Sender = (
	to: string,
	event: string,
	key: string,
	link?: string,
) => Promise<void>;
export function provider(
	env: NodeJS.ProcessEnv,
	post: typeof fetch = fetch,
): Sender | undefined {
	if (!env.EMAIL_PROVIDER || env.EMAIL_PROVIDER === "disabled") return;
	const from = env.EMAIL_FROM,
		token = env.RESEND_API_KEY ?? env.EMAIL_API_KEY;
	if (env.EMAIL_PROVIDER !== "resend" || !from || !token)
		throw Error("Email configuration incomplete");
	return async (to, event, key, link) => {
		const claim =
			event === "auth.verify" && link
				? new URL(link).searchParams.get("claim")
				: null;
		const first = claim === "first",
			member = claim === "member";
		const subject = first
			? "Claim your Saleslib administrator account"
			: member
				? "Your Saleslib workspace invitation"
				: messages[event];
		const action = first
			? "Claim administrator access within 24 hours using your setup password"
			: member
				? "Accept your workspace invitation within 24 hours"
				: event === "auth.reset"
					? "Reset your password within 30 minutes"
					: "Finish creating your Saleslib workspace within 30 minutes";
		if (!subject) throw new Rejection(422, "unknown_template");
		const response = await post("https://api.resend.com/emails", {
			method: "POST",
			redirect: "error",
			signal: AbortSignal.timeout(10000),
			headers: {
				Authorization: `Bearer ${token}`,
				"Idempotency-Key": key,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				from,
				to: [to],
				subject,
				text: link
					? `${action}.\n\n${link}\n\nIf you did not request this, ignore this email.`
					: `${subject}. Sign in to Saleslib to review it.`,
			}),
		});
		if (response.ok) return;
		if ([400, 403, 422].includes(response.status))
			throw new Rejection(422, "email_rejected");
		throw Error("Email provider unavailable");
	};
}
