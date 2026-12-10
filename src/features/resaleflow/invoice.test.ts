import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { invoiceDocumentSchema, reviewInvoice } from "./invoice";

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

describe("acquisition document review", () => {
	it("retains source references and reconciles ordered merchandise with discounts and freight", () => {
		const review = reviewInvoice(fixture);
		expect(review.receiptStatus).toBe("unverified");
		expect(review.document.source).toEqual(fixture.source);
		expect(review.document.source.sha256).toBe(
			createHash("sha256")
				.update(
					readFileSync(
						new URL(
							"../../../fixtures/resaleflow/distributor-invoice.csv",
							import.meta.url,
						),
					),
				)
				.digest("hex"),
		);
		expect(review.document.lines[0]).toMatchObject({
			orderedQuantity: 2,
			supplierPartNumber: "EC-100",
			manufacturerPartNumber: "BL28-A",
			references: [{ kind: "row", row: 4, sheet: "Invoice", cell: "A4" }],
		});
		expect(review.subtotal).toEqual({
			status: "matched",
			computed: "150.00",
			reported: "150.00",
		});
		expect(review.diagnostics).toEqual([]);
		expect(review.provisionalCosts).toMatchObject({
			basisStatus: "provisional",
			allocation: {
				status: "complete",
				lines: [
					{ landedCost: "59.00" },
					{ landedCost: "62.00" },
					{ landedCost: "31.00" },
				],
				totals: { landed: "152.00", nonCapitalized: "12.00", all: "164.00" },
			},
			reconciliation: { status: "matched" },
		});
		expect(
			reviewInvoice(fixture, { capitalizeTax: true }).provisionalCosts
				?.allocation,
		).toMatchObject({
			totals: { landed: "164.00", nonCapitalized: "0.00", all: "164.00" },
		});
	});

	it("keeps unknown charges and unknown currencies explicit", () => {
		const review = reviewInvoice({
			...fixture,
			totals: { ...fixture.totals, freight: null },
		});
		expect(review.subtotal.status).toBe("matched");
		expect(review.diagnostics).toEqual([
			"allocation_incomplete",
			"total_unknown",
		]);
		expect(review.provisionalCosts?.allocation).toMatchObject({
			totals: { landed: null, all: null },
		});
		const unknownCurrency = reviewInvoice({ ...fixture, currency: null });
		expect(unknownCurrency.diagnostics).toContain("currency_unknown");
		expect(unknownCurrency.provisionalCosts).toBeNull();
		expect(unknownCurrency.subtotal.status).toBe("unknown");
	});

	it("surfaces conflicting amounts and refuses invalid source locators and duplicate line references", () => {
		const totalConflict = reviewInvoice({
			...fixture,
			totals: { ...fixture.totals, subtotal: "151.00", total: "165.00" },
		});
		expect(totalConflict.diagnostics).toEqual([
			"subtotal_mismatch",
			"total_mismatch",
		]);
		const wrongLine = { ...fixture.lines[0], extendedGoods: "62.00" };
		expect(
			reviewInvoice({ ...fixture, lines: [wrongLine] }).diagnostics,
		).toContain("allocation_invalid");
		expect(
			invoiceDocumentSchema.safeParse({
				...fixture,
				lines: [wrongLine, wrongLine],
			}).success,
		).toBe(false);
		expect(
			invoiceDocumentSchema.safeParse({
				...fixture,
				lines: [
					{
						...wrongLine,
						discount: "0.25",
						references: [{ kind: "page", page: 0 }],
					},
				],
			}).success,
		).toBe(false);
	});

	it("retains manifest values as evidence without assigning acquisition costs or receipt status", () => {
		const manifest = reviewInvoice({ ...fixture, kind: "manifest" });
		expect(manifest.diagnostics).toContain(
			"manifest_requires_purchase_evidence",
		);
		expect(manifest.provisionalCosts).toBeNull();
		expect(manifest.receiptStatus).toBe("unverified");
	});
});
