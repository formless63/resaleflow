import { createHash } from "node:crypto";
import {
	canonicalJson,
	type Diagnostic,
	MarketResearchError,
} from "@formless63/market-research";
import { and, desc, eq, lt } from "drizzle-orm";
import type { z } from "zod";
import { appendAuditEvent } from "#/integrations/audit-log/audit.server";
import {
	type createResearchPacketInput,
	type listInvoiceReviewsInput,
	type listResearchPacketsInput,
	type listResearchResultsInput,
	maxResearchResultBytes,
	type readInvoiceReviewInput,
	type readResearchPacketInput,
	type readResearchResultInput,
	type submitInvoiceReviewInput,
	type submitResearchResultInput,
} from "./evidence-contracts";
import {
	invoiceReviews,
	researchPackets,
	researchSubmissions,
} from "./evidence-schema";
import { reviewInvoice } from "./invoice";
import {
	buildItemResearchPacket,
	exportResearchInstructions,
	previewResearchSubmission,
} from "./research.server";
import { intakeAssets, intakeObjects, workingItems } from "./schema";
import type { Transaction } from "./workbench.server";

type Scope = {
	organizationId: string;
	actorId: string;
	actorType?: "user" | "api_key";
};

export class EvidenceError extends Error {
	constructor(
		readonly code: "not_found" | "conflict" | "validation_error",
		message: string,
		readonly diagnostics: Diagnostic[] = [],
	) {
		super(message);
	}
}

function notFound(): never {
	throw new EvidenceError(
		"not_found",
		"Evidence record not found in this organization.",
	);
}

function conflict(message: string): never {
	throw new EvidenceError("conflict", message);
}

async function recordAudit(
	tx: Transaction,
	scope: Scope,
	action: string,
	subjectId: string,
) {
	await appendAuditEvent(tx, {
		actor: { type: scope.actorType ?? "user", id: scope.actorId },
		action: `resaleflow.${action}`,
		subject: { type: "resaleflow", id: subjectId },
		outcome: "success",
		metadata: {},
	});
}

const pageSize = 20;
function page<T extends { id: string }>(rows: T[]) {
	return {
		items: rows.slice(0, pageSize),
		nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
	};
}

function digest(value: string) {
	return createHash("sha256").update(value).digest("hex");
}

function hasNul(value: unknown): boolean {
	if (typeof value === "string") return value.includes("\0");
	if (Array.isArray(value)) return value.some(hasNul);
	return (
		value !== null &&
		typeof value === "object" &&
		Object.entries(value).some(
			([key, entry]) => key.includes("\0") || hasNul(entry),
		)
	);
}

function scopedPacket(organizationId: string, id: string) {
	return and(
		eq(researchPackets.organizationId, organizationId),
		eq(researchPackets.id, id),
	);
}

async function findResearchPacket(
	tx: Transaction,
	organizationId: string,
	id: string,
) {
	const [record] = await tx
		.select({
			stored: researchPackets,
			currentItemRevision: workingItems.revision,
		})
		.from(researchPackets)
		.innerJoin(
			workingItems,
			and(
				eq(workingItems.id, researchPackets.itemId),
				eq(workingItems.organizationId, organizationId),
			),
		)
		.where(scopedPacket(organizationId, id));
	return record;
}

function describePacket(
	record: NonNullable<Awaited<ReturnType<typeof findResearchPacket>>>,
) {
	const { packet, instructions: _instructions, ...metadata } = record.stored;
	return {
		...metadata,
		currentItemRevision: record.currentItemRevision,
		stale: record.currentItemRevision !== metadata.itemRevision,
		...exportResearchInstructions(packet),
	};
}

export async function readResearchPacket(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof readResearchPacketInput>,
) {
	const record = await findResearchPacket(tx, scope.organizationId, input.id);
	if (!record) notFound();
	return describePacket(record);
}

