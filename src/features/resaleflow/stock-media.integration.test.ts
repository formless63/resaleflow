import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "#/db";
import { member, organization } from "#/integrations/organizations/schema";
import { itemInput, proposalInput, readSchema, writeSchema } from "./contracts";
import {
	intakeAssets,
	intakeBatches,
	intakeObjects,
	proposalReviews,
} from "./schema";
import {
	inspectStockMedia,
	listStockMedia,
	registerStockMedia,
	reviewStockMedia,
} from "./stock-media.server";
import { readWorkbench, writeWorkbench } from "./workbench.server";

const fixture = process.env.RESALEFLOW_STOCK_TEST === "1";
if (fixture) {
	const url = new URL(process.env.DATABASE_URL ?? "");
	if (
		url.protocol !== "postgresql:" ||
		url.hostname !== "127.0.0.1" ||
		url.pathname !== "/resaleflow_stock_check"
	) {
		throw new Error(
			"Stock-media tests require the dedicated loopback resaleflow_stock_check database.",
		);
	}
}
afterAll(async () => {
	if (fixture) await db.$client.end();
});

async function seed() {
	const organizationId = randomUUID();
	const otherOrganization = randomUUID();
	const batchId = randomUUID();
	const owner = { userId: randomUUID() };
	const viewer = { userId: randomUUID() };
	const at = new Date();
	await db.insert(organization).values([
		{
			id: organizationId,
			name: "Synthetic stock fixture",
			slug: organizationId,
			createdAt: at,
		},
		{
			id: otherOrganization,
			name: "Synthetic foreign fixture",
			slug: otherOrganization,
			createdAt: at,
		},
	]);
	await db.insert(member).values([
		{
			id: randomUUID(),
			organizationId,
			userId: owner.userId,
			role: "owner",
			createdAt: at,
		},
		{
			id: randomUUID(),
			organizationId: otherOrganization,
			userId: owner.userId,
			role: "owner",
			createdAt: at,
		},
		{
			id: randomUUID(),
			organizationId,
			userId: viewer.userId,
			role: "member",
			createdAt: at,
		},
	]);
	await db.insert(intakeBatches).values({
		id: batchId,
		organizationId,
		title: "Stock fixture",
		instructions: "",
		urls: [],
		createdBy: owner.userId,
	});

	async function asset(
		name: string,
		originalId?: string,
		object?: { id: string; sha256: string },
	) {
		const id = randomUUID();
		const sha256 =
			object?.sha256 ?? createHash("sha256").update(id).digest("hex");
		const objectId = object?.id ?? randomUUID();
		if (!object)
			await db.insert(intakeObjects).values({
				id: objectId,
				organizationId,
				sha256,
				key: `synthetic-stock/${id}`,
				mediaType: "image/png",
				bytes: 100,
			});
		await db.insert(intakeAssets).values({
			id,
			organizationId,
			batchId,
			objectId,
			name,
			group: name,
			originalId,
			recipe: originalId ? "Synthetic derivative recipe" : "",
			createdBy: owner.userId,
		});
		return { id, sha256, objectId };
	}
	const actual = await asset("actual.png");
	const stock = await asset("manufacturer.png");
	const duplicate = await asset("duplicate.png", undefined, {
		id: stock.objectId,
		sha256: stock.sha256,
	});
	const derivative = await asset("cropped-reference.png", stock.id);
	return {
		organizationId,
		otherOrganization,
		batchId,
		owner,
		viewer,
		actual,
		stock,
		duplicate,
		derivative,
	};
}

