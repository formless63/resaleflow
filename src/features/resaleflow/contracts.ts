import { z } from "zod";

const id = z.uuid();
export const organizationIdSchema = z
	.string()
	.min(1)
	.max(128)
	.regex(/^[\w-]+$/);
const organizationId = organizationIdSchema;
const safeText = (value: string) =>
	!value.includes("\0") && !/\p{Cs}/u.test(value);
const text = (max: number) =>
	z.string().trim().min(1).max(max).refine(safeText, "Use valid text.");
const optionalText = (max: number) =>
	z.string().trim().max(max).refine(safeText, "Use valid text.").default("");
const revision = z.number().int().min(1).max(2147483646);
export const maxAssetBytes = 16 * 1024 * 1024;
export const maxPackageAssetBytes = 64 * 1024 * 1024;
export const maxPackageManifestBytes = 256 * 1024;
export const maxPackageAssets = 80;
export const money = z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/);
export const currency = z.string().regex(/^[A-Z]{3}$/);
const webUrl = z
	.url({ protocol: /^https?$/ })
	.max(2048)
	.refine((value) => {
		const url = new URL(value);
		return !url.username && !url.password;
	}, "URL must not contain credentials");

export const batchInput = z.strictObject({
	title: text(140),
	instructions: optionalText(8000),
	urls: z.array(webUrl).max(20).default([]),
});
export const assetUploadQuery = z.strictObject({
	organizationId,
	batchId: id,
	name: text(240),
	group: optionalText(120),
	originalId: id.optional(),
	recipe: optionalText(4000),
});
export const assetInput = assetUploadQuery.refine(
	(input) => Boolean(input.originalId) === Boolean(input.recipe),
	"Derivatives require an original and recipe",
);

export const assetDownloadQuery = z.strictObject({
	organizationId,
	id,
	download: z.literal("1").optional(),
});

export const invoiceLineLink = z.strictObject({
	reviewId: id,
	lineId: text(100),
	quantity: z.int().min(1).max(100000),
});
export const packageInvoiceLine = invoiceLineLink.extend({
	assetId: id,
	documentHash: z.string().regex(/^[0-9a-f]{64}$/),
	reviewHash: z.string().regex(/^[0-9a-f]{64}$/),
	supplierName: z.string().nullable(),
	documentNumber: z.string().nullable(),
	description: z.string(),
	orderedQuantity: z.int().positive(),
	currencyCode: currency.nullable(),
	unitPrice: z.string().nullable(),
});
export const itemInput = z.strictObject({
	title: text(160),
	sku: optionalText(80),
	identifier: optionalText(120),
	quantity: z.number().int().min(1).max(100000),
	receipt: z.enum(["ordered", "received", "verified", "unknown"]),
	observations: optionalText(8000),
	assetIds: z.array(id).max(64).default([]),
	invoiceLines: z.array(invoiceLineLink).max(32).optional(),
	inventoryReference: optionalText(160),
});
export const assignment = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("agent") }),
	z.strictObject({ kind: z.literal("human"), name: text(100) }),
]);
export const requestInput = z.strictObject({
	title: text(140),
	instructions: text(8000),
	assignee: assignment,
	batchId: id.optional(),
	itemId: id.optional(),
});
const requestMutation = { id, expectedRevision: revision };
const leasedRequest = { ...requestMutation, leaseId: id };
export const requestStates = [
	"open",
	"claimed",
	"submitted",
	"closed",
] as const;

const proposalImage = z.strictObject({
	assetId: id,
	kind: z.enum(["actual", "stock"]),
	rights: z.enum(["operator-owned", "licensed", "unverified"]),
	source: optionalText(1000),
});
const positiveDecimal = money.refine(
	(value) => /[1-9]/.test(value),
	"Must be positive",
);
export const proposalInput = z.strictObject({
	title: text(80),
	description: optionalText(12000),
	category: optionalText(100),
	condition: optionalText(100),
	conditionEvidence: optionalText(4000),
	quantity: z.number().int().min(1).max(100000),
	saleMode: z.enum(["unit", "lot", "set"]),
	price: money.nullable(),
	currency,
	alternatives: z
		.array(z.strictObject({ label: text(120), amount: money }))
		.max(10)
		.default([]),
	specifics: z
		.array(z.strictObject({ name: text(100), value: text(200) }))
		.max(50)
		.default([]),
	images: z.array(proposalImage).max(16).default([]),
	package: z
		.strictObject({
			weightGrams: positiveDecimal,
			lengthMm: positiveDecimal,
			widthMm: positiveDecimal,
			heightMm: positiveDecimal,
		})
		.nullable()
		.default(null),
	cost: money.nullable().default(null),
	research: z.array(text(1000)).max(20).default([]),
	questions: z.array(text(1000)).max(20).default([]),
});
export const listingPackageSchema = z.strictObject({
	format: z.literal("resaleflow.listing-package/1"),
	marketplace: z.literal("ebay"),
	proposalId: id,
	revision,
	approvedAt: z.iso.datetime(),
	approvedBy: text(128),
	itemId: id,
	itemRevision: revision,
	item: itemInput,
	listing: proposalInput,
	acquisitionLines: z.array(packageInvoiceLine).max(32).optional(),
	assets: z
		.array(
			z.strictObject({
				assetId: id,
				sha256: z.string().regex(/^[a-f0-9]{64}$/),
				name: text(240),
				mediaType: text(100),
				bytes: z.number().int().positive().max(maxAssetBytes),
				originalId: id.optional(),
				recipe: text(4000).optional(),
			}),
		)
		.min(1)
		.max(maxPackageAssets),
});
export type ListingPackage = z.infer<typeof listingPackageSchema>;

