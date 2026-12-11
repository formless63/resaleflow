import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const exec = promisify(execFile);
const mailpit = process.env.RESALEFLOW_FIXTURE_MAILPIT;
test("mixed intake, two-session handoff, exact human approval and portable ZIP", async ({
	page,
	request,
	baseURL,
}) => {
	test.skip(
		!mailpit ||
			!baseURL ||
			new URL(baseURL).hostname !== "127.0.0.1" ||
			new URL(mailpit).hostname !== "127.0.0.1",
		"Requires isolated loopback ResaleFlow and Mailpit fixtures.",
	);
	test.setTimeout(180_000);
	const suffix = randomUUID().slice(0, 8);
	const email = `rf-${suffix}@example.test`;
	const scratch = await mkdtemp(resolve(tmpdir(), "resaleflow-e2e-"));
	try {
		await page.setViewportSize({ width: 1440, height: 1000 });
		await page.goto("/");
		await page.getByRole("textbox", { name: "Email address" }).fill(email);
		await page.getByRole("button", { name: "Email a sign-in link" }).click();
		let messageId: string | undefined;
		await expect
			.poll(async () => {
				const messages = await (
					await request.get(`${mailpit}/api/v1/messages`)
				).json();
				messageId = messages.messages.find(
					(message: { To: { Address: string }[] }) =>
						message.To.some((recipient) => recipient.Address === email),
				)?.ID;
				return Boolean(messageId);
			})
			.toBe(true);
		const message = await (
			await request.get(`${mailpit}/api/v1/message/${messageId}`)
		).json();
		const link = String(message.Text).match(
			/https?:\/\/\S+\/api\/auth\/magic-link\/verify\?\S+/,
		)?.[0];
		expect(link).toBeTruthy();
		await page.goto(link as string);
		await expect(
			page.getByRole("heading", { name: "Inbox", exact: true }),
		).toBeVisible();
		await page.getByRole("link", { name: "Manage organizations" }).click();
		await page.getByLabel("Name", { exact: true }).fill("North Loop Resale");
		await page.getByLabel("Slug", { exact: true }).fill(`rf-${suffix}`);
		await page.getByRole("button", { name: "Create", exact: true }).click();
		await expect(page.getByLabel("Active organization")).not.toHaveValue("");
		async function createKey(name: string) {
			await page.getByRole("link", { name: "API keys", exact: true }).click();
			await page.getByRole("button", { name: "New key" }).click();
			await page.getByLabel("Name", { exact: true }).fill(name);
			await page.getByLabel("Change workbench").check();
			await page
				.getByRole("button", { name: "Create key", exact: true })
				.click();
			const key = page
				.locator("div")
				.filter({
					has: page.getByRole("heading", { name: "Copy this key now" }),
				})
				.locator("code")
				.filter({ hasText: /^app_/ })
				.first();
			await expect(key).toBeVisible();
			const value = (await key.textContent())?.trim();
			await page.getByRole("button", { name: "Dismiss API key" }).click();
			return value ?? "";
		}
		const key = await createKey("Fixture agent one");
		const otherKey = await createKey("Fixture agent two");
		const api = "/api/v1/resaleflow";
		const auth = (apiKey = key) => ({ "X-API-Key": apiKey });
		const organizations = await (
			await request.get(`${api}/workspaces`, { headers: auth() })
		).json();
		const organizationId = organizations.data.find(
			(org: { name: string }) => org.name === "North Loop Resale",
		).id as string;
		const cli = async (args: string[], apiKey = key) => {
			const { stdout } = await exec("bun", ["scripts/resaleflow.ts", ...args], {
				env: {
					...process.env,
					RESALEFLOW_ORG: organizationId,
					RESALEFLOW_API_KEY: apiKey,
					RESALEFLOW_URL: baseURL,
				},
			});
			return JSON.parse(stdout);
		};
		async function runApi(
			mode: "read" | "write" | "evidence-read" | "evidence-write",
			data: object,
			apiKey = key,
		) {
			return request.post(`${api}/${mode}`, {
				data: { organizationId, ...data },
				headers: auth(apiKey),
			});
		}
		async function okay(
			mode: "read" | "write" | "evidence-read" | "evidence-write",
			input: object,
			apiKey = key,
		) {
			const response = await runApi(mode, input, apiKey);
			const body = await response.json();
			expect(response.status(), body.error?.message).toBe(200);
			return body.data;
		}

		await page.getByRole("link", { name: "Inbox", exact: true }).click();
		await page.getByRole("button", { name: "New batch" }).click();
		await page.getByLabel("Batch name (optional)").fill("Distributor delivery");
		await page
			.getByLabel("Instructions or notes")
			.fill(
				"Match the label to invoice lines. Verify quantity before approving.",
			);
		await page
			.getByLabel("Group for newly added files (optional)")
			.fill("Example bench meter");
		const png = await readFile("fixtures/resaleflow/bench-meter.png");
		const supplierCsv = await readFile(
			"fixtures/resaleflow/distributor-invoice.csv",
			"utf8",
		);
		const csv = Buffer.from(
			supplierCsv.replace("Lamp stand", "ZX-42 bench meter"),
		);
		const pdf = await readFile(
			"fixtures/resaleflow/synthetic-toolbox-invoice.pdf",
		);
		await page.getByLabel("Choose files", { exact: true }).setInputFiles([
			{ name: "bench-meter.png", mimeType: "image/png", buffer: png },
			{ name: "supplier.csv", mimeType: "text/csv", buffer: csv },
			{ name: "invoice-proof.pdf", mimeType: "application/pdf", buffer: pdf },
		]);
		await page.getByRole("button", { name: "Save intake batch" }).click();
		await expect(
			page.getByRole("heading", { name: "Batch files", exact: true }),
		).toBeVisible();
		const image = page.getByRole("img", { name: "bench-meter.png" });
		await image.scrollIntoViewIfNeeded();
		await expect(image).toBeVisible();
		const source = await page
			.getByRole("link", { name: "Preview bench-meter.png" })
			.getAttribute("href");
		expect(source).toBeTruthy();
		const servedImage = await page.request.get(source ?? "");
		expect(servedImage.status()).toBe(200);
		expect(servedImage.headers()["content-type"]).toBe("image/png");
		expect(
			createHash("sha256")
				.update(await servedImage.body())
				.digest("hex"),
		).toBe(createHash("sha256").update(png).digest("hex"));
		await expect
			.poll(() =>
				image.evaluate((element: HTMLImageElement) => element.naturalWidth),
			)
			.toBeGreaterThan(0);
		await page
			.getByRole("button", { name: "Preview invoice-proof.pdf" })
			.click();
		const pdfDialog = page.getByRole("dialog", {
			name: "PDF preview of invoice-proof.pdf",
		});
		await expect(pdfDialog).toBeVisible();
		await expect
			.poll(async () => {
				const canvas = pdfDialog.locator("canvas").first();
				if (!(await canvas.count())) return false;
				return canvas.evaluate((element: HTMLCanvasElement) => {
					const context = element.getContext("2d");
					if (!context || element.width < 20) return false;
					return context
						.getImageData(0, 0, element.width, element.height)
						.data.some((value, index) => index % 4 !== 3 && value < 200);
				});
			})
			.toBe(true);
		if (process.env.RESALEFLOW_FIXTURE_SCREENSHOTS)
			await page.screenshot({
				path: "docs/screenshots/workbench-pdf.png",
				animations: "disabled",
			});
		await pdfDialog.getByRole("button", { name: "Close preview" }).click();
		await expect(pdfDialog).toBeHidden();
		const batches = await okay("read", { action: "inbox.list" });
		const batchId = batches.items[0].id as string;
		const detail = await okay("read", { action: "inbox.inspect", id: batchId });
		const photo = detail.assets.find(
			(asset: { name: string }) => asset.name === "bench-meter.png",
		);
		const document = detail.assets.find(
			(asset: { name: string }) => asset.name === "supplier.csv",
		);
		expect(photo.sha256).toBe(createHash("sha256").update(png).digest("hex"));
		const uploadQuery = new URLSearchParams({
			organizationId,
			batchId,
			name: "duplicate.png",
			group: photo.group,
		});
		const replay = await request.post(`${api}/assets?${uploadQuery}`, {
			data: png,
			headers: auth(),
		});
		expect(replay.status()).toBe(200);
		await expect(replay.json()).resolves.toMatchObject({
			data: { duplicate: true, data: { id: photo.id } },
		});
		expect(
			(
				await runApi("read", {
					action: "inbox.inspect",
					id: batchId,
					organizationId: "other-organization",
				})
			).status(),
		).toBe(404);

		await page.getByLabel("Select bench-meter.png").check();
		await page.getByLabel("Move selected files to group").fill("Meter intake group");
		await page.getByRole("button", { name: "Apply group to 1 file" }).click();
		await expect(page.getByText("Meter intake group", { exact: true })).toBeVisible();
		await expect(page.getByText("Uploaded in Example bench meter", { exact: true })).toBeVisible();
		const moved = await okay("read", { action: "inbox.inspect", id: batchId });
		expect(moved.groupingRevision).toBe(1);
		expect(moved.assets).toEqual(expect.arrayContaining([
			expect.objectContaining({ id: photo.id, group: "Meter intake group", uploadGroup: photo.group, sha256: photo.sha256 }),
			expect.objectContaining({ id: document.id, group: document.group }),
		]));
		const regroup = { action: "inbox.regroup", batchId, expectedRevision: 1,
			assetIds: [photo.id], group: "", id: randomUUID() };
		const competing = { ...regroup, id: randomUUID(), group: "Competing group" };
		const attempts = await Promise.all([runApi("write", regroup), runApi("write", competing)]);
		expect(attempts.map((response) => response.status()).sort()).toEqual([200, 409]);
		const winner = attempts[0].ok() ? regroup : competing;
		expect(await okay("write", winner)).toMatchObject({ id: winner.id, revision: 2 });
		const otherBatchId = randomUUID();
		await okay("write", { action: "inbox.create", id: otherBatchId, batch: { title: "Cross-batch fixture" } });
		expect((await runApi("write", { ...regroup, id: randomUUID(), batchId: otherBatchId, expectedRevision: 0 })).status()).toBe(404);
		expect((await runApi("write", { ...regroup, id: randomUUID(), organizationId: "other-organization", expectedRevision: 2 })).status()).toBe(404);
		const finalGrouping = await okay("read", { action: "inbox.inspect", id: batchId });
		expect(finalGrouping.groupingRevision).toBe(2);
		expect(finalGrouping.assets).toEqual(expect.arrayContaining([expect.objectContaining({
			id: photo.id, group: winner.group, uploadGroup: photo.group, sha256: photo.sha256,
		})]));

		const normalizedInvoice = JSON.parse(
			(
				await readFile("fixtures/resaleflow/distributor-invoice.json", "utf8")
			).replace("Lamp stand", "ZX-42 bench meter"),
		);
		normalizedInvoice.source.assetId = document.id;
		normalizedInvoice.source.sha256 = document.sha256;
		const reviewId = randomUUID();
		const invoiceReceipt = await okay("evidence-write", {
			action: "invoices.submit",
			id: reviewId,
			document: normalizedInvoice,
		});
		expect(invoiceReceipt).toMatchObject({
			review: {
				receiptStatus: "unverified",
				provisionalCosts: { reconciliation: { status: "matched" } },
			},
		});
		expect(
			(
				await runApi("evidence-write", {
					action: "invoices.submit",
					id: randomUUID(),
					document: {
						...normalizedInvoice,
						source: { ...normalizedInvoice.source, sha256: "0".repeat(64) },
					},
				})
			).status(),
		).toBe(409);
		await page.getByLabel("Acquisition document").selectOption({ label: "invoice-proof.pdf" });
		await page.getByRole("button", { name: "Compare PDF and extraction" }).click();
		const sourceReview = page.getByRole("region", { name: "Document source review" });
		await expect(sourceReview.locator("canvas").first()).toBeVisible();
		const localReport = JSON.parse(
			await readFile("fixtures/resaleflow/synthetic-toolbox-invoice.extraction.json", "utf8"),
		);
		expect(localReport.source.sha256).toBe(createHash("sha256").update(pdf).digest("hex"));
		localReport.source.sha256 = "0".repeat(64);
		const attachReport = () => sourceReview.getByLabel("Toolbox extraction report").setInputFiles({
			name: "report.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(localReport)),
		});
		await attachReport();
		await expect(sourceReview.getByRole("alert")).toContainText("SHA-256 does not match");
		localReport.source.sha256 = createHash("sha256").update(pdf).digest("hex");
		await attachReport();
		await expect(sourceReview.getByRole("heading", { name: "Native PDF text" })).toBeVisible();
		await expect(sourceReview.getByRole("heading", { name: "OCR comparison" })).toBeVisible();
		await expect(sourceReview.getByText("FIXTURE-2026-12", { exact: false })).toHaveCount(2);
		if (process.env.RESALEFLOW_FIXTURE_SCREENSHOTS || process.env.RESALEFLOW_DOCUMENT_SCREENSHOT)
			await sourceReview.screenshot({ path: "docs/screenshots/document-source-review.png" });
		await sourceReview.getByRole("button", { name: "Close source comparison" }).click();
		await page.getByLabel("Acquisition document").selectOption(document.id);
		await page.getByLabel("Retained invoice review").selectOption(reviewId);
		await expect(
			page.getByText("Receipt unverified", { exact: true }),
		).toBeVisible();
		await expect(page.getByText("164.00", { exact: true })).toHaveCount(2);

		await page.getByRole("link", { name: "Requests", exact: true }).click();
		await page.getByRole("button", { name: "New request" }).click();
		await page.getByLabel("Request title").fill("Identify the bench meter");
		await page
			.getByLabel("Instructions", { exact: true })
			.fill("Confirm the model and record the nameplate source.");
		await page.getByLabel("Related batch ID (optional)").fill(batchId);
		await page.getByRole("button", { name: "Create request" }).click();
		await expect(
			page.getByRole("heading", { name: "Identify the bench meter" }),
		).toBeVisible();
		const pending = await cli(["pending"]);
		const taskId = pending.data.items[0].id;
		const claim = await okay("write", {
			action: "requests.claim",
			id: taskId,
			expectedRevision: 1,
		});
		expect(
			(
				await runApi(
					"write",
					{ action: "requests.claim", id: taskId, expectedRevision: 1 },
					otherKey,
				)
			).status(),
		).toBe(409);
		expect(
			(
				await runApi(
					"write",
					{
						action: "requests.checkpoint",
						id: taskId,
						expectedRevision: 2,
						leaseId: claim.leaseId,
						checkpoint: "Wrong session",
					},
					otherKey,
				)
			).status(),
		).toBe(409);
		const checkpoint = await okay("write", {
			action: "requests.checkpoint",
			id: taskId,
			expectedRevision: 2,
			leaseId: claim.leaseId,
			checkpoint: "Read the nameplate.",
		});
		await okay("write", {
			action: "requests.submit",
			id: taskId,
			expectedRevision: checkpoint.revision,
			leaseId: claim.leaseId,
			result: "The label identifies model ZX-42.",
		});
		await page.reload();
		await page
			.getByLabel("Review note")
			.fill("Record the supplier document as supporting reference.");
		await page.getByRole("button", { name: "Request revision" }).click();
		await expect(
			page.getByText("Previous submission", { exact: true }),
		).toBeVisible();
		const second = (await cli(["pending"], otherKey)).data.items[0];
		expect(second.revision).toBe(5);
		const claimTwo = await okay(
			"write",
			{
				action: "requests.claim",
				id: taskId,
				expectedRevision: second.revision,
			},
			otherKey,
		);
		await okay(
			"write",
			{
				action: "requests.submit",
				id: taskId,
				expectedRevision: claimTwo.revision,
				leaseId: claimTwo.leaseId,
				result: "Referenced the invoice and nameplate.",
			},
			otherKey,
		);
		await page.reload();
		await page.getByLabel("Review note").fill("Reviewed.");
		await page.getByRole("button", { name: "Accept result" }).click();
		await expect(
			page.getByText("closed", { exact: true }).first(),
		).toBeVisible();

		await page.goto(`/app/workbench/inbox?org=${organizationId}&id=${batchId}`);
		await page.getByLabel("Select bench-meter.png", { exact: true }).check();
		await page.getByLabel("Select supplier.csv", { exact: true }).check();
		await page
			.getByRole("button", { name: "Create item from selected files" })
			.click();
		await page.getByLabel("Product name").fill("ZX-42 bench meter");
		await page.getByLabel("Working SKU").fill("METER-42");
		await page.getByLabel("Product identifier").fill("ZX-42");
		await page.getByLabel("Quantity", { exact: true }).fill("3");
		await page.getByLabel("Receipt status").selectOption("received");
		await page
			.getByLabel("Observations")
			.fill(
				"Three received, labels match invoice. One photographed for review.",
			);
		await page
			.getByLabel("Invoice line links (review ID | line ID | quantity)")
			.fill(`${reviewId} | row-5 | 3`);
		await page.getByRole("button", { name: "Create working item" }).click();
		await expect(
			page.getByRole("link", { name: "Open created item" }),
		).toBeVisible();
		const rows = await okay("read", { action: "items.list" });
		const { id: itemId, data: item } = rows.items[0];
		expect(
			(
				await runApi("write", {
					action: "items.revise",
					id: itemId,
					expectedRevision: 2,
					item,
				})
			).status(),
		).toBe(409);
		expect(
			(
				await runApi("write", {
					action: "items.create",
					id: randomUUID(),
					item: {
						...item,
						quantity: 1,
						invoiceLines: [{ reviewId, lineId: "row-5", quantity: 1 }],
					},
				})
			).status(),
		).toBe(409);
		const packetId = randomUUID();
		const instructions = await okay("evidence-write", {
			action: "research.packets.create",
			id: packetId,
			itemId,
			expectedRevision: 1,
		});
		const { packet } = instructions;
		const observedAt = "2026-12-09T12:00:00Z";
		const result = {
			format: "market-research.result",
			version: "2.0",
			packet: { id: packet.id, contentHash: packet.contentHash },
			resultId: "synthetic-manual-result",
			completedAt: observedAt,
			evidence: [
				{
					id: "fixture-evidence",
					kind: "document",
					locator: "Synthetic auction receipt, page 1",
					retrievedAt: observedAt,
				},
			],
			records: [
				{
					taskId: packet.tasks[0].id,
					subject: packet.tasks[0].subject,
					status: "partial",
					comparables: [
						{
							id: "synthetic-completed",
							kind: "sold",
							market: "Synthetic auction",
							price: null,
							priceCertainty: "unknown",
							currency: "USD",
							evidenceIds: ["fixture-evidence"],
						},
					],
				},
			],
		};
		const researchId = randomUUID();
		await okay("evidence-write", {
			action: "research.results.submit",
			id: researchId,
			packetId,
			resultJson: JSON.stringify(result),
		});
		expect(
			(
				await runApi("evidence-write", {
					action: "research.results.submit",
					id: randomUUID(),
					packetId,
					resultJson: JSON.stringify({
						...result,
						packet: { ...result.packet, contentHash: "0".repeat(64) },
					}),
				})
			).status(),
		).toBe(422);
		await page.goto(`/app/workbench/items?org=${organizationId}&id=${itemId}`);
		await expect(
			page.getByRole("heading", { name: "Research evidence" }),
		).toBeVisible();

		const derivative = (
			await cli([
				"upload",
				batchId,
				"fixtures/resaleflow/bench-meter-crop.png",
				"Example bench meter",
				photo.id,
				"fixtures/resaleflow/bench-meter-crop.recipe.json",
			])
		).data.data;
		expect(derivative).toMatchObject({
			originalId: photo.id,
			mediaType: "image/png",
		});
		expect(JSON.parse(derivative.recipe).sourceSha256).toBe(photo.sha256);
		const proposalId = randomUUID();
		const proposal = {
			title: "ZX-42 bench meter",
			description:
				"Three meters received. Unit price shown. See actual product photo.",
			category: "Test equipment",
			condition: "Used",
			conditionEvidence: "Observed housing and label in intake photograph.",
			quantity: 3,
			saleMode: "unit",
			price: "129.00",
			currency: "USD",
			cost: "64.80",
			research: [researchId],
			images: [
				{ assetId: derivative.id, kind: "actual", rights: "operator-owned" },
			],
		};
		await okay("write", {
			action: "proposals.create",
			id: proposalId,
			itemId,
			proposal,
		});
		expect(
			(
				await runApi("write", {
					action: "proposals.review",
					id: proposalId,
					expectedRevision: 1,
					expectedItemRevision: 1,
					decision: "approve",
				})
			).status(),
		).toBe(403);
		await page.goto(
			`/app/workbench/proposals?org=${organizationId}&id=${proposalId}`,
		);
		await page.getByRole("button", { name: "Approve revision 1" }).click();
		await expect(
			page.getByRole("button", { name: "Listing ZIP" }),
		).toBeVisible();
		const zipPath = resolve(scratch, "approved.zip");
		await cli(["package-export", proposalId, "1", zipPath]);
		const checked = await cli(["package-validate", zipPath]);
		expect(checked).toMatchObject({
			valid: true,
			verifiedAssetBytes: true,
			manifest: {
				proposalId,
				revision: 1,
				itemRevision: 1,
				acquisitionLines: [
					{
						reviewId,
						lineId: "row-5",
						quantity: 3,
						documentHash: document.sha256,
					},
				],
			},
		});
		expect(
			checked.manifest.assets.map(
				(asset: { assetId: string }) => asset.assetId,
			),
		).toEqual([derivative.id, photo.id, document.id]);
		expect(checked.manifest.assets[0]).toMatchObject({
			originalId: photo.id,
			recipe: derivative.recipe,
		});
		await okay("write", {
			action: "proposals.revise",
			id: proposalId,
			expectedRevision: 1,
			proposal: { ...proposal, price: "135.00", images: [{ assetId: photo.id, kind: "actual", rights: "operator-owned" }] },
		});
		expect(
			(
				await runApi("read", {
					action: "packages.export",
					id: proposalId,
					revision: 2,
				})
			).status(),
		).toBe(404);
		const frozen = await okay("read", {
			action: "packages.export",
			id: proposalId,
			revision: 1,
		});
		expect(frozen.listing.price).toBe("129.00");
		expect(frozen.listing.images[0].assetId).toBe(derivative.id);
		if (process.env.RESALEFLOW_FIXTURE_SCREENSHOTS) {
			await page.goto(
				`/app/workbench/inbox?org=${organizationId}&id=${batchId}`,
			);
			await expect(
				page.getByRole("heading", { name: "Batch files", exact: true }),
			).toBeVisible();
			await page.screenshot({ path: "docs/screenshots/workbench-inbox.png" });
			await page.goto(
				`/app/workbench/proposals?org=${organizationId}&id=${proposalId}`,
			);
			await expect(
				page.getByRole("heading", { name: "Readiness" }),
			).toBeVisible();
			await page.screenshot({
				path: "docs/screenshots/workbench-proposal.png",
			});
		}
		await page.setViewportSize({ width: 390, height: 844 });
		await page
			.getByRole("combobox", { name: "Color mode" })
			.selectOption("dark");
		await expect
			.poll(() =>
				page.evaluate(() => globalThis.document.documentElement.scrollWidth),
			)
			.toBe(390);
		if (process.env.RESALEFLOW_FIXTURE_SCREENSHOTS)
			await page.screenshot({ path: "docs/screenshots/workbench-mobile.png" });
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});
