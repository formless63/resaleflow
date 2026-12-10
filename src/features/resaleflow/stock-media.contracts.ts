import { z } from "zod";
import { assetDownloadQuery } from "./contracts";

const scope = assetDownloadQuery.shape.organizationId;
const id = z.uuid();
const revision = z.number().int().min(1).max(2_147_483_646);
const text = (max: number) => z.string().trim().min(1).max(max);

export const stockSourceUrl = z
	.url({ protocol: /^https$/ })
	.max(1000)
	.refine((raw) => {
		const url = new URL(raw);
		return !url.username && !url.password && !url.search && !url.hash;
	}, "Provide a public HTTPS source URL without credentials, query or fragment.");

export const stockCandidateInput = z.strictObject({
	assetId: id,
	sourceUrl: stockSourceUrl,
	productIdentifier: text(120),
	variantEvidence: text(2_000),
});
export const stockRights = z.enum([
	"unverified",
	"licensed",
	"operator-owned",
	"revoked",
]);
export const stockRightsInput = z.strictObject({
	status: stockRights,
	evidence: text(3_000),
});
export const stockListInput = z.strictObject({
	organizationId: scope,
	before: id.optional(),
	identifier: z.string().trim().max(120).optional(),
});
export const stockCreateInput = z.strictObject({
	organizationId: scope,
	id,
	candidate: stockCandidateInput,
});
export const stockReviewInput = z.strictObject({
	organizationId: scope,
	id,
	expectedRevision: revision,
	rights: stockRightsInput,
});
export const stockInspectInput = z.strictObject({ organizationId: scope, id });

export type StockCandidate = z.infer<typeof stockCandidateInput>;
export type StockRights = z.infer<typeof stockRightsInput>;
export type StockApprovalEvidence = {
	mediaId: string;
	revision: number;
	listingAssetId: string;
	sourceHash: string;
	sourceUrl: string;
	productIdentifier: string;
	variantEvidence: string;
	rights: StockRights;
	reviewedBy: string;
};
