import {
	ACQUISITION_COST_KINDS,
	ALLOCATION_BASES,
	breakEvenPrice,
	estimateSale,
	estimateScenarios,
	FEE_BASIS_PARTS,
	FEE_CATEGORIES,
	landedCost,
	ROUNDING_MODES,
	type SaleInput,
} from "@formless63/resale-economics";
import { z } from "zod";

const version = "0.1.0";
const nonNegativeDecimal = z
	.string()
	.regex(/^(?:0|[1-9]\d{0,29})(?:\.\d{1,12})?$/);
const signedDecimal = z
	.string()
	.regex(/^-?(?:0|[1-9]\d{0,29})(?:\.\d{1,12})?$/);
const currency = z.strictObject({
	code: z.string().regex(/^[A-Z]{3}$/),
	exponent: z.int().min(0).max(4),
});
const rounding = z.enum(ROUNDING_MODES);
const identifier = z.string().trim().min(1).max(120);
const quantity = z.int().min(1).max(1_000_000);
const optionalCost = nonNegativeDecimal.nullable().optional();

const feeRule = z.strictObject({
	id: identifier,
	category: z.enum(FEE_CATEGORIES),
	percent: optionalCost,
	basis: z.array(z.enum(FEE_BASIS_PARTS)).max(3).optional(),
	fixed: optionalCost,
	per: z.enum(["order", "unit"]).optional(),
	minimum: optionalCost,
	maximum: optionalCost,
	rounding: rounding.optional(),
	currency: currency.shape.code.optional(),
});

export const listingEconomicsSchema = z.strictObject({
	currency,
	rounding,
	priceBasis: z.enum(["unit", "bundle"]),
	price: nonNegativeDecimal.nullable(),
	quantity,
	orders: quantity.default(1),
	costBasis: signedDecimal.nullable(),
	buyerShipping: nonNegativeDecimal.nullable(),
	postage: nonNegativeDecimal.nullable(),
	packaging: nonNegativeDecimal.nullable(),
	feePolicy: z
		.strictObject({
			reference: z.string().trim().min(1).max(500),
			rules: z.array(feeRule).max(25),
		})
		.nullable(),
	tax: z
		.strictObject({
			amount: nonNegativeDecimal.nullable(),
			remittedBy: z.enum(["marketplace", "seller"]),
		})
		.optional(),
	scenarios: z
		.array(z.strictObject({ name: identifier, price: nonNegativeDecimal }))
		.max(10)
		.default([]),
});

export function calculateListingEconomics(raw: unknown) {
	const assumptions = listingEconomicsSchema.parse(raw);
	const priceKey =
		assumptions.priceBasis === "unit" ? "unitPrice" : "bundlePrice";
	const listing: SaleInput = {
		currency: assumptions.currency,
		rounding: assumptions.rounding,
		[priceKey]: assumptions.price,
		quantity: assumptions.quantity,
		orders: assumptions.orders,
		costBasis: assumptions.costBasis,
		buyerShipping: assumptions.buyerShipping,
		shippingCost: assumptions.postage,
		packaging: assumptions.packaging,
		// An explicit empty rules array means the operator expects no fees.
		fees: assumptions.feePolicy?.rules ?? [
			{ id: "marketplace-fees", category: "marketplace", fixed: null },
		],
		tax: assumptions.tax,
	};
	return {
		libraryVersion: version,
		assumptions,
		estimate: estimateSale(listing),
		breakEven: breakEvenPrice(listing),
		scenarios: estimateScenarios(
			listing,
			assumptions.scenarios.map(({ name, price }) => ({
				name,
				[priceKey]: price,
			})),
		),
	};
}

export const acquisitionCostSchema = z.strictObject({
	currency,
	rounding,
	basis: z.enum(ALLOCATION_BASES),
	reportedTotal: signedDecimal.nullable(),
	lines: z
		.array(
			z.strictObject({
				id: identifier,
				quantity: quantity.nullable(),
				unitCost: optionalCost,
				extendedCost: optionalCost,
				value: optionalCost,
				weight: optionalCost,
				explicitWeight: optionalCost,
			}),
		)
		.min(1)
		.max(250),
	costs: z
		.array(
			z.strictObject({
				id: identifier,
				kind: z.enum(ACQUISITION_COST_KINDS),
				amount: signedDecimal.nullable(),
				capitalized: z.boolean(),
				basis: z.enum(ALLOCATION_BASES).optional(),
				lineId: identifier.optional(),
				currency: currency.shape.code.optional(),
			}),
		)
		.max(254),
});

function minorUnits(amount: string, exponent: number): bigint {
	const negative = amount.startsWith("-");
	const [whole, fraction = ""] = (negative ? amount.slice(1) : amount).split(
		".",
	);
	const magnitude = BigInt(whole + fraction.padEnd(exponent, "0"));
	return negative ? -magnitude : magnitude;
}

export function reconcileExactTotal(
	reportedTotal: string | null,
	computedTotal: string | null,
	exponent: number,
) {
	if (
		reportedTotal !== null &&
		(reportedTotal.split(".")[1]?.length ?? 0) > exponent
	) {
		return "invalid_total_precision";
	}
	if (reportedTotal === null || computedTotal === null) return "unknown";
	return minorUnits(reportedTotal, exponent) ===
		minorUnits(computedTotal, exponent)
		? "matched"
		: "mismatch";
}

export function calculateAcquisitionCosts(raw: unknown) {
	const { reportedTotal, ...assumptions } = acquisitionCostSchema.parse(raw);
	const allocation = landedCost(assumptions);
	const computedTotal =
		allocation.status === "invalid" ? null : allocation.totals.all;
	const status = reconcileExactTotal(
		reportedTotal,
		computedTotal,
		assumptions.currency.exponent,
	);
	return {
		libraryVersion: version,
		basisStatus: "provisional" as const,
		assumptions,
		allocation,
		reconciliation: { reportedTotal, computedTotal, status },
	};
}
