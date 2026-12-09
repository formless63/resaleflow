import { ROUNDING_MODES } from "@formless63/resale-economics";
import { z } from "zod";
import {
	calculateAcquisitionCosts,
	reconcileExactTotal,
} from "./research-pricing";

const text = (max: number) => z.string().trim().min(1).max(max);
const amount = z.string().regex(/^(?:0|[1-9]\d{0,29})(?:\.\d{1,12})?$/);
const discount = z
	.string()
	.regex(/^(?:0(?:\.0{1,12})?|-(?:0|[1-9]\d{0,29})(?:\.\d{1,12})?)$/);
const signedAmount = z.string().regex(/^-?(?:0|[1-9]\d{0,29})(?:\.\d{1,12})?$/);
const confidence = z.number().min(0).max(1).nullable().default(null);

const pagePosition = z.strictObject({
	unit: z.enum(["pdf_point", "pixel"]),
	x: z.number().min(0).max(1_000_000),
	y: z.number().min(0).max(1_000_000),
	width: z.number().positive().max(1_000_000),
	height: z.number().positive().max(1_000_000),
});

const sourceReference = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("page"),
		page: z.int().positive().max(20_000),
		box: pagePosition.optional(),
		field: text(80).optional(),
	}),
	z.strictObject({
		kind: z.literal("row"),
		row: z.int().positive().max(1_000_000),
		sheet: text(120).optional(),
		cell: z
			.string()
			.regex(/^[A-Z]{1,3}[1-9]\d{0,6}$/)
			.optional(),
		field: text(80).optional(),
	}),
	z.strictObject({
		kind: z.literal("text"),
		locator: text(250),
		field: text(80).optional(),
	}),
]);

const lineSchema = z.strictObject({
	id: text(100),
	description: text(500),
	supplierPartNumber: text(200).nullable().default(null),
	manufacturerPartNumber: text(200).nullable().default(null),
	gtin: z
		.string()
		.regex(/^\d{8}$|^\d{12,14}$/)
		.nullable()
		.default(null),
	orderedQuantity: z.int().positive().max(1_000_000).nullable(),
	unitPrice: amount.nullable(),
	extendedGoods: amount.nullable(),
	discount: discount.nullable().optional(),
	references: z.array(sourceReference).min(1).max(50),
	confidence,
});

export const invoiceDocumentSchema = z
	.strictObject({
		version: z.literal(1),
		kind: z.enum(["invoice", "receipt", "manifest"]),
		source: z.strictObject({
			assetId: z.uuid(),
			sha256: z.string().regex(/^[a-f0-9]{64}$/),
			method: z.enum([
				"manual",
				"template",
				"pdf_text",
				"ocr",
				"tabular",
				"email",
			]),
			producer: text(120).optional(),
		}),
		supplier: z
			.strictObject({
				name: text(250),
				identifier: text(200).nullable().default(null),
			})
			.nullable(),
		documentNumber: text(200).nullable(),
		documentDate: z.iso.date().nullable(),
		currency: z
			.strictObject({
				code: z.string().regex(/^[A-Z]{3}$/),
				exponent: z.int().min(0).max(4),
			})
			.nullable(),
		totals: z
			.strictObject({
				subtotal: amount.nullable(),
				discount: discount.nullable().optional(),
				freight: amount.nullable().optional(),
				tax: amount.nullable().optional(),
				otherCharges: signedAmount.nullable().optional(),
				total: signedAmount.nullable(),
				references: z.array(sourceReference).min(1).max(50),
			})
			.nullable(),
		lines: z.array(lineSchema).min(1).max(250),
		notes: z.array(text(1_000)).max(30).default([]),
		confidence,
	})
	.superRefine((invoice, context) => {
		const ids = new Set<string>();
		for (const [index, line] of invoice.lines.entries()) {
			if (ids.has(line.id)) {
				context.addIssue({
					code: "custom",
					path: ["lines", index, "id"],
					message: "Each source line must have a unique ID.",
				});
			}
			ids.add(line.id);
		}
	});

export const invoiceReviewOptionsSchema = z.strictObject({
	allocationBasis: z.enum(["cost", "quantity", "equal"]).default("cost"),
	capitalizeTax: z.boolean().default(false),
	rounding: z.enum(ROUNDING_MODES).default("half-up"),
});

export function reviewInvoice(raw: unknown, options: unknown = {}) {
	const document = invoiceDocumentSchema.parse(raw);
	const assumptions = invoiceReviewOptionsSchema.parse(options);
	const totals = document.totals;
	const headerCharges = [
		{
			id: "invoice-discount",
			kind: "discount",
			amount: totals?.discount,
			capitalized: true,
		},
		{
			id: "invoice-freight",
			kind: "freight",
			amount: totals?.freight,
			capitalized: true,
		},
		{
			id: "invoice-tax",
			kind: "tax",
			amount: totals?.tax,
			capitalized: assumptions.capitalizeTax,
		},
		{
			id: "invoice-other",
			kind: "other",
			amount: totals?.otherCharges,
			capitalized: true,
		},
	];
	const lineCharges = document.lines.map(({ id, discount }, index) => ({
		id: `invoice-line-discount-${index + 1}`,
		kind: "discount",
		amount: discount,
		capitalized: true,
		lineId: id,
	}));
	const provisionalCosts =
		document.currency && document.kind !== "manifest"
			? calculateAcquisitionCosts({
					currency: document.currency,
					rounding: assumptions.rounding,
					basis: assumptions.allocationBasis,
					reportedTotal: totals?.total ?? null,
					lines: document.lines.map(
						({ id, orderedQuantity, unitPrice, extendedGoods }) => ({
							id,
							quantity: orderedQuantity,
							unitCost: unitPrice,
							extendedCost: extendedGoods,
						}),
					),
					costs: [...headerCharges, ...lineCharges].filter(
						({ amount }) => amount !== undefined,
					),
				})
			: null;
	const goods =
		provisionalCosts && provisionalCosts.allocation.status !== "invalid"
			? provisionalCosts.allocation.totals.components.goods
			: null;
	const subtotalStatus = document.currency
		? reconcileExactTotal(
				totals?.subtotal ?? null,
				goods,
				document.currency.exponent,
			)
		: "unknown";
	const diagnostics: string[] = [];
	if (!document.currency) diagnostics.push("currency_unknown");
	if (document.kind === "manifest")
		diagnostics.push("manifest_requires_purchase_evidence");
	if (subtotalStatus === "mismatch") diagnostics.push("subtotal_mismatch");
	if (subtotalStatus === "invalid_total_precision")
		diagnostics.push("subtotal_precision");
	if (provisionalCosts?.allocation.status === "invalid")
		diagnostics.push("allocation_invalid");
	if (provisionalCosts?.allocation.status === "incomplete")
		diagnostics.push("allocation_incomplete");
	if (provisionalCosts?.reconciliation.status !== "matched") {
		diagnostics.push(
			`total_${provisionalCosts?.reconciliation.status ?? "unknown"}`,
		);
	}
	return {
		document,
		assumptions,
		receiptStatus: "unverified" as const,
		provisionalCosts,
		subtotal: {
			status: subtotalStatus,
			reported: totals?.subtotal ?? null,
			computed: goods,
		},
		diagnostics,
	};
}
