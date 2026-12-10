import "@tanstack/react-start/server-only";
import { isDeepStrictEqual } from "node:util";
import { isPrivateHost } from "@formless63/provider-http";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { ItemInput, ProposalInput } from "./contracts";
import { intakeAssets } from "./schema";
import type {
	StockApprovalEvidence,
	stockCreateInput,
	stockInspectInput,
	stockListInput,
	stockReviewInput,
} from "./stock-media.contracts";
import { stockMedia, stockMediaRevisions } from "./stock-media-schema";
import {
	type Actor,
	assetsByIds,
	audit,
	conflict,
	invalid,
	notFound,
	scoped,
	type Transaction,
	WorkbenchError,
} from "./workbench.server";

const identifierKey = (value: string) =>
	value.trim().replace(/[a-z]/g, (letter) => letter.toUpperCase());
const pageSize = 30;
const previewTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const currentRights = and(
	eq(stockMediaRevisions.mediaId, stockMedia.id),
	eq(stockMediaRevisions.revision, stockMedia.revision),
);
const presentation = {
	id: stockMedia.id,
	assetId: stockMedia.assetId,
	name: intakeAssets.name,
	sourceHash: stockMedia.sourceHash,
	sourceUrl: stockMedia.sourceUrl,
	productIdentifier: stockMedia.productIdentifier,
	variantEvidence: stockMedia.variantEvidence,
	revision: stockMedia.revision,
	rights: stockMediaRevisions.rights,
	reviewedBy: stockMediaRevisions.createdBy,
	reviewedAt: stockMediaRevisions.createdAt,
	createdAt: stockMedia.createdAt,
};

export async function lockStockMedia(tx: Transaction, organizationId: string) {
	await tx.execute(
		sql`select pg_advisory_xact_lock(hashtextextended('resaleflow-stock-media:' || ${organizationId}, 0))`,
	);
}

export async function listStockMedia(
	actor: Actor,
	input: z.infer<typeof stockListInput>,
) {
	return scoped(actor, input.organizationId, false, async (tx, role) => {
		const key = identifierKey(input.identifier ?? "");
		const rows = await tx
			.select(presentation)
			.from(stockMedia)
			.innerJoin(stockMediaRevisions, currentRights)
			.innerJoin(intakeAssets, eq(stockMedia.assetId, intakeAssets.id))
			.where(
				and(
					eq(stockMedia.organizationId, input.organizationId),
					key ? eq(stockMedia.identifierKey, key) : undefined,
					input.before
						? sql`(${stockMedia.createdAt}, ${stockMedia.id}) < (
					select ${stockMedia.createdAt}, ${stockMedia.id} from ${stockMedia}
					where ${stockMedia.id} = ${input.before} and ${stockMedia.organizationId} = ${input.organizationId}
				)`
						: undefined,
				),
			)
			.orderBy(desc(stockMedia.createdAt), desc(stockMedia.id))
			.limit(pageSize + 1);
		return {
			items: rows.slice(0, pageSize),
			nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
			canEdit: role !== "member",
		};
	});
}

export async function inspectStockMedia(
	actor: Actor,
	input: z.infer<typeof stockInspectInput>,
) {
	return scoped(actor, input.organizationId, false, async (tx) => {
		const [record] = await tx
			.select(presentation)
			.from(stockMedia)
			.innerJoin(stockMediaRevisions, currentRights)
			.innerJoin(intakeAssets, eq(stockMedia.assetId, intakeAssets.id))
			.where(
				and(
					eq(stockMedia.id, input.id),
					eq(stockMedia.organizationId, input.organizationId),
				),
			);
		if (!record) notFound();
		const versions = await tx
			.select()
			.from(stockMediaRevisions)
			.where(eq(stockMediaRevisions.mediaId, record.id))
			.orderBy(desc(stockMediaRevisions.revision))
			.limit(100);
		return { record, versions };
	});
}

export async function registerStockMedia(
	actor: Actor,
	input: z.infer<typeof stockCreateInput>,
) {
	return scoped(actor, input.organizationId, true, async (tx) => {
		const { candidate, organizationId, id } = input;
		if (isPrivateHost(new URL(candidate.sourceUrl).hostname))
			invalid("The source must identify a public website.");
		await lockStockMedia(tx, organizationId);
		const [asset] = await assetsByIds(tx, organizationId, [candidate.assetId]);
		if (!previewTypes.has(asset.mediaType) || asset.originalId) {
			invalid(
				"Choose an original JPEG, PNG or WebP from this organization's Inbox.",
			);
		}
		const [existing] = await tx
			.select()
			.from(stockMedia)
			.where(
				and(
					eq(stockMedia.organizationId, organizationId),
					eq(stockMedia.sourceHash, asset.sha256),
				),
			);
		if (existing) {
			if (
				existing.id === id &&
				isDeepStrictEqual(candidate, {
					assetId: existing.assetId,
					sourceUrl: existing.sourceUrl,
					productIdentifier: existing.productIdentifier,
					variantEvidence: existing.variantEvidence,
				})
			)
				return { id };
			conflict("These source bytes already have a stock-media record.");
		}
		const [created] = await tx
			.insert(stockMedia)
			.values({
				...candidate,
				id,
				organizationId,
				sourceHash: asset.sha256,
				identifierKey: identifierKey(candidate.productIdentifier),
				revision: 1,
				createdBy: actor.keyId ?? actor.userId,
			})
			.onConflictDoNothing()
			.returning({ id: stockMedia.id });
		if (!created) conflict("This stock-media record ID is already in use.");
		await tx.insert(stockMediaRevisions).values({
			mediaId: created.id,
			revision: 1,
			createdBy: actor.keyId ?? actor.userId,
			rights: {
				status: "unverified",
				evidence: "Candidate awaiting a human rights review.",
			},
		});
		await audit(tx, actor, "stock-media.register", created.id, 1);
		return created;
	});
}

