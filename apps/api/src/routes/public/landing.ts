import { trialDays } from "@saleslib/core/identity";
import { html } from "hono/html";

const sample = [
	["Northline Studio", "Discovery", "$8,400", "Book a demo", "AM"],
	["Orbit Labs", "Proposal", "$12,000", "Send proposal", "JT"],
	["Forma Design", "Negotiation", "$6,500", "Review contract", "SK"],
	["Cove Collective", "Proposal", "$4,800", "Call Priya", "AM"],
];

function preview() {
	return html`<figure id="preview" aria-label="Example sales pipeline">
 <div class="window"><div class="rail" aria-hidden="true">
 <img src="/mark.svg" alt="" width="26" height="26">
 <svg width="22" height="184" viewBox="0 0 22 184" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
 <path d="M3 4h6v6H3zM13 4h6v6h-6zM3 14h6v6H3zM13 14h6v6h-6z"/>
 <circle cx="11" cy="53" r="4"/><path d="M3 66q1-11 16 0"/>
 <path stroke="var(--accent)" d="M2 99h18v13H2zM8 99v-4h6v4m-12 5q9 4 18 0m-9 0v4"/>
 <path d="M3 144h16v16H3zM7 152l3 3 6-7"/></svg></div>
 <div class="dashboard">
 <div class="bar"><span>Workspace　/　<b>Deals</b></span><small>Example workspace</small></div>
 <div class="stats"><div>Open pipeline<strong>$31,700</strong></div><div>Active deals<strong>4</strong></div><div>Next steps<strong>4</strong></div>
 <svg viewBox="0 0 230 68" aria-hidden="true"><defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="#ff3789" stop-opacity=".32"/><stop offset="1" stop-color="#ff3789" stop-opacity="0"/></linearGradient></defs>
 <path fill="url(#fill)" d="M2 54L34 42 51 48 90 25 120 33 158 14 180 21 222 6V68H2Z"/>
 <path class="trend" pathLength="1" fill="none" stroke="#ff3789" stroke-width="3" d="M2 54L34 42 51 48 90 25 120 33 158 14 180 21 222 6"/><circle cx="222" cy="6" r="5" fill="#ff3789"/></svg></div>
 <table><thead><tr><th>Company</th><th>Stage</th><th>Value</th><th>Next task</th><th>Owner</th></tr></thead>
 <tbody>${sample.map(([name, stage, value, task, initials]) => html`<tr><th scope="row"><span class="logo">${name[0]}</span>${name}</th><td><span class="pill">${stage}</span></td><td>${value}</td><td>${task}</td><td><span class="owner">${initials}</span></td></tr>`)}</tbody></table>
 </div></div></figure>`;
}
export function landing() {
	const days = trialDays();
	const trial = html`<a class="cta" href="/signup">Start your ${days}-day free trial <span aria-hidden="true">→</span></a>`;
	const brand = html`<a class="brand" href="/"><img src="/mark.svg" width="28" height="28" alt="">Saleslib</a>`;
	return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta name="google-site-verification" content="QEEPHa_JLUa_lWfOI8gZl-DlGLjU84plSMZBDapxtPg" />
 <title>Saleslib | Sales CRM for teams</title><meta name="description" content="Track deals, manage contacts and plan your next follow-up with Saleslib CRM. Start a ${days}-day free trial.">
 <link rel="icon" href="/mark.svg"><link rel="stylesheet" href="/site.css"><link rel="stylesheet" href="/landing.css"></head>
 <body class="home"><header>${brand}<nav aria-label="Main"><a href="#features">Features</a><a href="/about">About</a><a href="#questions">FAQ</a></nav>
 <div class="account"><a href="/sign-in">Sign in</a><a href="/signup" class="cta">Start free trial</a></div></header>
 <main><div class="hero">
 <div class="eyebrow">Sales CRM for teams</div>
 <h1>Every deal.<br> A clear <em>next step.</em></h1>
 <p>Bring contacts, deals and follow-ups together in Saleslib. See who owns each opportunity and what needs to happen next.</p>
 ${trial}<small>No credit card required</small></div>
 <div class="stage"><svg class="waves" viewBox="0 0 1440 520" preserveAspectRatio="none" aria-hidden="true">
 ${Array.from({ length: 22 }, (_, i) => html`<path d="M-5 ${26 + i * 11} C240 ${40 + i * 18} 290 500 715 340 S1200 ${420 - i * 15} 1445 ${2 + i * 10}"/>`)}
 </svg>${preview()}</div>
 <section id="features"><div class="eyebrow">How it works</div><h2>From first hello to signed deal.</h2>
 <ol class="steps"><li><strong>Capture new leads</strong>Import contacts or collect inquiries with a lead form. Keep each conversation with the right company.</li>
 <li><strong>Organize your pipeline</strong>Set up stages that match how you sell. Assign each deal to a teammate and track its value.</li>
 <li><strong>Follow up on time</strong>Turn a promise into a task. Set a due date and get a reminder when it’s time to reach out.</li></ol></section>
 <section id="questions"><h2>Questions before you start?</h2>
 <details><summary>How does the free trial work?</summary><p>Verify your email and activate a workspace to start your ${days}-day trial. You can choose a paid plan in Billing. Signing up alone won’t charge you.</p></details>
 <details><summary>Can I bring my existing contacts?</summary><p>Yes. Import a CSV file, match your columns to contact fields and review the results in your workspace.</p></details>
 <details><summary>How does Google sign-in work?</summary><p>When enabled, Google sign-in uses your name, verified email and account identifier to set up or find your account. Read <a href="/privacy#google">how Saleslib handles Google data</a>.</p></details></section>
 <section class="closing"><h2>Ready to make your first move?</h2>${trial}</section></main>
 <footer><div>${brand}<nav aria-label="Saleslib"><a href="/about">About</a><a href="/privacy">Privacy Policy</a><a href="/terms-of-service">Terms of Service</a><a href="/workspace">Open workspace →</a></nav></div></footer></body></html>`;
}