export async function createResearchPacket(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof createResearchPacketInput>,
) {
	const { organizationId } = scope;
	const checkReplay = (
		record: NonNullable<Awaited<ReturnType<typeof findResearchPacket>>>,
	) => {
		if (
			record.stored.itemId !== input.itemId ||
			record.stored.itemRevision !== input.expectedRevision ||
			record.stored.instructions !== input.instructions
		) {
			conflict("This packet ID already has different input.");
		}
		return describePacket(record);
	};
	const existing = await findResearchPacket(tx, organizationId, input.id);
	if (existing) return checkReplay(existing);

	const [item] = await tx
		.select()
		.from(workingItems)
		.where(
			and(
				eq(workingItems.id, input.itemId),
				eq(workingItems.organizationId, organizationId),
			),
		)
		.for("share");
	if (!item) notFound();
	if (item.revision !== input.expectedRevision)
		conflict("The working item has a newer revision.");

	if (hasNul(input.instructions))
		throw new EvidenceError(
			"validation_error",
			"Research instructions contain an unsupported null character.",
		);
	let packet: typeof researchPackets.$inferInsert.packet;
	try {
		packet = buildItemResearchPacket({
			itemId: item.id,
			itemRevision: item.revision,
			title: item.data.title,
			createdAt: new Date(),
			instructions: input.instructions || undefined,
			knownFacts: [
				{
					key: "receipt",
					value: item.data.receipt,
					source: { label: "Working item status" },
				},
				{
					key: "quantity",
					value: item.data.quantity,
					source: { label: "Working item quantity" },
				},
				...(item.data.sku
					? [
							{
								key: "sku",
								value: item.data.sku,
								source: { label: "Operator SKU" },
							},
						]
					: []),
				...(item.data.identifier
					? [
							{
								key: "identifier",
								value: item.data.identifier,
								source: { label: "Working item identifier" },
							},
						]
					: []),
				...(item.data.observations
					? [
							{
								key: "observations",
								value: item.data.observations,
								source: { label: "Working item observations" },
							},
						]
					: []),
			],
		});
	} catch (error) {
		if (!(error instanceof MarketResearchError)) throw error;
		throw new EvidenceError(
			"validation_error",
			"Working item fields could not be represented in a research packet.",
			error.diagnostics,
		);
	}
	const [created] = await tx
		.insert(researchPackets)
		.values({
			id: input.id,
			organizationId,
			itemId: item.id,
			itemRevision: item.revision,
			instructions: input.instructions,
			packet,
			createdBy: scope.actorId,
		})
		.onConflictDoNothing()
		.returning();

	if (!created) {
		const raced = await findResearchPacket(tx, organizationId, input.id);
		if (raced) return checkReplay(raced);
		conflict("The packet ID is unavailable.");
	}
	await recordAudit(tx, scope, "research.packet.create", created.id);
	return describePacket({
		stored: created,
		currentItemRevision: item.revision,
	});
}

export async function listResearchPackets(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof listResearchPacketsInput>,
) {
	const [item] = await tx
		.select({ revision: workingItems.revision })
		.from(workingItems)
		.where(
			and(
				eq(workingItems.id, input.itemId),
				eq(workingItems.organizationId, scope.organizationId),
			),
		);
	if (!item) notFound();
	const rows = await tx
		.select({
			id: researchPackets.id,
			itemId: researchPackets.itemId,
			itemRevision: researchPackets.itemRevision,
			createdAt: researchPackets.createdAt,
			createdBy: researchPackets.createdBy,
		})
		.from(researchPackets)
		.where(
			and(
				eq(researchPackets.organizationId, scope.organizationId),
				eq(researchPackets.itemId, input.itemId),
				input.before ? lt(researchPackets.id, input.before) : undefined,
			),
		)
		.orderBy(desc(researchPackets.id))
		.limit(pageSize + 1);
	return page(
		rows.map((row) => ({ ...row, stale: row.itemRevision !== item.revision })),
	);
}

function projectSubmission(row: typeof researchSubmissions.$inferSelect) {
	const { submittedJson: _submittedJson, ...rest } = row;
	return rest;
}

