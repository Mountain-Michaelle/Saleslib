import assert from "node:assert/strict";
import type { Page } from "@playwright/test";
export async function onboard(page: Page, email: string) {
	await page.getByLabel("Full name").fill("Alex Morgan");
	await page.getByLabel("Work email").fill(email);
	const next = page.getByRole("button", { name: "Continue", exact: true });
	await next.click();
	await page.getByLabel("Workspace name").fill("Commercial");
	await page.getByLabel("Company size").selectOption("11–100");
	await page.getByLabel("Job title").fill("Sales director");
	await next.click();
	await page.getByRole("button", { name: "Back" }).click();
	assert.equal(
		await page.getByLabel("Workspace name").inputValue(),
		"Commercial",
	);
	await next.click();
	await page
		.getByLabel("Primary CRM goal")
		.selectOption("Track sales opportunities");
	await page.getByText("Send verification link").click();
	await page.getByText("Check your inbox").waitFor();
}