export const overviewSchema = z.strictObject({
	id: organizationId,
	name: z.string(),
	canEdit: z.boolean(),
});

export const readSchema = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("inbox.list"),
		organizationId,
		before: id.optional(),
	}),
	z.strictObject({ action: z.literal("inbox.inspect"), organizationId, id }),
	z.strictObject({
		action: z.literal("items.list"),
		organizationId,
		before: id.optional(),
	}),
	z.strictObject({ action: z.literal("items.inspect"), organizationId, id }),
	z.strictObject({
		action: z.literal("requests.list"),
		organizationId,
		status: z.enum(["all", "pending"]).default("pending"),
		before: id.optional(),
	}),
	z.strictObject({ action: z.literal("requests.inspect"), organizationId, id }),
	z.strictObject({
		action: z.literal("proposals.list"),
		organizationId,
		before: id.optional(),
	}),
	z.strictObject({
		action: z.literal("proposals.inspect"),
		organizationId,
		id,
	}),
	z.strictObject({
		action: z.literal("packages.export"),
		organizationId,
		id,
		revision,
	}),
]);

export const writeSchema = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("inbox.create"),
		organizationId,
		id,
		batch: batchInput,
	}),
	z.strictObject({
		action: z.literal("inbox.regroup"),
		organizationId,
		id,
		batchId: id,
		expectedRevision: z.int().min(0).max(2147483646),
		assetIds: z
			.array(id)
			.min(1)
			.max(64)
			.refine(
				(ids) => new Set(ids).size === ids.length,
				"Select each file once.",
			),
		group: optionalText(120),
	}),
	z.strictObject({
		action: z.literal("items.create"),
		organizationId,
		id,
		item: itemInput,
	}),
	z.strictObject({
		action: z.literal("items.revise"),
		organizationId,
		id,
		expectedRevision: revision,
		item: itemInput,
	}),
	z.strictObject({
		action: z.literal("requests.create"),
		organizationId,
		id,
		request: requestInput,
	}),
	z.strictObject({
		action: z.literal("requests.claim"),
		organizationId,
		...requestMutation,
	}),
	z.strictObject({
		action: z.literal("requests.checkpoint"),
		organizationId,
		...leasedRequest,
		checkpoint: text(8000),
	}),
	z.strictObject({
		action: z.literal("requests.submit"),
		organizationId,
		...leasedRequest,
		result: text(16000),
	}),
	z.strictObject({
		action: z.literal("requests.respond"),
		organizationId,
		...requestMutation,
		result: text(16000),
	}),
	z.strictObject({
		action: z.literal("requests.review"),
		organizationId,
		...requestMutation,
		decision: z.enum(["accept", "revise"]),
		note: text(8000),
	}),
	z.strictObject({
		action: z.literal("proposals.create"),
		organizationId,
		id,
		itemId: id,
		proposal: proposalInput,
	}),
	z.strictObject({
		action: z.literal("proposals.revise"),
		organizationId,
		id,
		expectedRevision: revision,
		proposal: proposalInput,
	}),
	z.strictObject({
		action: z.literal("proposals.review"),
		organizationId,
		id,
		expectedRevision: revision,
		expectedItemRevision: revision,
		decision: z.enum(["approve", "reject"]),
		note: optionalText(8000),
	}),
]);

export type ReadCommand = z.infer<typeof readSchema>;
export type WriteCommand = z.infer<typeof writeSchema>;
export type AssetInput = z.infer<typeof assetInput>;
export type ItemInput = z.infer<typeof itemInput>;
export type ProposalInput = z.infer<typeof proposalInput>;