export async function submitResearchResult(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof submitResearchResultInput>,
) {
	const { organizationId } = scope;
	const findById = async () => {
		const [row] = await tx
			.select()
			.from(researchSubmissions)
			.where(
				and(
					eq(researchSubmissions.organizationId, organizationId),
					eq(researchSubmissions.id, input.id),
				),
			);
		return row;
	};
	const replayById = (row: typeof researchSubmissions.$inferSelect) => {
		if (
			row.packetId !== input.packetId ||
			row.submittedJson !== input.resultJson
		) {
			conflict("This submission ID already has different input.");
		}
		return projectSubmission(row);
	};

	if (Buffer.byteLength(input.resultJson, "utf8") > maxResearchResultBytes) {
		throw new EvidenceError(
			"validation_error",
			"Research result exceeds the UTF-8 byte limit.",
		);
	}
	const existing = await findById();
	if (existing) return replayById(existing);
	const packet = await findResearchPacket(tx, organizationId, input.packetId);
	if (!packet) notFound();

	const preview = previewResearchSubmission(
		packet.stored.packet,
		input.resultJson,
	);
	if (
		preview.status === "rejected" ||
		!preview.result ||
		!preview.resultId ||
		!preview.resultHash
	) {
		const diagnostics = preview.diagnostics.slice(0, 100);
		const codes = [...new Set(diagnostics.map(({ code }) => code))].slice(0, 5);
		throw new EvidenceError(
			"validation_error",
			codes.length
				? `Research result rejected: ${codes.join(", ")}.`
				: "Research result has no retainable observations.",
			diagnostics,
		);
	}
	if (hasNul(preview.result)) {
		throw new EvidenceError(
			"validation_error",
			"Research result contains an unsupported null character.",
		);
	}
	const resultId = preview.resultId;
	const findByResult = async () => {
		const [row] = await tx
			.select()
			.from(researchSubmissions)
			.where(
				and(
					eq(researchSubmissions.organizationId, organizationId),
					eq(researchSubmissions.packetId, input.packetId),
					eq(researchSubmissions.resultId, resultId),
				),
			);
		return row;
	};
	const rejectDuplicateResult = (
		row: typeof researchSubmissions.$inferSelect,
	): never => {
		if (row.resultHash !== preview.resultHash)
			conflict("This research result ID already has different content.");
		return conflict(
			`This result was already retained as submission ${row.id}.`,
		);
	};
	const sameResult = await findByResult();
	if (sameResult) return rejectDuplicateResult(sameResult);

	const [created] = await tx
		.insert(researchSubmissions)
		.values({
			id: input.id,
			organizationId,
			packetId: input.packetId,
			resultId,
			resultHash: preview.resultHash,
			submittedJson: input.resultJson,
			result: preview.result,
			diagnostics: preview.diagnostics,
			status: preview.status,
			createdBy: scope.actorId,
		})
		.onConflictDoNothing()
		.returning();

	if (!created) {
		const byId = await findById();
		if (byId) return replayById(byId);
		const byResult = await findByResult();
		if (byResult) return rejectDuplicateResult(byResult);
		conflict("The submission ID is unavailable.");
	}
	await recordAudit(tx, scope, "research.result.submit", created.id);
	return projectSubmission(created);
}

export async function readResearchResult(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof readResearchResultInput>,
) {
	const [row] = await tx
		.select()
		.from(researchSubmissions)
		.where(
			and(
				eq(researchSubmissions.organizationId, scope.organizationId),
				eq(researchSubmissions.id, input.id),
			),
		);
	if (!row) notFound();
	return row;
}

export async function listResearchResults(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof listResearchResultsInput>,
) {
	if (!(await findResearchPacket(tx, scope.organizationId, input.packetId)))
		notFound();
	const rows = await tx
		.select({
			id: researchSubmissions.id,
			packetId: researchSubmissions.packetId,
			resultId: researchSubmissions.resultId,
			resultHash: researchSubmissions.resultHash,
			status: researchSubmissions.status,
			createdAt: researchSubmissions.createdAt,
			createdBy: researchSubmissions.createdBy,
		})
		.from(researchSubmissions)
		.where(
			and(
				eq(researchSubmissions.organizationId, scope.organizationId),
				eq(researchSubmissions.packetId, input.packetId),
				input.before ? lt(researchSubmissions.id, input.before) : undefined,
			),
		)
		.orderBy(desc(researchSubmissions.id))
		.limit(pageSize + 1);
	return page(rows);
}

