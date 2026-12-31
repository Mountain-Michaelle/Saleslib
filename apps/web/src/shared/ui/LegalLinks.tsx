export function LegalLinks() {
	return (
		<nav
			aria-label="Saleslib policies"
			className="flex flex-wrap gap-4 justify-center mt-6 text-sm text-[var(--muted)]"
		>
			<a href="/" className="underline">
				Home
			</a>
			<a href="/privacy" className="underline">
				Privacy Policy
			</a>
			<a href="/terms-of-service" className="underline">
				Terms of Service
			</a>
		</nav>
	);
}
