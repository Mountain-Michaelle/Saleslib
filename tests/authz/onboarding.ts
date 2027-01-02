import assert from "node:assert/strict";
import type { Page } from "@playwright/test";
export async function beginSignup(page: Page, email: string) {
	await page
		.getByRole("button", { name: "Continue with email", exact: true })
		.waitFor();
	await page.getByLabel("Work email").fill(email);
	assert.equal(await page.getByLabel("Workspace name").count(), 0);
}
export async function onboard(page: Page, email: string) {
	await beginSignup(page, email);
	await page
		.getByRole("button", { name: "Continue with email", exact: true })
		.click();
	await page.getByText("Check your inbox").waitFor();
}
export async function profile(page: Page, email: string) {
	await page.getByLabel("Full name").waitFor();
	assert.equal(await page.getByLabel("Work email").inputValue(), email);
	assert.equal(await page.getByLabel("Work email").isEditable(), false);
	await page.getByLabel("Full name").fill("Alex Morgan");
	await page.getByLabel("Job title").fill("Sales director");
	const next = page.getByRole("button", { name: "Continue", exact: true });
	await next.click();
	await page.getByLabel("Workspace name").fill("Commercial");
	await page.getByLabel("Company size").selectOption("11–50");
	await page.getByLabel("Industry").selectOption("Technology");
	await page.getByLabel("Country or region").fill("Nigeria");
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
}