export async function submitInvoiceReview(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof submitInvoiceReviewInput>,
) {
	const { organizationId } = scope;
	const { document, assumptions, ...reviewResult } = reviewInvoice(
		input.document,
		input.options,
	);
	const review = { document, assumptions, ...reviewResult };
	if (hasNul(document))
		throw new EvidenceError(
			"validation_error",
			"Invoice review contains an unsupported null character.",
		);
	const assetId = document.source.assetId;
	let inputHash: string;
	try {
		inputHash = digest(canonicalJson({ document, assumptions }));
	} catch {
		throw new EvidenceError(
			"validation_error",
			"Invoice review contains unsupported text.",
		);
	}
	const [asset] = await tx
		.select({ hash: intakeObjects.sha256 })
		.from(intakeAssets)
		.innerJoin(
			intakeObjects,
			and(
				eq(intakeObjects.id, intakeAssets.objectId),
				eq(intakeObjects.organizationId, organizationId),
			),
		)
		.where(
			and(
				eq(intakeAssets.id, assetId),
				eq(intakeAssets.organizationId, organizationId),
			),
		);
	if (!asset) notFound();
	if (asset.hash !== document.source.sha256)
		conflict("The supplied invoice digest differs from the retained source.");

	const findById = async () => {
		const [row] = await tx
			.select()
			.from(invoiceReviews)
			.where(
				and(
					eq(invoiceReviews.organizationId, organizationId),
					eq(invoiceReviews.id, input.id),
				),
			);
		return row;
	};
	const replayById = (row: typeof invoiceReviews.$inferSelect) => {
		if (row.assetId !== assetId || row.inputHash !== inputHash)
			conflict("This review ID already has different input.");
		return row;
	};
	const findByInput = async () => {
		const [row] = await tx
			.select()
			.from(invoiceReviews)
			.where(
				and(
					eq(invoiceReviews.organizationId, organizationId),
					eq(invoiceReviews.assetId, assetId),
					eq(invoiceReviews.inputHash, inputHash),
				),
			);
		return row;
	};
	const existing = await findById();
	if (existing) return replayById(existing);
	const duplicate = await findByInput();
	if (duplicate)
		conflict(`This invoice review was already retained as ${duplicate.id}.`);

	const [created] = await tx
		.insert(invoiceReviews)
		.values({
			id: input.id,
			organizationId,
			assetId,
			inputHash,
			review,
			createdBy: scope.actorId,
		})
		.onConflictDoNothing()
		.returning();
	if (!created) {
		const byId = await findById();
		if (byId) return replayById(byId);
		const byInput = await findByInput();
		if (byInput)
			conflict(`This invoice review was already retained as ${byInput.id}.`);
		conflict("The invoice review ID is unavailable.");
	}
	await recordAudit(tx, scope, "invoice.review.submit", created.id);
	return created;
}

export async function readInvoiceReview(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof readInvoiceReviewInput>,
) {
	const [row] = await tx
		.select()
		.from(invoiceReviews)
		.where(
			and(
				eq(invoiceReviews.organizationId, scope.organizationId),
				eq(invoiceReviews.id, input.id),
			),
		);
	if (!row) notFound();
	return row;
}

export async function listInvoiceReviews(
	tx: Transaction,
	scope: Scope,
	input: z.output<typeof listInvoiceReviewsInput>,
) {
	const rows = await tx
		.select({
			id: invoiceReviews.id,
			assetId: invoiceReviews.assetId,
			inputHash: invoiceReviews.inputHash,
			createdAt: invoiceReviews.createdAt,
			createdBy: invoiceReviews.createdBy,
		})
		.from(invoiceReviews)
		.where(
			and(
				eq(invoiceReviews.organizationId, scope.organizationId),
				input.assetId ? eq(invoiceReviews.assetId, input.assetId) : undefined,
				input.before ? lt(invoiceReviews.id, input.before) : undefined,
			),
		)
		.orderBy(desc(invoiceReviews.id))
		.limit(pageSize + 1);
	return page(rows);
}
