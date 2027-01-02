import { Hono } from "hono";
import { html } from "hono/html";
import { landing } from "./landing.ts";

const contact = html`<a href="mailto:support@saleslip.com">support@saleslip.com</a>`;
const pages = {
	about: {
		title: "About Saleslib",
		heading: "Keep your sales team on the same page.",
		intro:
			"Saleslib is a customer relationship management (CRM) workspace for teams that need to track leads, manage deals and follow up with customers.",
		content: html`
 <div class="actions"><a class="cta" href="/signup">Create workspace</a><a href="/sign-in">Sign in →</a></div>
 <section><h2>From first contact to follow-up</h2>
 <p>Capture inquiries through lead forms or import contacts from a spreadsheet. Link people to companies, assign deals to teammates and track progress through the stages of your sales pipeline.</p>
 <p>Log conversations, schedule tasks and see which opportunities need attention. Workspace owners manage team access and can export their records.</p></section>
 <section><h2>How sign-in works</h2><p>Start with a verified email address. When enabled, Sign in with Google uses your name, verified email and Google account identifier to set up or find your Saleslib account. Google sign-in does not grant access to Gmail, Drive, Calendar or Google Contacts.</p>
 <p>Read <a href="/privacy#google">how we handle Google data</a> or contact ${contact}.</p></section>`,
	},
	privacy: {
		title: "Privacy Policy",
		heading: "Privacy Policy",
		intro:
			"This policy explains how Saleslib handles personal information when you visit our site, use a workspace or submit a lead form.",
		content: html`
 <section><h2>Who handles your data</h2>
 <p>Saleslib manages account, service, security and billing information. Your organization decides why and how to use the customer records in its workspace. We process those records on its behalf. If a business collected your details through a Saleslib form, contact that business about its use of your information.</p></section>
 <section id="google"><h2>Sign in with Google</h2>
 <p><strong>Access.</strong> If you choose Google sign-in, we request the openid, email and profile scopes. We check Google’s signed identity token, including your account identifier, email verification and, where relevant, Google Workspace domain. We use your name to prefill signup. We do not request access to your messages, contacts, calendar or files.</p>
 <p><strong>Use and storage.</strong> We store your Google account identifier and email in our account database to recognize you on future visits. The name you confirm is saved with your workspace profile. Linking an existing account requires your Saleslib password and any required multifactor verification. Encrypted browser cookies hold temporary sign-in details for up to ten minutes. We do not retain Google access or refresh tokens for ongoing API access.</p>
 <p><strong>Sharing.</strong> Our infrastructure providers process these details to host, protect and back up the service. Email providers receive your address to deliver account messages. Authorized workspace users may see your account email. We do not sell Google data, use it for advertising or use it to train general-purpose AI models.</p>
 <p>Saleslib’s use and transfer of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
 <p><strong>Disconnect or delete.</strong> Remove Saleslib from your <a href="https://myaccount.google.com/connections">Google account connections</a> to revoke permission. This leaves existing Saleslib records and sessions in place. Sign out of Saleslib and email ${contact} to request removal of the stored link, Google data or your account.</p></section>
 <section><h2>Other information we collect</h2>
 <p>We collect your name, work email, role, company size, industry, country or region, time zone, optional website, workspace name, CRM goals, preferences and authentication details. We store password hashes and encrypt authenticator secrets. We use these details to provision workspaces, manage access, personalize setup and recover accounts.</p>
 <p>Workspace data may include contacts, companies, deals, tasks, conversation notes, lead submissions, consent records and uploaded files. We use it to provide the CRM features you request, including reminders, reports, imports and exports.</p>
 <p>We process subscription and transaction references, support requests, device and network information such as IP addresses, and security and activity logs to provide support, process payments, diagnose errors and prevent misuse. Cookies and browser storage maintain sessions, protect sign-in and remember preferences.</p></section>
 <section><h2>Service providers and transfers</h2>
 <p>Our service providers include Render for hosting, Neon for database services, Cloudflare R2 for files and encrypted backups, Resend for email and Stripe for payment processing where enabled. Google handles authentication when you choose it. Information may be processed outside your country. We use safeguards required by applicable law for international transfers.</p>
 <p>We may disclose information when legally required or necessary to protect people, account security or legal rights. We limit access to the information needed for those purposes.</p></section>
 <section id="retention"><h2>Retention and deletion</h2>
 <p>We keep account and Google sign-in details while your account is active and as needed to complete verified deletion requests. Removing a member or hiding a CRM record does not erase the organization’s records. Workspace owners can export data before closure.</p>
 <p>After workspace offboarding starts, a recovery period of at least 30 days applies before scheduled permanent deletion. Legal holds may delay removal. Backup copies expire on their rotation schedule. A separate deletion ledger helps prevent deleted workspaces from returning after a restore. We may keep limited billing, security and legal records as required by law or to resolve disputes.</p></section>
 <section><h2>Your choices and rights</h2>
 <p>Depending on where you live, you may request access, correction, portability or deletion, object to or restrict processing, withdraw consent or complain to a data protection authority. Where applicable, we rely on providing the service under our agreement, consent, legal obligations and legitimate interests such as security.</p>
 <p>Write to ${contact} with your account email and workspace name. We may verify your identity or refer requests about customer records to the workspace owner. Never send passwords or recovery codes.</p>
 <p>We will publish changes here and notify affected users of material changes as required by law.</p></section>`,
	},
	"terms-of-service": {
		title: "Terms of Service",
		heading: "Terms of Service",
		intro:
			"These terms govern your use of Saleslib’s website and CRM. By creating an account or using the service, you agree to these terms.",
		content: html`
 <section><h2>Accounts and authority</h2><p>You must be legally able to enter this agreement. If you use Saleslib for an organization, you must have authority to accept these terms on its behalf. Provide accurate details, protect passwords and recovery codes, and report suspected unauthorized access to ${contact}.</p>
 <p>Workspace owners control access, roles and exports. Administrators may manage or revoke your access. Google sign-in is optional where available and remains subject to Google’s terms. Saleslib may require additional authentication.</p></section>
 <section><h2>Your records and responsibilities</h2><p>You and your organization retain your rights in the data you submit. You give Saleslib permission to host, process, transmit, back up and display that data as needed to operate and secure the service and follow your instructions.</p>
 <p>You are responsible for having a lawful basis to collect, import and use personal information, providing required notices, recording consent where needed and respecting opt-outs. Our <a href="/privacy">Privacy Policy</a> explains how we handle information.</p></section>
 <section><h2>Acceptable use</h2><p>Do not send spam, impersonate others, upload malicious or unlawful material, infringe intellectual property, access another workspace without permission, bypass security or usage limits, or interfere with the service. We may restrict access to address misuse, security threats or legal obligations.</p></section>
 <section><h2>Trials, billing and renewal</h2><p>Your selected plan determines available features, limits, prices, currency and billing interval. Review the terms shown before confirming a purchase. When a trial ends, access may be restricted unless you choose a paid plan.</p>
 <p>Recurring plans renew according to the checkout terms until cancelled. Workspace owners can cancel renewal in Billing before the next renewal. Access generally continues until the end of the paid period. Refunds follow the purchase terms and mandatory legal rights. Contact ${contact} about billing errors.</p></section>
 <section><h2>Closing a workspace</h2><p>Cancelling renewal and deleting a workspace are separate actions. Export records you need before closure. Contact ${contact} to request account or workspace deletion. We verify authority before acting. Our <a href="/privacy#retention">retention and deletion policy</a> explains the recovery period and backup handling.</p></section>
 <section><h2>Software and availability</h2><p>Saleslib and its licensors retain rights to the software, design and branding. You may use the service for your organization under these terms. Features may change and maintenance or third-party outages may interrupt access. The staging service is for evaluation. Use test records and keep independent copies.</p></section>
 <section><h2>Liability and applicable law</h2><p>To the extent permitted by law, the service is provided as available without warranties of uninterrupted or error-free operation. Saleslib is not liable for indirect or consequential losses to the extent permitted by law. Nothing here limits liability or rights that applicable law does not allow us to exclude.</p>
 <p>Users worldwide must comply with the laws that apply to them. Mandatory local protections remain in effect. Please contact ${contact} about disputes or questions.</p></section>
 <section><h2>Changes to these terms</h2><p>We will publish updates here and give notice of material changes where required. If you disagree with updated terms, stop using the service and contact us about closing your account.</p></section>`,
	},
};
export function publicSite() {
	const app = new Hono();
	app.get("/", (c) => c.html(landing()));
	app.get("/terms", (c) => c.redirect("/terms-of-service", 308));
	for (const [path, page] of Object.entries(pages)) {
		app.get(`/${path}`, (c) =>
			c.html(html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${`${page.title} | Saleslib`}</title><meta name="description" content="${page.intro}"><link rel="icon" href="/mark.svg"><link rel="stylesheet" href="/site.css"></head>
 <body><header><a class="brand" href="/"><img src="/mark.svg" width="26" height="26" alt="">Saleslib</a><a href="/sign-in">Sign in →</a></header>
 <main><div class="kicker">${path === "about" ? "Sales CRM" : "Effective December 31, 2026"}</div><h1>${page.heading}</h1><p class="intro">${page.intro}</p>${page.content}</main>
 <footer><nav aria-label="Saleslib"><a href="/about">About Saleslib</a><a href="/privacy">Privacy Policy</a><a href="/terms-of-service">Terms of Service</a></nav></footer></body></html>`),
		);
	}
	return app;
}
