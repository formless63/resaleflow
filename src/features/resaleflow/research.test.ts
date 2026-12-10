import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	buildItemResearchPacket,
	comparableSchema,
	compareSubmissions,
	exportResearchInstructions,
	extractProductSource,
	previewResearchSubmission,
	summarizeItemComparables,
} from "./research.server";
import { createAskingResearch } from "./research-ebay.server";
import {
	calculateAcquisitionCosts,
	calculateListingEconomics,
} from "./research-pricing";

const observedAt = "2026-12-09T12:00:00Z";
const item = {
	itemId: "fixture-445",
	title: "Blue bench lamp A35",
	createdAt: observedAt,
};
const packet = buildItemResearchPacket(item);
const task = packet.tasks[0];

describe("working item research", () => {
	it("exports the Netlibs contract and binds research to exact packet content", () => {
		const instructions = exportResearchInstructions(packet);
		expect(instructions.prompt).toContain(packet.contentHash);
		expect(instructions.prompt).toContain(
			"sources you are authorized to access",
		);
		expect(instructions.resultSchema).toHaveProperty("properties");
		const submission = {
			format: "market-research.result",
			version: "2.0",
			packet: { id: packet.id, contentHash: packet.contentHash },
			resultId: "fixture-result",
			completedAt: observedAt,
			evidence: [
				{
					id: "sold-source",
					kind: "document",
					locator: "page 2",
					retrievedAt: observedAt,
				},
			],
			records: [
				{
					taskId: task.id,
					subject: task.subject,
					status: "partial",
					comparables: [
						{
							id: "completed-auction",
							kind: "sold",
							market: "Synthetic auction",
							price: null,
							priceCertainty: "unknown",
							currency: "USD",
							evidenceIds: ["sold-source"],
						},
					],
				},
			],
		};
		const first = previewResearchSubmission(packet, JSON.stringify(submission));
		const replay = previewResearchSubmission(packet, submission);
		expect(first.status).toBe("partial");
		expect(first.accepted[0]?.comparables[0]?.price).toBeNull();
		if (
			!first.resultId ||
			!first.resultHash ||
			!replay.resultId ||
			!replay.resultHash
		) {
			throw new Error("An accepted result must have replay identity.");
		}
		expect(
			compareSubmissions(
				{ resultId: first.resultId, resultHash: first.resultHash },
				{ resultId: replay.resultId, resultHash: replay.resultHash },
			),
		).toBe("identical");
		const changed = buildItemResearchPacket({
			...item,
			instructions: "Check the blue shade.",
		});
		expect(changed.id).toBe(packet.id);
		expect(previewResearchSubmission(changed, submission)).toMatchObject({
			status: "rejected",
			diagnostics: [{ code: "stale_packet" }],
		});
		const invalid = structuredClone(submission);
		invalid.records[0].comparables[0].evidenceIds = ["missing-source"];
		expect(previewResearchSubmission(packet, invalid).status).toBe("rejected");
	});

	it("keeps market evidence type and currency separate and preserves exact fractional medians", () => {
		const basic = {
			market: "Fixture",
			currency: "USD",
			priceCertainty: "exact",
			lotSize: 1,
		};
		const summary = summarizeItemComparables(
			[
				{ ...basic, id: "s1", kind: "sold", price: "10.01" },
				{ ...basic, id: "s2", kind: "sold", price: "10.02" },
				{ ...basic, id: "s3", kind: "sold", price: "50.00", currency: "EUR" },
				{ ...basic, id: "a1", kind: "asking", price: "99.00" },
				{ ...basic, id: "a2", kind: "asking", price: "99.00", lotSize: null },
			].map((entry) => comparableSchema.parse(entry)),
		);
		expect(summary.groups).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					kind: "sold",
					currency: "USD",
					count: 2,
					median: "10.015",
				}),
				expect.objectContaining({
					kind: "sold",
					currency: "EUR",
					count: 1,
					median: "50.00",
				}),
				expect.objectContaining({
					kind: "asking",
					currency: "USD",
					count: 1,
					median: "99.00",
				}),
			]),
		);
	});

	it("extracts retained product content with provenance and unverified image rights", () => {
		const content = `<script type="application/ld+json">
		{"@context":"https://schema.org","@type":"Product","name":"Blue bench lamp","mpn":"A35",
		"image":"/blue.jpg","offers":{"@type":"Offer","price":"125.00","priceCurrency":"USD"}}
		</script><script>throw new Error("page script must not run")</script>`;
		const result = extractProductSource({
			format: "html",
			content,
			url: "https://fixtures.example/products/a35",
			observedAt,
		});
		expect(result.source.contentSha256).toBe(
			createHash("sha256").update(content).digest("hex"),
		);
		expect(result.imageRights).toBe("unverified");
		expect(result.extraction.products[0]).toMatchObject({
			title: "Blue bench lamp",
			identifiers: { mpn: "A35" },
			images: [{ url: "https://fixtures.example/blue.jpg" }],
		});
		expect(() =>
			extractProductSource({
				format: "html",
				content,
				url: "https://user:secret@fixtures.example/products/a35",
				observedAt,
			}),
		).toThrow();
	});
});

