import { hash } from "node:crypto";
import { expect, it } from "vitest";
import { importSoldRows, soldImportInput } from "./comparable-import";

it("checks retained sale evidence and preserves unavailable prices and independent capture rows", () => {
	const bytes = Buffer.from("Synthetic completed-sale capture");
	const sale = {
		market: "eBay US",
		currency: "USD",
		soldAt: "2026-12-04",
		price: null,
		saleType: "best_offer",
	};
	const input = soldImportInput.parse({
		source: {
			kind: "seller-hub",
			sha256: hash("sha256", bytes),
			observedAt: "2026-12-10",
			retentionBasis: "Synthetic test capture",
		},
		rows: [
			{ ...sale, sourceRow: "line 1" },
			{ ...sale, sourceRow: "line 2", price: "94.50", shipping: "0" },
			{ ...sale, sourceRow: "line 3", price: 94.5 },
			{ ...sale, sourceRow: "line 4", kind: "asking" },
			{ ...sale, sourceRow: "duplicate" },
			{ ...sale, sourceRow: "duplicate" },
		],
	});
	const imported = importSoldRows(input, bytes);
	expect(imported.results).toMatchObject([
		{
			status: "valid",
			comparable: {
				kind: "sold",
				price: null,
				priceCertainty: "unknown",
				shipping: { status: "unknown" },
			},
		},
		{
			status: "valid",
			comparable: {
				kind: "sold",
				price: "94.50",
				priceCertainty: "exact",
				shipping: { status: "free" },
			},
		},
		{ status: "invalid" },
		{ status: "invalid" },
		{ status: "invalid" },
		{ status: "invalid" },
	]);
	expect(importSoldRows(input, bytes)).toEqual(imported);
	expect(() => importSoldRows(input, new Uint8Array(3))).toThrow(
		"source digest",
	);
});