describe.skipIf(!fixture)("stock media and listing approval", () => {
	it("records rights and variants, preserves history and guards exact approval", async () => {
		const {
			organizationId,
			otherOrganization,
			owner,
			viewer,
			actual,
			stock,
			duplicate,
			derivative,
		} = await seed();
		const agent = { ...owner, keyId: randomUUID() };
		const mediaId = randomUUID();
		const candidate = {
			assetId: stock.id,
			sourceUrl: "https://manufacturer.example.test/catalog/ZX42",
			productIdentifier: "ZX-42",
			variantEvidence: "The manufacturer page names ZX-42 in the caption.",
		};
		const register = { organizationId, id: mediaId, candidate };
		await expect(registerStockMedia(agent, register)).resolves.toEqual({
			id: mediaId,
		});
		await expect(registerStockMedia(agent, register)).resolves.toEqual({
			id: mediaId,
		});
		await expect(
			registerStockMedia(agent, {
				...register,
				id: randomUUID(),
				candidate: { ...candidate, assetId: duplicate.id },
			}),
		).rejects.toMatchObject({ code: "conflict" });
		await expect(
			registerStockMedia(agent, {
				...register,
				organizationId: otherOrganization,
			}),
		).rejects.toMatchObject({ code: "not_found" });
		await expect(
			inspectStockMedia(owner, {
				organizationId: otherOrganization,
				id: mediaId,
			}),
		).rejects.toMatchObject({ code: "not_found" });
		await expect(
			listStockMedia(viewer, { organizationId, identifier: "zx-42" }),
		).resolves.toMatchObject({
			canEdit: false,
			items: [{ id: mediaId, rights: { status: "unverified" } }],
		});
		await expect(
			listStockMedia(viewer, { organizationId, identifier: "ZX" }),
		).resolves.toMatchObject({ items: [] });

		const rights = {
			status: "licensed" as const,
			evidence:
				"Synthetic manufacturer license grants eBay use for this variant.",
		};
		const review = { organizationId, id: mediaId, expectedRevision: 1, rights };
		await expect(reviewStockMedia(agent, review)).rejects.toMatchObject({
			code: "forbidden",
		});
		await expect(reviewStockMedia(viewer, review)).rejects.toMatchObject({
			code: "forbidden",
		});

		const itemId = randomUUID();
		const proposalId = randomUUID();
		const item = itemInput.parse({
			title: "Bench meter",
			identifier: "ZX-43",
			quantity: 1,
			receipt: "received",
			assetIds: [actual.id],
		});
		const proposal = proposalInput.parse({
			title: "Bench meter",
			description: "Verified package.",
			category: "Meters",
			condition: "Used",
			conditionEvidence: "Observed actual unit.",
			price: "14.00",
			currency: "USD",
			quantity: 1,
			saleMode: "unit",
			images: [
				{ assetId: actual.id, kind: "actual", rights: "operator-owned" },
				{
					assetId: derivative.id,
					kind: "stock",
					rights: "licensed",
					source: candidate.sourceUrl,
				},
			],
		});
		const write = (command: object) =>
			writeWorkbench(owner, writeSchema.parse({ ...command, organizationId }));
		const approve = (proposalRevision: number, itemRevision: number) =>
			write({
				action: "proposals.review",
				id: proposalId,
				expectedRevision: proposalRevision,
				expectedItemRevision: itemRevision,
				decision: "approve",
			});
		await write({ action: "items.create", id: itemId, item });
		await write({
			action: "proposals.create",
			id: proposalId,
			itemId,
			proposal,
		});
		await expect(approve(1, 1)).rejects.toThrow(
			/exact product or variant identifier/,
		);

		await write({
			action: "items.revise",
			id: itemId,
			expectedRevision: 1,
			item: { ...item, identifier: "ZX-42" },
		});
		await expect(approve(1, 2)).rejects.toThrow(/human-verified rights/);
		await expect(reviewStockMedia(owner, review)).resolves.toEqual({
			id: mediaId,
			revision: 2,
		});
		await expect(reviewStockMedia(owner, review)).rejects.toMatchObject({
			code: "conflict",
		});

		const relabeled = {
			...proposal,
			images: [
				{ assetId: derivative.id, kind: "actual", rights: "operator-owned" },
			],
		};
		await write({
			action: "proposals.revise",
			id: proposalId,
			expectedRevision: 1,
			proposal: relabeled,
		});
		await expect(approve(2, 2)).rejects.toThrow(
			/cannot be represented as an actual product photo/,
		);
		await write({
			action: "proposals.revise",
			id: proposalId,
			expectedRevision: 2,
			proposal,
		});
		await expect(approve(3, 2)).resolves.toMatchObject({
			state: "approved",
			revision: 3,
		});
		const [frozen] = await db
			.select()
			.from(proposalReviews)
			.where(
				and(
					eq(proposalReviews.proposalId, proposalId),
					eq(proposalReviews.revision, 3),
				),
			);
		expect(frozen.stockEvidence).toMatchObject([
			{
				mediaId,
				revision: 2,
				listingAssetId: derivative.id,
				sourceUrl: candidate.sourceUrl,
				sourceHash: stock.sha256,
				rights,
				reviewedBy: owner.userId,
			},
		]);
		expect(frozen.snapshot?.assets.map(({ assetId }) => assetId)).toContain(
			stock.id,
		);

		await reviewStockMedia(owner, {
			...review,
			expectedRevision: 2,
			rights: {
				status: "revoked",
				evidence: "Synthetic permission withdrawn.",
			},
		});
		const history = await inspectStockMedia(owner, {
			organizationId,
			id: mediaId,
		});
		expect(history.versions.map(({ rights }) => rights.status)).toEqual([
			"revoked",
			"licensed",
			"unverified",
		]);
		await write({
			action: "proposals.revise",
			id: proposalId,
			expectedRevision: 3,
			proposal,
		});
		await expect(approve(4, 2)).rejects.toThrow(/human-verified rights/);
		const historical = await readWorkbench(
			owner,
			readSchema.parse({
				action: "packages.export",
				organizationId,
				id: proposalId,
				revision: 3,
			}),
		);
		expect(historical).toMatchObject({
			format: "resaleflow.listing-package/1",
			revision: 3,
		});
	});
});