describe("provisional economics", () => {
	it("allocates discounts, freight and tax and reconciles against the exact invoice total", () => {
		const source = {
			currency: { code: "USD", exponent: 2 },
			rounding: "half-up",
			basis: "quantity",
			reportedTotal: "206.01",
			lines: [
				{ id: "lamp", quantity: 2, unitCost: "50.00" },
				{ id: "shade", quantity: 4, unitCost: "25.00" },
			],
			costs: [
				{
					id: "discount",
					kind: "discount",
					amount: "-10.00",
					capitalized: true,
				},
				{ id: "freight", kind: "freight", amount: "6.00", capitalized: true },
				{ id: "tax", kind: "tax", amount: "10.01", capitalized: false },
			],
		};
		const result = calculateAcquisitionCosts(source);
		expect(result.basisStatus).toBe("provisional");
		expect(result.reconciliation).toEqual({
			reportedTotal: "206.01",
			computedTotal: "206.01",
			status: "matched",
		});
		expect(result.allocation).toMatchObject({
			status: "complete",
			lines: [{ landedCost: "98.67" }, { landedCost: "97.33" }],
			totals: { all: "206.01", landed: "196.00", nonCapitalized: "10.01" },
		});
		expect(
			calculateAcquisitionCosts({ ...source, reportedTotal: "206.02" })
				.reconciliation.status,
		).toBe("mismatch");
		expect(
			calculateAcquisitionCosts({ ...source, reportedTotal: "206.010" })
				.reconciliation.status,
		).toBe("invalid_total_precision");
	});

	it("computes exact estimates, break-even and alternatives and propagates unknown fees", () => {
		const source = {
			currency: { code: "USD", exponent: 2 },
			rounding: "half-up",
			priceBasis: "unit",
			price: "100.00",
			quantity: 2,
			costBasis: "90.00",
			buyerShipping: "0.00",
			postage: "8.00",
			packaging: "2.00",
			feePolicy: {
				reference: "Synthetic fee assumption",
				rules: [
					{
						id: "fixture",
						category: "marketplace",
						percent: "10",
						basis: ["items"],
					},
				],
			},
			scenarios: [{ name: "Lower price", price: "85.00" }],
		};
		const result = calculateListingEconomics(source);
		expect(result.estimate).toMatchObject({
			status: "complete",
			fees: { total: "20.00" },
			netProceeds: "180.00",
			profit: "80.00",
			marginPercent: "40.00",
			roiPercent: "88.89",
		});
		expect(result.breakEven).toMatchObject({ reachable: true, price: "55.56" });
		expect(result.scenarios[0]).toMatchObject({
			name: "Lower price",
			estimate: { profit: "53.00" },
		});
		expect(
			calculateListingEconomics({ ...source, feePolicy: null }).estimate,
		).toMatchObject({
			status: "incomplete",
			fees: { total: null },
			profit: null,
		});
		expect(
			calculateListingEconomics({ ...source, price: "99.999" }).estimate.status,
		).toBe("invalid");
	});
});

describe("eBay Browse", () => {
	it("uses application credentials and records only asking evidence without conversion", async () => {
		const calls: string[] = [];
		const provider = createAskingResearch({
			environment: "sandbox",
			clientId: "fixture-client",
			clientSecret: "fixture-secret",
			fetch: async (url, init) => {
				const address = new URL(url);
				calls.push(`${init?.method} ${address.pathname}`);
				if (address.pathname.endsWith("/token")) {
					return Response.json({
						access_token: "fixture-application-token",
						expires_in: 7200,
						token_type: "Application Access Token",
					});
				}
				expect(address.searchParams.get("q")).toBe("A35");
				return Response.json({
					itemSummaries: [
						{
							itemId: "v1|110000000001|0",
							title: "Example listing",
							buyingOptions: ["FIXED_PRICE"],
							price: {
								value: "30.00",
								currency: "USD",
								convertedFromValue: "44.00",
								convertedFromCurrency: "CAD",
							},
							shippingOptions: [
								{ shippingCost: { value: "0.00", currency: "USD" } },
							],
							itemWebUrl: "https://market.example/itm/110000000001",
						},
						{ itemId: "v1|110000000002|0", title: "Example unpriced listing" },
					],
					warnings: [{ errorId: 12002, message: "Filter ignored" }],
				});
			},
		});
		const result = await provider.search(packet, {
			taskId: task.id,
			query: "A35",
			observedAt,
			resultId: "fixture-ebay",
		});
		expect(calls).toEqual([
			"POST /identity/v1/oauth2/token",
			"GET /buy/browse/v1/item_summary/search",
		]);
		expect(result.records[0]).toMatchObject({
			status: "partial",
			comparables: [
				{
					kind: "asking",
					soldAt: null,
					currency: "CAD",
					price: "44.00",
					shipping: { status: "unknown" },
					lotSize: null,
				},
			],
			issues: [{ code: "ebay.warning.12002" }, { code: "ebay.unpriced" }],
		});
		expect(result.records[0].facts).toHaveLength(2);
		expect(previewResearchSubmission(packet, result).status).toBe("partial");
		expect(JSON.stringify(result)).not.toContain("fixture-secret");
	});
});
