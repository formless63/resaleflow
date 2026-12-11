import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

const mailpit = process.env.RESALEFLOW_FIXTURE_MAILPIT;

test("stock media registration, human rights review and machine discovery", async ({ page, request, baseURL }) => {
	test.skip(!mailpit || !baseURL || new URL(baseURL).hostname !== "127.0.0.1" || new URL(mailpit).hostname !== "127.0.0.1", "Requires isolated loopback ResaleFlow and Mailpit fixtures.");
	test.setTimeout(90_000);
	const suffix = randomUUID().slice(0, 8);
	const email = `stock-${suffix}@example.test`;
	await page.goto("/");
	await page.getByRole("textbox", { name: "Email address" }).fill(email);
	await page.getByRole("button", { name: "Email a sign-in link" }).click();
	let messageId: string | undefined;
	await expect.poll(async () => {
		const messages = await (await request.get(`${mailpit}/api/v1/messages`)).json();
		messageId = messages.messages.find((message: { To: { Address: string }[] }) => message.To.some(({ Address }) => Address === email))?.ID;
		return Boolean(messageId);
	}).toBe(true);
	const message = await (await request.get(`${mailpit}/api/v1/message/${messageId}`)).json();
	const link = String(message.Text).match(/https?:\/\/\S+\/api\/auth\/magic-link\/verify\?\S+/)?.[0];
	expect(link).toBeTruthy();
	await page.goto(link as string);
	await page.getByRole("link", { name: "Manage organizations" }).click();
	await page.getByLabel("Name", { exact: true }).fill("Fixture media library");
	await page.getByLabel("Slug", { exact: true }).fill(`stock-${suffix}`);
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page.getByLabel("Active organization")).not.toHaveValue("");

	await page.getByRole("link", { name: "API keys", exact: true }).click();
	await page.getByRole("button", { name: "New key" }).click();
	await page.getByLabel("Name", { exact: true }).fill("Fixture stock reader");
	await page.getByLabel("Change workbench").check();
	await page.getByRole("button", { name: "Create key", exact: true }).click();
	const key = page.locator("div").filter({ has: page.getByRole("heading", { name: "Copy this key now" }) }).locator("code").filter({ hasText: /^app_/ }).first();
	await expect(key).toBeVisible();
	const authentication = { "X-API-Key": (await key.textContent())?.trim() ?? "" };
	await page.getByRole("button", { name: "Dismiss API key" }).click();

	const api = "/api/v1/resaleflow";
	const response = await request.get(`${api}/workspaces`, { headers: authentication });
	expect(response.ok()).toBe(true);
	const workspaces = await response.json();
	const organizationId = workspaces.data.find(({ name }: { name: string }) => name === "Fixture media library").id as string;
	const batchId = randomUUID();
	const created = await request.post(`${api}/write`, {
		headers: authentication,
		data: { action: "inbox.create", organizationId, id: batchId, batch: { title: "Manufacturer assets" } },
	});
	expect(created.ok()).toBe(true);
	const query = new URLSearchParams({ organizationId, batchId, name: "manufacturer.png" });
	const uploaded = await request.post(`${api}/assets?${query}`, { headers: authentication, data: await readFile("fixtures/resaleflow/bench-meter.png") });
	expect(uploaded.ok()).toBe(true);
	const { id: assetId, sha256 } = (await uploaded.json()).data.data as { id: string; sha256: string };

	await page.addInitScript(() => {
		// Plain LAN HTTP leaves getRandomValues available but omits randomUUID.
		Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
	});
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`/app/stock-media?${new URLSearchParams({ org: organizationId, asset: assetId })}`);
	await expect(page.getByRole("heading", { name: "Stock media", exact: true })).toBeVisible();
	await expect(page.getByLabel("Original image asset ID")).toHaveValue(assetId);
	await page.getByLabel("Source URL", { exact: true }).fill("https://manufacturer.example.test/ZX-42");
	await page.getByLabel("Product identifier", { exact: true }).fill("ZX-42");
	await page.getByLabel("Variant evidence", { exact: true }).fill("Manufacturer caption identifies ZX-42.");
	await page.getByRole("button", { name: "Record candidate" }).click();
	const record = page.getByRole("region", { name: "Stock-media rights record" });
	await expect(record.getByText("Unverified · Revision 1", { exact: true })).toBeVisible();
	await expect(record.getByRole("img", { name: "Registered stock original" })).toBeVisible();
	await expect(record.getByText(sha256, { exact: true })).toBeVisible();
	expect(await record.getByRole("link", { name: /Open original image/ }).getAttribute("href")).toContain(assetId);
	const image = page.getByRole("img", { name: "manufacturer.png" });
	await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
	await page.getByRole("combobox", { name: "Rights status", exact: true }).selectOption("licensed");
	await page.getByRole("textbox", { name: "Rights evidence", exact: true }).fill("Synthetic written permission covers ZX-42 marketplace use.");
	await page.getByRole("button", { name: "Save rights revision" }).click();
	await expect(record.getByText("Licensed · Revision 2", { exact: true })).toBeVisible();
	await page.getByText("Rights history", { exact: true }).click();
	await expect(record.getByText("Revision 1 · Unverified", { exact: true })).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

	const evidence = await request.post(`${api}/evidence-read`, {
		headers: authentication,
		data: { action: "stock-media.list", organizationId, identifier: "zx-42" },
	});
	expect(evidence.ok()).toBe(true);
	await expect(evidence.json()).resolves.toMatchObject({
		data: { items: [{ assetId, productIdentifier: "ZX-42", revision: 2, rights: { status: "licensed" } }] },
	});
	if (process.env.RESALEFLOW_FIXTURE_SCREENSHOTS) {
		await page.setViewportSize({ width: 1440, height: 1000 });
		await page.evaluate(() => window.scrollTo(0, 0));
		await page.screenshot({ path: "docs/screenshots/stock-media.png" });
	}
});
