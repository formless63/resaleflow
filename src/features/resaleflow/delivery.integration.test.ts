import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "#/db";
import { user } from "#/db/schema";
import { member, organization } from "#/integrations/organizations/schema";
import { uploadAsset } from "./assets.server";
import { assetInput, writeSchema } from "./contracts";
import {
	previewDelivery,
	refreshDeliveryReceipt,
	sendApprovedPackage,
} from "./delivery.server";
import { listingDeliveries } from "./delivery-schema";
import { createLoxepDelivery, createLoxepReceiptPoll } from "./loxep.server";
import { validateListingZip } from "./packages";
import { workRequests } from "./schema";
import { readWorkbench, writeWorkbench } from "./workbench.server";

const fixture = process.env.RESALEFLOW_DELIVERY_TEST === "1";
if (fixture) {
	const url = URL.parse(process.env.DATABASE_URL ?? "");
	const storage = URL.parse(process.env.STORAGE_ENDPOINT ?? "");
	if (
		url?.protocol !== "postgresql:" ||
		url.hostname !== "127.0.0.1" ||
		url.pathname !== "/resaleflow_delivery_check" ||
		storage?.hostname !== "127.0.0.1" ||
		process.env.STORAGE_BUCKET !== "resaleflow-delivery-test"
	) {
		throw new Error(
			"Delivery qualification requires the dedicated loopback database and fixture bucket.",
		);
	}
}