export async function reviewStockMedia(
	actor: Actor,
	input: z.infer<typeof stockReviewInput>,
) {
	return scoped(actor, input.organizationId, true, async (tx) => {
		if (actor.keyId)
			throw new WorkbenchError(
				"forbidden",
				"Rights review requires a human session.",
			);
		await lockStockMedia(tx, input.organizationId);
		const [record] = await tx
			.select({ id: stockMedia.id, revision: stockMedia.revision })
			.from(stockMedia)
			.where(
				and(
					eq(stockMedia.id, input.id),
					eq(stockMedia.organizationId, input.organizationId),
				),
			);
		if (!record) notFound();
		if (record.revision !== input.expectedRevision) conflict();
		const revision = record.revision + 1;
		await tx.insert(stockMediaRevisions).values({
			mediaId: record.id,
			revision,
			rights: input.rights,
			createdBy: actor.userId,
		});
		await tx
			.update(stockMedia)
			.set({ revision })
			.where(eq(stockMedia.id, record.id));
		await audit(tx, actor, "stock-media.review", record.id, revision);
		return { id: record.id, revision };
	});
}

type ApprovedAsset = { id: string; originalId: string | null; sha256: string };

export async function stockApprovalAssessment(
	tx: Transaction,
	organizationId: string,
	item: ItemInput,
	proposal: ProposalInput,
	assets: ApprovedAsset[],
) {
	const byId = new Map(assets.map((asset) => [asset.id, asset]));
	const mediaHashes = [...new Set(assets.map((asset) => asset.sha256))];
	const rows = mediaHashes.length
		? await tx
				.select(presentation)
				.from(stockMedia)
				.innerJoin(stockMediaRevisions, currentRights)
				.innerJoin(intakeAssets, eq(stockMedia.assetId, intakeAssets.id))
				.where(
					and(
						eq(stockMedia.organizationId, organizationId),
						inArray(stockMedia.sourceHash, mediaHashes),
					),
				)
		: [];
	const byHash = new Map(rows.map((row) => [row.sourceHash, row]));
	function recordsFor(asset: ApprovedAsset) {
		const source = asset.originalId ? byId.get(asset.originalId) : undefined;
		const hashes = new Set([asset.sha256, source?.sha256]);
		return [...hashes].flatMap((hash) => {
			const row = hash && byHash.get(hash);
			return row ? [row] : [];
		});
	}
	const blockers = new Set<string>();
	const evidence: StockApprovalEvidence[] = [];
	const approvedMedia = new Set<string>();
	for (const image of proposal.images) {
		const asset = byId.get(image.assetId);
		const records = asset ? recordsFor(asset) : [];
		if (image.kind === "actual") {
			if (records.length)
				blockers.add(
					"Stock media cannot be represented as an actual product photo.",
				);
			continue;
		}
		if (records.length !== 1) {
			blockers.add(
				"Register each stock image's original in the Stock media library and resolve any conflicting source records.",
			);
			continue;
		}
		const [record] = records;
		if (
			!item.identifier ||
			identifierKey(item.identifier) !== identifierKey(record.productIdentifier)
		) {
			blockers.add(
				"Stock images must match the working item's exact product or variant identifier.",
			);
			continue;
		}
		if (
			(record.rights.status !== "licensed" &&
				record.rights.status !== "operator-owned") ||
			image.rights !== record.rights.status ||
			image.source !== record.sourceUrl
		) {
			blockers.add(
				"Stock images require current human-verified rights and the exact source URL from the library.",
			);
			continue;
		}
		approvedMedia.add(record.id);
		evidence.push({
			mediaId: record.id,
			revision: record.revision,
			listingAssetId: image.assetId,
			sourceHash: record.sourceHash,
			sourceUrl: record.sourceUrl,
			productIdentifier: record.productIdentifier,
			variantEvidence: record.variantEvidence,
			rights: record.rights,
			reviewedBy: record.reviewedBy,
		});
	}
	if (
		assets.some((asset) =>
			recordsFor(asset).some((record) => !approvedMedia.has(record.id)),
		)
	) {
		blockers.add(
			"Remove stock media linked only as supporting evidence, or select it as a rights-qualified listing image.",
		);
	}
	return { blockers: [...blockers], evidence };
}
