import assert from "node:assert/strict";
import type { Browser } from "@playwright/test";
export async function checkPublicSite(browser: Browser, base: string) {
	const context = await browser.newContext({
		javaScriptEnabled: false,
		viewport: { width: 360, height: 800 },
		colorScheme: "dark",
	});
	try {
		const page = await context.newPage();
		page.setDefaultTimeout(5000);
		for (const [path, title] of [
			["", "Saleslib | Sales CRM"],
			["about", "About Saleslib"],
			["privacy", "Privacy Policy"],
			["terms-of-service", "Terms of Service"],
		]) {
			const response = await page.goto(`${base}/${path}`);
			assert.equal(response?.status(), 200);
			assert.equal(page.url(), `${base}/${path}`);
			assert.ok((await page.title()).includes(title));
			assert.ok((await page.locator("main").innerText()).includes("Saleslib"));
			assert.equal(await page.locator("script").count(), 0);
			for (const link of ["privacy", "terms-of-service"])
				assert.equal(
					await page.locator(`footer a[href="/${link}"]`).count(),
					1,
				);
			if (!path) {
				assert.equal(
					await page
						.locator('head meta[name="google-site-verification"]')
						.getAttribute("content"),
					"QEEPHa_JLUa_lWfOI8gZl-DlGLjU84plSMZBDapxtPg",
				);
				assert.equal(
					await page
						.getByRole("link", { name: "Start your 7-day free trial" })
						.count(),
					2,
				);
				assert.equal(
					await page.locator("header a[href='/sign-in']").count(),
					1,
				);
			}
			if (path === "privacy")
				assert.match(await page.locator("#google").innerText(), /Limited Use/);
			assert.equal(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
				true,
			);
		}
		const old = await page.request.get(`${base}/terms`, { maxRedirects: 0 });
		assert.equal(old.status(), 308);
		assert.equal(old.headers().location, "/terms-of-service");
		assert.deepEqual(await context.cookies(), []);
	} finally {
		await context.close();
	}
}
