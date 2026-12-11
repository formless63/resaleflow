import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const execute = promisify(execFile);
const mailpit = process.env.RESALEFLOW_FIXTURE_MAILPIT;
const enabled = process.env.RESALEFLOW_FIXTURE_STUDIO === "1";
const durable = process.env.RESALEFLOW_FIXTURE_DURABLE_STUDIO === "1";
const photo = "bench-meter-phone.heic";
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const route = "/api/resaleflow/image-studio";

test("studio decodes HEIC and saves the exact CLI-renderable derivative", async ({ page, request, baseURL }) => {
	test.skip(!enabled || !baseURL || !mailpit || new URL(baseURL).hostname !== "127.0.0.1" || new URL(mailpit).hostname !== "127.0.0.1",
		"Requires isolated loopback ResaleFlow, Mailpit and optional studio toolbox.");
	test.setTimeout(90_000);
	page.setDefaultTimeout(12_000);
	const suffix = randomUUID().slice(0, 8);
	const email = `studio-${suffix}@example.test`;
	const directory = await mkdtemp(join(tmpdir(), "resaleflow-studio-e2e-"));
	try {
		await page.setViewportSize({ width: 1440, height: 920 });
		await page.goto("/");
		await page.getByRole("textbox", { name: "Email address" }).fill(email);
		await page.getByRole("button", { name: "Email a sign-in link" }).click();
		let messageId: string | undefined;
		await expect.poll(async () => {
			const inbox = await (await request.get(`${mailpit}/api/v1/messages`)).json();
			messageId = inbox.messages.find((message: { To: { Address: string }[] }) =>
				message.To.some(({ Address }) => Address === email))?.ID;
			return Boolean(messageId);
		}).toBe(true);
		const message = await (await request.get(`${mailpit}/api/v1/message/${messageId}`)).json();
		const verify = String(message.Text).match(/https?:\/\/\S+\/api\/auth\/magic-link\/verify\?\S+/)?.[0];
		expect(verify).toBeTruthy();
		await page.goto(verify as string);
		await page.getByRole("link", { name: "Manage organizations" }).click();
		await page.getByLabel("Name", { exact: true }).fill("Product photography");
		await page.getByLabel("Slug", { exact: true }).fill(`studio-${suffix}`);
		await page.getByRole("button", { name: "Create", exact: true }).click();
		await expect(page.getByLabel("Active organization")).not.toHaveValue("");
		await page.getByRole("link", { name: "Inbox", exact: true }).click();
		await page.getByRole("button", { name: "New batch" }).click();
		await page.getByLabel("Batch name (optional)").fill("Phone photos for listing");
		const sourcePath = resolve("fixtures/resaleflow", photo);
		await page.getByLabel("Choose files", { exact: true }).setInputFiles([
			sourcePath, resolve("fixtures/resaleflow/bench-meter.png"),
		]);
		await page.getByRole("button", { name: "Save intake batch" }).click();
		let simulatedBusy = 0;
		let blockOriginal = false;
		await page.route(`**${route}`, async (intercepted) => {
			if (intercepted.request().postDataJSON().action === "original" && (blockOriginal || simulatedBusy < 2)) {
				simulatedBusy++;
				await intercepted.fulfill({ status: 429, json: { error: { message: "Both image render slots are busy." } } });
				return;
			}
			await intercepted.continue();
		});
		await page.getByRole("button", { name: `Edit or review ${photo}` }).click();
		const studio = page.getByRole("dialog", { name: "Image studio" });
		await expect(studio).toBeVisible();
		const strip = studio.getByRole("navigation", { name: "Batch photographs" });
		const photos = strip.getByRole("button");
		const heicButton = strip.getByRole("button", { name: photo, exact: true });
		await heicButton.focus();
		await page.keyboard.press("End");
		await expect(photos.last()).toBeFocused();
		await expect(photos.last()).toHaveAttribute("aria-pressed", "true");
		await page.keyboard.press("ArrowLeft");
		await expect(photos.first()).toBeFocused();
		await expect(photos.first()).toHaveAttribute("aria-pressed", "true");
		await heicButton.click();
		await expect.poll(() =>
			studio.getByRole("img", { name: "Original product photograph" }).evaluate((img: HTMLImageElement) => img.naturalWidth),
		{ timeout: 12_000 }).toBe(320);
		expect(simulatedBusy).toBe(2);
		await studio.getByText("Mask and presentation", { exact: true }).click();
		await studio.getByRole("button", { name: "Suggest mask from selection" }).click();
		const subject = studio.getByRole("img", { name: "Original product photograph" });
		await subject.scrollIntoViewIfNeeded();
		const subjectBounds = await subject.boundingBox();
		expect(subjectBounds).toBeTruthy();
		if (!subjectBounds) throw new Error("Missing preview bounds");
		await page.mouse.move(subjectBounds.x + subjectBounds.width * 0.1, subjectBounds.y + subjectBounds.height * 0.18);
		await page.mouse.down();
		await page.mouse.move(subjectBounds.x + subjectBounds.width * 0.88, subjectBounds.y + subjectBounds.height * 0.84, { steps: 5 });
		await page.mouse.up();
		await expect(studio.getByRole("img", { name: "Suggested foreground mask" })).toBeVisible();
		await studio.getByRole("button", { name: "Side by side" }).click();
		await studio.getByRole("button", { name: "Rotate 90°" }).click();
		await studio.getByRole("button", { name: "Undo edit" }).click();
		await studio.getByRole("button", { name: "Redo edit" }).click();
		await studio.getByLabel("Canvas", { exact: true }).selectOption("640x640");
		const previewResponse = page.waitForResponse((response) =>
			response.url().endsWith(route) && response.request().postDataJSON().action === "preview");
		await studio.getByRole("button", { name: "Render preview" }).click();
		const preview = await previewResponse;
		expect(preview.status(), (await preview.headerValue("content-type")) ?? undefined).toBe(200);
		const requestBody = preview.request().postDataJSON();
		const digest = sha256(await preview.body());
		expect(requestBody.recipe).toMatchObject({ schemaVersion: 2, rotation: 90, sourceSha256: sha256(await readFile(sourcePath)) });
		await expect(studio.getByText("Current preview", { exact: true })).toBeVisible();
		const stranger = await request.post(route, { headers: { Origin: baseURL as string }, data: requestBody });
		expect(stranger.status()).toBe(401);
		const outside = await page.request.post(route, { headers: { Origin: baseURL as string }, data: { ...requestBody, organizationId: randomUUID() } });
		expect(outside.status()).toBe(404);
		expect((await page.request.post(route, { headers: { Origin: "https://example.test" }, data: requestBody })).status()).toBe(403);
		const burst = await Promise.all(Array.from({ length: 4 }, () =>
			page.request.post(route, { headers: { Origin: baseURL as string }, data: requestBody })));
		const statuses = burst.map((response) => response.status());
		expect(statuses).toContain(200);
		expect(statuses).toContain(429);
		expect(statuses.every((status) => status === 200 || status === 429)).toBe(true);
		const mismatched = await page.request.post(route, { headers: { Origin: baseURL as string }, data: { ...requestBody, action: "save", expectedSha256: "a".repeat(64) } });
		expect(mismatched.status()).toBe(409);

		const output = join(directory, "cli.png");
		const recipeFile = join(directory, "recipe.json");
		await writeFile(recipeFile, JSON.stringify(requestBody.recipe));
		const local = await execute("bun", ["scripts/resaleflow.ts", "image", "edit", sourcePath, "--recipe", recipeFile, "--output", output]);
		expect(JSON.parse(local.stdout).output.sha256).toBe(digest);
		expect(sha256(await readFile(output))).toBe(digest);
		if (process.env.RESALEFLOW_STUDIO_SCREENSHOTS)
			await page.screenshot({ path: "docs/screenshots/image-studio-desktop.png", animations: "disabled" });

		const savedResponse = page.waitForResponse((response) =>
			response.url().endsWith(route) && response.request().postDataJSON().action === "save");
		await studio.getByRole("button", { name: "Save derivative" }).click();
		const saved = await savedResponse;
		expect(saved.status()).toBe(200);
		await expect(studio.getByText("Derivative saved.", { exact: false })).toBeVisible();
		// Replay the exact Save request through the authenticated API client. This also verifies idempotency.
		const replay = await page.request.post(route, { headers: { Origin: baseURL as string }, data: { ...requestBody, action: "save", expectedSha256: digest } });
		expect(replay.status()).toBe(200);
		const receipt = (await replay.json()).data;
		expect(receipt.duplicate).toBe(true);
		const stored = receipt.data;
		expect(stored).toMatchObject({ originalId: requestBody.assetId, sha256: digest, mediaType: "image/png" });
		const storedQuery = new URLSearchParams({ organizationId: requestBody.organizationId, id: stored.id });
		const storedBytes = await page.request.get(`/api/v1/resaleflow/assets?${storedQuery}`);
		expect(sha256(await storedBytes.body())).toBe(digest);

		await page.setViewportSize({ width: 390, height: 844 });
		await studio.getByRole("button", { name: "Compare slider" }).click();
		await expect(studio.getByLabel("Comparison position")).toBeVisible();
		const bounds = await studio.boundingBox();
		expect(bounds && bounds.x + bounds.width).toBeLessThanOrEqual(390);
		if (process.env.RESALEFLOW_STUDIO_SCREENSHOTS)
			await page.screenshot({ path: "docs/screenshots/image-studio-mobile.png", animations: "disabled" });
		await page.keyboard.press("Escape");
		await expect(studio).toBeHidden();
		blockOriginal = true;
		await page.getByRole("button", { name: `Edit or review ${stored.name}` }).click();
		await expect(studio.getByText("Saved derivative", { exact: true })).toBeVisible();
		const retryOriginal = studio.getByRole("button", { name: "Retry original preview" });
		await expect(retryOriginal).toBeVisible();
		blockOriginal = false;
		await retryOriginal.click();
		await expect(studio.getByRole("img", { name: "Original product photograph" })).toBeVisible();
		await studio.getByText("Batch edits", { exact: true }).click();
		const bulk = studio.getByRole("list", { name: "Batch edit originals" });
		await bulk.getByRole("checkbox", { name: photo, exact: true }).check();
		await bulk.getByRole("checkbox", { name: "bench-meter.png", exact: true }).check();
		await studio.getByRole("button", { name: "Render batch previews" }).click();
		await expect(bulk.getByRole("img", { name: `Batch preview of ${photo}` })).toBeVisible();
		await expect(bulk.getByRole("img", { name: "Batch preview of bench-meter.png" })).toBeVisible();
		if (process.env.RESALEFLOW_STUDIO_BATCH_SCREENSHOT) {
			await page.setViewportSize({ width: 1440, height: 920 });
			await studio.getByText("Geometry", { exact: true }).click();
			await studio.getByText("Color and exposure", { exact: true }).click();
			await bulk.scrollIntoViewIfNeeded();
			await page.screenshot({ path: "docs/screenshots/image-studio-batch.png", animations: "disabled" });
			await studio.getByText("Geometry", { exact: true }).click();
			await studio.getByText("Color and exposure", { exact: true }).click();
		}
		await bulk.getByRole("checkbox", { name: photo, exact: true }).uncheck();
		const bulkSaved = page.waitForResponse((response) =>
			response.url().endsWith(route) && response.request().postDataJSON().action === "save");
		await studio.getByRole("button", { name: "Save 1 selected previews" }).click();
		const bulkResponse = await bulkSaved;
		expect(bulkResponse.status()).toBe(200);
		const bulkRecipe = bulkResponse.request().postDataJSON().recipe;
		expect(bulkRecipe.sourceSha256).toBe(sha256(await readFile(resolve("fixtures/resaleflow/bench-meter.png"))));
		expect(bulkRecipe.rotation).toBeUndefined();
		expect(bulkRecipe.framing).toMatchObject({ width: 640, height: 640, subject: false });
		await expect(bulk.getByRole("status").filter({ hasText: "Derivative saved" })).toHaveCount(1);
		if (durable) {
			await bulk.getByRole("checkbox", { name: photo, exact: true }).check();
			await studio.getByRole("button", { name: "Render batch previews" }).click();
			const queueBulk = studio.getByRole("button", { name: "Queue 2 reviewed previews" });
			await expect(queueBulk).toBeEnabled();
			const queuedBatch = page.waitForResponse((response) =>
				response.url().endsWith(route) && response.request().postDataJSON().action === "queueBulkSave");
			await queueBulk.click();
			const batchResponse = await queuedBatch;
			expect(batchResponse.status(), await batchResponse.text()).toBe(200);
			const bulkInput = batchResponse.request().postDataJSON();
			const sessionHeaders = { Origin: baseURL as string };
			const statusQuery = { organizationId: bulkInput.organizationId, batchId: bulkInput.batchId,
				bulkId: bulkInput.bulkId, action: "bulkSaveStatus" };
			// A caller cannot partially enqueue a run if a later job ID conflicts.
			const partialIds = [randomUUID(), bulkInput.entries[1].jobId];
			const partial = { ...bulkInput, bulkId: randomUUID(),
				entries: bulkInput.entries.map((entry: object, index: number) => ({ ...entry, jobId: partialIds[index] })) };
			expect((await page.request.post(route, { headers: sessionHeaders, data: partial })).status()).toBe(409);
			expect((await page.request.post(route, { headers: sessionHeaders,
				data: { ...statusQuery, bulkId: partial.bulkId } })).status()).toBe(404);
			const singleLookup = { action: "saveStatus", organizationId: bulkInput.organizationId,
				assetId: bulkInput.entries[0].assetId, jobId: partialIds[0] };
			expect((await page.request.post(route, { headers: sessionHeaders, data: singleLookup })).status()).toBe(404);
			expect((await request.post(route, { headers: sessionHeaders, data: statusQuery })).status()).toBe(401);
			expect((await page.request.post(route, { headers: sessionHeaders,
				data: { ...statusQuery, organizationId: randomUUID() } })).status()).toBe(404);
			expect((await page.request.post(route, { headers: sessionHeaders,
				data: { ...statusQuery, batchId: randomUUID() } })).status()).toBe(404);
			expect((await page.request.post(route, { headers: sessionHeaders,
				data: { ...bulkInput, entries: bulkInput.entries.map((entry: object) => ({ ...entry, expectedSha256: "a".repeat(64) })) } })).status()).toBe(409);
			await page.keyboard.press("Escape");
			await expect(studio).toBeHidden();
			await page.reload();
			await page.getByRole("button", { name: `Edit or review ${stored.name}` }).click();
			await studio.getByText("Batch edits", { exact: true }).click();
			const run = studio.getByRole("region", { name: "Background batch saves" });
			await expect(run.getByText(bulkInput.bulkId, { exact: true })).toBeVisible();
			const restartMarker = process.env.RESALEFLOW_BULK_RESTART_MARKER;
			if (restartMarker) {
				await expect(run.getByRole("listitem").filter({ hasText: "· created" })).toHaveCount(2);
				await writeFile(restartMarker, "start fixture worker", { flag: "wx" });
			}
			await expect(run.getByRole("listitem").filter({ hasText: "· completed" })).toHaveCount(2, { timeout: 25_000 });
			const replayBulk = await page.request.post(route, { headers: sessionHeaders, data: bulkInput });
			expect(replayBulk.status()).toBe(200);
			const bulkReceipt = (await replayBulk.json()).data;
			for (const entry of bulkInput.entries) {
				const saved = bulkReceipt.entries.find(({ jobId }: { jobId: string }) => jobId === entry.jobId);
				expect(saved.state).toBe("completed");
				expect(saved.derivative.sha256).toBe(entry.expectedSha256);
				const params = new URLSearchParams({ organizationId: bulkInput.organizationId, id: saved.derivative.assetId });
				const bytes = await page.request.get(`/api/v1/resaleflow/assets?${params}`);
				expect(sha256(await bytes.body())).toBe(entry.expectedSha256);
			}
			await studio.getByLabel("Soften highlights").fill("0.2");
			await studio.getByLabel("Radial lens correction").fill("0.05");
			await studio.getByRole("button", { name: "Render preview", exact: true }).click();
			await expect(studio.getByText("Current preview", { exact: true })).toBeVisible();
			const queued = page.waitForResponse((response) =>
				response.url().endsWith(route) && response.request().postDataJSON().action === "queueSave");
			await studio.getByRole("button", { name: "Save in background" }).click();
			const job = await queued;
			expect(job.status()).toBe(200);
			const jobInput = job.request().postDataJSON();
			expect(jobInput.recipe).toMatchObject({ highlightSoftening: 0.2, lensK1: 0.05 });
			await page.keyboard.press("Escape");
			await expect(studio).toBeHidden();
			await page.reload();
			await page.getByRole("button", { name: `Edit or review ${stored.name}` }).click();
			await expect(studio.getByText("Background derivative saved", { exact: true })).toBeVisible({ timeout: 25_000 });
			const query = { action: "saveStatus", jobId: jobInput.jobId, assetId: jobInput.assetId, organizationId: jobInput.organizationId };
			expect((await request.post(route, { headers: { Origin: baseURL as string }, data: query })).status()).toBe(401);
			expect((await page.request.post(route, { headers: { Origin: baseURL as string }, data: { ...query, assetId: randomUUID() } })).status()).toBe(404);
			const replayJob = await page.request.post(route, { headers: { Origin: baseURL as string }, data: jobInput });
			expect(replayJob.status()).toBe(200);
			expect((await replayJob.json()).data).toMatchObject({ jobId: jobInput.jobId, state: "completed" });
			const changedJob = await page.request.post(route, { headers: { Origin: baseURL as string }, data: { ...jobInput, expectedSha256: "a".repeat(64) } });
			expect(changedJob.status()).toBe(409);
			await studio.getByRole("button", { name: "Close studio" }).click();
			const backgroundName = `${photo.replace(/\.[^.]+$/, "")}-${jobInput.expectedSha256.slice(0, 10)}.png`;
			const storedLink = page.getByRole("link", { name: `Preview ${backgroundName}`, exact: true });
			const href = await storedLink.getAttribute("href");
			expect(sha256(await (await page.request.get(href as string)).body())).toBe(jobInput.expectedSha256);
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
