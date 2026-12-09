import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import * as dbSchema from "#/db/schema";
import { auditEvents } from "#/integrations/audit-log/schema";
import { organization } from "#/integrations/organizations/schema";
import {
	createResearchPacket,
	listInvoiceReviews,
	listResearchResults,
	readInvoiceReview,
	readResearchPacket,
	readResearchResult,
	submitInvoiceReview,
	submitResearchResult,
} from "./evidence.server";
import { invoiceReviews, researchSubmissions } from "./evidence-schema";
import { invoiceDocumentSchema } from "./invoice";
import {
	intakeAssets,
	intakeBatches,
	intakeObjects,
	itemVersions,
	workingItems,
} from "./schema";

import type { Transaction } from "./workbench.server";

const databaseUrl = process.env.RESALEFLOW_EVIDENCE_TEST_URL;
if (databaseUrl) {
	const url = new URL(databaseUrl);
	if (
		url.protocol !== "postgresql:" ||
		url.hostname !== "127.0.0.1" ||
		url.pathname !== "/resaleflow_evidence_check"
	) {
		throw new Error(
			"Evidence integration tests require a dedicated loopback resaleflow_evidence_check database.",
		);
	}
}

const pool = databaseUrl ? new Pool({ connectionString: databaseUrl }) : null;
const database = pool ? drizzle(pool, { schema: dbSchema }) : null;
function run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
	if (!database) throw new Error("Fixture database required.");
	return database.transaction(work);
}
const actorId = randomUUID();
const at = new Date("2026-12-09T12:00:00Z");

afterAll(async () => {
	await pool?.end();
});

async function createOrganizations() {
	const first = randomUUID();
	const second = randomUUID();
	await database?.insert(organization).values(
		[first, second].map((id) => ({
			id,
			name: "Synthetic evidence fixture",
			slug: id,
			createdAt: at,
		})),
	);
	return {
		scope: { actorId, organizationId: first },
		otherScope: { actorId, organizationId: second },
	};
}