describe.skipIf(!fixture)("durable listing delivery", () => {
	it("keeps approval exact and retries the identical package after an interrupted send", async () => {
		const userId = randomUUID();
		const organizationId = randomUUID();
		const batchId = randomUUID();
		const itemId = randomUUID();
		const proposalId = randomUUID();
		const actor = { userId };
		const now = new Date();
		await db.insert(user).values({
			id: userId,
			name: "Fixture owner",
			email: `${userId}@example.test`,
			emailVerified: true,
			createdAt: now,
			updatedAt: now,
		});
		await db.insert(organization).values({
			id: organizationId,
			name: "Delivery fixture",
			slug: organizationId,
			createdAt: now,
		});
		await db.insert(member).values({
			id: randomUUID(),
			organizationId,
			userId,
			role: "owner",
			createdAt: now,
		});
		const apply = (data: object) =>
			writeWorkbench(actor, writeSchema.parse({ organizationId, ...data }));
		await apply({
			action: "inbox.create",
			id: batchId,
			batch: { title: "Test batch" },
		});
		const image = new Uint8Array(
			await readFile("fixtures/resaleflow/bench-meter.png"),
		);
		const asset = await uploadAsset(
			actor,
			assetInput.parse({ organizationId, batchId, name: "fixture.png" }),
			new Request("http://127.0.0.1/fixture", { method: "POST", body: image }),
		);
		await apply({
			action: "items.create",
			id: itemId,
			item: {
				title: "Test meter",
				quantity: 1,
				receipt: "received",
				assetIds: [asset.data.id],
			},
		});
		const requestId = randomUUID();
		const firstAgent = { ...actor, keyId: randomUUID() };
		const secondAgent = { ...actor, keyId: randomUUID() };
		const action = (credential: typeof firstAgent, data: object) =>
			writeWorkbench(
				credential,
				writeSchema.parse({ organizationId, ...data }),
			);
		await apply({
			action: "requests.create",
			id: requestId,
			request: {
				title: "Inspect the fixture",
				instructions: "Retain the last checkpoint.",
				assignee: { kind: "agent" },
				itemId,
			},
		});
		const initial = await action(firstAgent, {
			action: "requests.claim",
			id: requestId,
			expectedRevision: 1,
		});
		if (!("leaseId" in initial) || !initial.leaseId)
			throw new Error("Claim missing.");
		const checkpoint = await action(firstAgent, {
			action: "requests.checkpoint",
			id: requestId,
			expectedRevision: 2,
			leaseId: initial.leaseId,
			checkpoint: "Original checked.",
		});
		if (!("revision" in checkpoint))
			throw new Error("Checkpoint revision missing.");
		await db
			.update(workRequests)
			.set({ leaseUntil: new Date(Date.now() - 1000) })
			.where(eq(workRequests.id, requestId));
		await expect(
			action(firstAgent, {
				action: "requests.submit",
				id: requestId,
				expectedRevision: checkpoint.revision,
				leaseId: initial.leaseId,
				result: "Expired attempt",
			}),
		).rejects.toMatchObject({ code: "conflict" });
		await expect(
			readWorkbench(secondAgent, {
				action: "requests.list",
				organizationId,
				status: "pending",
			}),
		).resolves.toMatchObject({
			items: [
				{ id: requestId, checkpoint: "Original checked.", leaseId: null },
			],
		});
		await expect(
			action(secondAgent, {
				action: "requests.claim",
				id: requestId,
				expectedRevision: checkpoint.revision,
			}),
		).resolves.toMatchObject({
			revision: checkpoint.revision + 1,
			checkpoint: "Original checked.",
		});

		const draft = {
			title: "Test meter",
			description: "Synthetic fixture",
			category: "Meters",
			condition: "Used",
			conditionEvidence: "Test observation",
			quantity: 1,
			saleMode: "unit",
			price: "20.00",
			currency: "USD",
			images: [
				{ assetId: asset.data.id, kind: "actual", rights: "unverified" },
			],
		};
		await apply({
			action: "proposals.create",
			id: proposalId,
			itemId,
			proposal: draft,
		});
		const approval = {
			action: "proposals.review",
			id: proposalId,
			expectedRevision: 1,
			expectedItemRevision: 1,
			decision: "approve",
		};
		await expect(apply(approval)).rejects.toMatchObject({
			code: "validation_error",
		});
		await apply({
			action: "proposals.revise",
			id: proposalId,
			expectedRevision: 1,
			proposal: {
				...draft,
				images: [
					{ assetId: asset.data.id, kind: "actual", rights: "operator-owned" },
				],
			},
		});
		await expect(apply(approval)).rejects.toMatchObject({ code: "conflict" });
		await apply({ ...approval, expectedRevision: 2 });
		const connection = {
			connectionId: randomUUID(),
			origin: "https://receiver.example.test",
			token: "synthetic-fixture-only-token",
		};
		const receiptId = randomUUID();
		const received: string[] = [];
		let releaseFirst: () => void = () => {};
		let reachedReceiver: () => void = () => {};
		const atReceiver = new Promise<void>((resolve) => {
			reachedReceiver = resolve;
		});
		const firstResponse = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		const send = createLoxepDelivery(async (_destination, request) => {
			const manifest = await validateListingZip(request.bytes);
			const digest = createHash("sha256").update(request.bytes).digest("hex");
			expect(manifest).toMatchObject({
				proposalId,
				revision: 2,
				itemRevision: 1,
			});
			expect(manifest.assets[0].sha256).toBe(asset.data.sha256);
			received.push(digest);
			if (received.length === 1) {
				reachedReceiver();
				await firstResponse;
				throw Object.assign(
					new Error("Synthetic receiver disconnected after retaining data"),
					{ code: "ECONNRESET" },
				);
			}
			return Response.json(
				{
					receiptId,
					status: "received",
					idempotencyKey: request.headers["idempotency-key"],
					proposalId,
					revision: 2,
					sha256: digest,
				},
				{ status: 200 },
			);
		});
		const input = {
			organizationId,
			proposalId,
			revision: 2,
			expectedRemoteRevision: "prior-draft-3",
		};
		const first = sendApprovedPackage(actor, input, { connection, send });
		try {
			await Promise.race([
				atReceiver,
				first.then((finished) => {
					throw new Error(
						`The first attempt never reached the receiver: ${finished?.outcome?.outcome === "failed" ? finished.outcome.code : "unexpected receipt"}.`,
					);
				}),
			]);
			await expect(
				sendApprovedPackage(actor, input, { connection, send }),
			).rejects.toMatchObject({ code: "conflict" });
		} finally {
			releaseFirst();
		}
		await expect(first).resolves.toMatchObject({
			status: "failed",
			attempts: 1,
			outcome: { retryable: true },
		});
		await expect(
			sendApprovedPackage(
				actor,
				{ ...input, expectedRemoteRevision: "changed" },
				{ connection, send },
			),
		).rejects.toMatchObject({ code: "conflict" });
		const second = await sendApprovedPackage(actor, input, {
			connection,
			send,
		});
		expect(second).toMatchObject({
			status: "accepted",
			attempts: 2,
			packageHash: received[0],
		});
		expect(received).toEqual([received[0], received[0]]);
		await expect(
			sendApprovedPackage(actor, input, { connection, send }),
		).resolves.toEqual(second);
		expect(received).toHaveLength(2);
		expect(await previewDelivery(actor, input)).toMatchObject({
			files: 1,
			deliveries: [second],
		});
		expect(
			await db
				.select()
				.from(listingDeliveries)
				.where(eq(listingDeliveries.proposalId, proposalId)),
		).toHaveLength(1);
		if (second?.outcome?.outcome !== "accepted")
			throw new Error("Missing immutable acceptance");
		const acceptance = second.outcome;
		const checked = {
			...acceptance.receipt,
			status: "draft_imported",
			remoteDraftId: "fixture-remote-draft",
			remoteRevision: "12",
		};
		const poll = createLoxepReceiptPoll(async () => Response.json(checked));
		await expect(
			refreshDeliveryReceipt({ ...actor, keyId: "fixture-key" }, input, {
				connection,
				poll,
			}),
		).rejects.toMatchObject({ code: "forbidden" });
		const observed = await refreshDeliveryReceipt(actor, input, {
			connection,
			poll,
		});
		expect(observed).toMatchObject({
			outcome: acceptance,
			receiptPoll: { receipt: checked },
		});
		const bad = createLoxepReceiptPoll(async () =>
			Response.json({ ...checked, remoteDraftId: "other-draft" }),
		);
		const invalid = await refreshDeliveryReceipt(actor, input, {
			connection,
			poll: bad,
		});
		expect(invalid.receiptPoll).toMatchObject({
			receipt: checked,
			error: "invalid_receipt",
		});
		const throttled = createLoxepReceiptPoll(
			async () =>
				new Response(null, { status: 429, headers: { "Retry-After": "60" } }),
		);
		const waiting = await refreshDeliveryReceipt(actor, input, {
			connection,
			poll: throttled,
		});
		expect(waiting.receiptPoll?.retryAfter).toBeDefined();
		await expect(
			refreshDeliveryReceipt(actor, input, { connection, poll }),
		).rejects.toMatchObject({ code: "conflict" });

		const [persisted] = await db
			.select()
			.from(listingDeliveries)
			.where(eq(listingDeliveries.id, second.id));
		expect(persisted).toMatchObject({
			status: "accepted",
			outcome: acceptance,
			receiptPoll: { ...waiting.receiptPoll, version: 3 },
		});
		await apply({
			action: "proposals.revise",
			id: proposalId,
			expectedRevision: 2,
			proposal: {
				...draft,
				price: "22.00",
				images: [
					{ assetId: asset.data.id, kind: "actual", rights: "operator-owned" },
				],
			},
		});
		await apply({ ...approval, expectedRevision: 3 });
		const later = await previewDelivery(
			actor,
			{ ...input, revision: 3 },
			connection,
		);
		expect(later.previousDelivery).toMatchObject({
			revision: 2,
			receiptPoll: { receipt: { remoteRevision: "12" } },
		});
		const different = await previewDelivery(
			actor,
			{ ...input, revision: 3 },
			{
				...connection,
				connectionId: randomUUID(),
			},
		);
		expect(different.previousDelivery).toBeNull();
		expect(received).toHaveLength(2);
	}, 20_000);
});