describe.skipIf(!databaseUrl)("persisted ResaleFlow evidence", () => {
	it("binds packets to exact item revisions and records one result across concurrent retries", async () => {
		const { scope, otherScope } = await createOrganizations();
		const itemId = randomUUID();
		const item = {
			title: "Synthetic lamp",
			sku: "F-09",
			identifier: "A-20",
			quantity: 1,
			receipt: "ordered" as const,
			observations: "Written by the synthetic operator.",
			assetIds: [],
			inventoryReference: "",
		};
		await run(async (tx) => {
			await tx.insert(workingItems).values({
				id: itemId,
				organizationId: scope.organizationId,
				revision: 1,
				data: item,
				createdBy: actorId,
			});
			await tx
				.insert(itemVersions)
				.values({ itemId, revision: 1, data: item, createdBy: actorId });
		});
		const packetInput = {
			id: randomUUID(),
			itemId,
			expectedRevision: 1,
			instructions: "",
		};
		const [first, replay] = await Promise.all([
			run((tx) => createResearchPacket(tx, scope, packetInput)),
			run((tx) => createResearchPacket(tx, scope, packetInput)),
		]);
		expect(first.packet).toEqual(replay.packet);
		expect(first.stale).toBe(false);
		expect(first.packet.metadata.itemRevision).toBe("1");
		await expect(
			run((tx) => readResearchPacket(tx, otherScope, { id: first.id })),
		).rejects.toMatchObject({ code: "not_found" });
		await expect(
			run((tx) =>
				createResearchPacket(tx, scope, {
					...packetInput,
					instructions: "Conflicting directions.",
				}),
			),
		).rejects.toMatchObject({ code: "conflict" });

		await run(async (tx) => {
			await tx
				.update(workingItems)
				.set({ revision: 2 })
				.where(eq(workingItems.id, itemId));
			await tx
				.insert(itemVersions)
				.values({ itemId, revision: 2, data: item, createdBy: actorId });
		});
		expect(
			await run((tx) => readResearchPacket(tx, scope, { id: first.id })),
		).toMatchObject({ stale: true, currentItemRevision: 2 });
		await expect(
			run((tx) =>
				createResearchPacket(tx, scope, { ...packetInput, id: randomUUID() }),
			),
		).rejects.toMatchObject({ code: "conflict" });
		const second = await run((tx) =>
			createResearchPacket(tx, scope, {
				...packetInput,
				id: randomUUID(),
				expectedRevision: 2,
			}),
		);
		expect(second.packet.id).toBe(first.packet.id);
		expect(second.packet.contentHash).not.toBe(first.packet.contentHash);

		const result = {
			format: "market-research.result",
			version: "2.0",
			packet: { id: first.packet.id, contentHash: first.packet.contentHash },
			resultId: "synthetic-agent-submission",
			completedAt: at.toISOString(),
			records: [
				{
					taskId: first.packet.tasks[0].id,
					subject: first.packet.tasks[0].subject,
					status: "partial",
					summary: "Further variant review is needed.",
				},
			],
		};
		const input = {
			id: randomUUID(),
			packetId: first.id,
			resultJson: JSON.stringify(result, null, 2),
		};
		await expect(
			run((tx) =>
				submitResearchResult(tx, scope, { ...input, packetId: second.id }),
			),
		).rejects.toMatchObject({
			code: "validation_error",
			diagnostics: [expect.objectContaining({ code: "stale_packet" })],
		});
		const submitted = await Promise.all([
			run((tx) => submitResearchResult(tx, scope, input)),
			run((tx) => submitResearchResult(tx, scope, input)),
		]);
		expect(submitted[0]).toEqual(submitted[1]);
		expect(submitted[0].status).toBe("partial");
		expect(
			await run((tx) => readResearchResult(tx, scope, { id: input.id })),
		).toMatchObject({ submittedJson: input.resultJson });
		await expect(
			run((tx) => readResearchResult(tx, otherScope, { id: input.id })),
		).rejects.toMatchObject({ code: "not_found" });
		await expect(
			run((tx) =>
				submitResearchResult(tx, scope, { ...input, id: randomUUID() }),
			),
		).rejects.toMatchObject({ code: "conflict" });
		await expect(
			run((tx) =>
				submitResearchResult(tx, scope, {
					...input,
					resultJson: JSON.stringify(result),
				}),
			),
		).rejects.toMatchObject({ code: "conflict" });
		expect(
			await run((tx) => listResearchResults(tx, scope, { packetId: first.id })),
		).toMatchObject({ items: [{ id: input.id }], nextCursor: null });
		expect(
			await database
				?.select()
				.from(researchSubmissions)
				.where(eq(researchSubmissions.organizationId, scope.organizationId)),
		).toHaveLength(1);
		expect(
			await database
				?.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.actorId, actorId),
						eq(auditEvents.subjectId, input.id),
					),
				),
		).toHaveLength(1);
	});

	it("cross-checks source assets and retains immutable, provisional invoice reviews", async () => {
		const { scope, otherScope } = await createOrganizations();
		const fixture = invoiceDocumentSchema.parse(
			JSON.parse(
				readFileSync(
					new URL(
						"../../../fixtures/resaleflow/distributor-invoice.json",
						import.meta.url,
					),
					"utf8",
				),
			),
		);
		const batchId = randomUUID();
		const assetId = randomUUID();
		const objectId = randomUUID();
		await run(async (tx) => {
			await tx.insert(intakeBatches).values({
				id: batchId,
				organizationId: scope.organizationId,
				title: "Synthetic distributor batch",
				instructions: "",
				urls: [],
				createdBy: actorId,
			});
			await tx.insert(intakeObjects).values({
				id: objectId,
				organizationId: scope.organizationId,
				sha256: fixture.source.sha256,
				key: "fixture/source.csv",
				mediaType: "text/csv",
				bytes: readFileSync(
					new URL(
						"../../../fixtures/resaleflow/distributor-invoice.csv",
						import.meta.url,
					),
				).length,
			});
			await tx.insert(intakeAssets).values({
				id: assetId,
				organizationId: scope.organizationId,
				batchId,
				objectId,
				name: "source.csv",
				group: "",
				recipe: "",
				createdBy: actorId,
			});
		});
		const document = { ...fixture, source: { ...fixture.source, assetId } };
		const input = { id: randomUUID(), document };
		await expect(
			run((tx) => submitInvoiceReview(tx, otherScope, input)),
		).rejects.toMatchObject({ code: "not_found" });
		await expect(
			run((tx) =>
				submitInvoiceReview(tx, scope, {
					...input,
					document: {
						...document,
						source: { ...document.source, sha256: "0".repeat(64) },
					},
				}),
			),
		).rejects.toMatchObject({ code: "conflict" });
		const [first, replay] = await Promise.all([
			run((tx) => submitInvoiceReview(tx, scope, input)),
			run((tx) => submitInvoiceReview(tx, scope, input)),
		]);
		expect(first).toEqual(replay);
		expect(first.review).toMatchObject({
			receiptStatus: "unverified",
			provisionalCosts: { reconciliation: { status: "matched" } },
		});
		await expect(
			run((tx) => readInvoiceReview(tx, otherScope, { id: first.id })),
		).rejects.toMatchObject({ code: "not_found" });
		await expect(
			run((tx) =>
				submitInvoiceReview(tx, scope, { ...input, id: randomUUID() }),
			),
		).rejects.toMatchObject({ code: "conflict" });
		expect(
			await run((tx) => listInvoiceReviews(tx, scope, { assetId })),
		).toMatchObject({ items: [{ id: first.id }] });
		expect(
			await database
				?.select()
				.from(invoiceReviews)
				.where(eq(invoiceReviews.organizationId, scope.organizationId)),
		).toHaveLength(1);
		expect(
			await database
				?.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.actorId, actorId),
						eq(auditEvents.subjectId, first.id),
					),
				),
		).toHaveLength(1);
	});
});
