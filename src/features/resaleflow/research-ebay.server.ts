import { createHash } from "node:crypto";
import {
	createEbayClient,
	type EbayClientOptions,
	type EbayListingSummary,
} from "@formless63/ebay-client";
import {
	assertPacket,
	type Comparable,
	comparableSchema,
	type Evidence,
	evidenceSchema,
	type ObservedFact,
	observedFactSchema,
	packetReference,
	RESULT_FORMAT,
	type ResearchPacket,
	researchResultSchema,
	SCHEMA_VERSION,
	timestampSchema,
} from "@formless63/market-research";
import { createRateBudget } from "@formless63/provider-http";
import { z } from "zod";

const searchInput = z.strictObject({
	taskId: z.string().trim().min(1).max(200),
	query: z.string().trim().min(1).max(350),
	observedAt: timestampSchema,
	resultId: z.string().trim().min(1).max(200),
});

type AllowedClientOptions = Pick<
	EbayClientOptions,
	| "clientId"
	| "clientSecret"
	| "environment"
	| "fetch"
	| "marketplaceId"
	| "rateBudget"
>;

function safeListingUrl(raw: string | null): string | null {
	if (!raw) return null;
	try {
		const url = new URL(raw);
		return url.protocol === "https:" &&
			!url.username &&
			!url.password &&
			raw.length <= 4_000
			? url.href
			: null;
	} catch {
		return null;
	}
}

function mapListing(
	row: EbayListingSummary,
	observedAt: string,
	marketplace: string,
): {
	evidence: Evidence;
	fact: ObservedFact;
	comparable: Comparable | null;
} | null {
	const id = createHash("sha256").update(row.itemId).digest("hex").slice(0, 24);
	const evidenceId = `ebay-${id}`;
	const url = safeListingUrl(row.itemUrl);
	const evidence = evidenceSchema.safeParse({
		id: evidenceId,
		kind: url ? "web_page" : "dataset",
		title: row.title?.slice(0, 500) || null,
		url,
		locator: `eBay Browse item ${row.itemId}`,
		retrievedAt: observedAt,
		usage: { restriction: "internal_only" },
	});
	const fact = observedFactSchema.safeParse({
		id: `listing-${id}`,
		key: "ebay.browse.active_listing",
		evidenceIds: [evidenceId],
		observedAt,
		value: {
			itemId: row.itemId,
			legacyItemId: row.legacyItemId,
			marketplaceId: row.marketplaceId ?? marketplace,
			categoryId: row.categoryId,
			conditionId: row.conditionId,
			listedAt: row.listedAt,
			askingPrice: row.askingPrice,
			currentBidPrice: row.currentBidPrice,
			shippingCost: row.shippingCost,
		},
	});
	if (!evidence.success || !fact.success) return null;
	const auctionOnly =
		row.buyingOptions.includes("AUCTION") &&
		!row.buyingOptions.includes("FIXED_PRICE");
	const amount = row.askingPrice ?? (auctionOnly ? row.currentBidPrice : null);
	const price = amount?.convertedFrom ?? amount;
	const shippingAmount = row.shippingCost?.convertedFrom ?? row.shippingCost;
	const shipping =
		shippingAmount && shippingAmount.currency === price?.currency
			? /^0(?:\.0+)?$/.test(shippingAmount.value)
				? { status: "free" as const }
				: { status: "charged" as const, amount: shippingAmount.value }
			: { status: "unknown" as const };
	const comparable = price
		? comparableSchema.safeParse({
				id: `ask-${id}`,
				kind: "asking",
				title: row.title?.slice(0, 500) || null,
				market: "eBay",
				region: row.marketplaceId ?? marketplace,
				saleType: auctionOnly
					? "auction"
					: row.buyingOptions.includes("FIXED_PRICE")
						? "fixed_price"
						: null,
				price: price.value,
				priceCertainty: "exact",
				currency: price.currency,
				condition: row.condition?.slice(0, 120) || null,
				observedAt,
				shipping,
				url,
				evidenceIds: [evidenceId],
				notes: auctionOnly ? "Active auction price at observation time." : null,
			})
		: null;
	return {
		evidence: evidence.data,
		fact: fact.data,
		comparable: comparable?.data ?? null,
	};
}

export function createAskingResearch(options: AllowedClientOptions) {
	const marketplace = options.marketplaceId ?? "EBAY_US";
	const rateBudget =
		options.rateBudget ??
		createRateBudget({ provider: "ebay", capacity: 2, refillPerSecond: 1 });
	const client = createEbayClient({
		...options,
		marketplaceId: marketplace,
		maxResponseBytes: 2_000_000,
		timeoutMs: 12_000,
		rateBudget,
	});

	return {
		async search(packet: ResearchPacket, raw: unknown, signal?: AbortSignal) {
			const input = searchInput.parse(raw);
			const validatedPacket = assertPacket(packet);
			const reference = packetReference(validatedPacket);
			const task = validatedPacket.tasks.find(({ id }) => id === input.taskId);
			if (!task)
				throw new RangeError("The requested task is absent from the packet.");
			const page = await client.searchListings(
				{ query: input.query, limit: 40 },
				{ signal },
			);
			const seen = new Set<string>();
			const mapped = page.listings.flatMap((row) => {
				if (seen.has(row.itemId)) return [];
				seen.add(row.itemId);
				const observation = mapListing(row, input.observedAt, marketplace);
				return observation ? [observation] : [];
			});
			const comparables = mapped.flatMap(({ comparable }) =>
				comparable ? [comparable] : [],
			);
			const issues = page.warnings.map(({ errorId }) => ({
				code: errorId === null ? "ebay.warning" : `ebay.warning.${errorId}`,
				message:
					"eBay reported a search warning. Review the active-listing query before relying on its coverage.",
			}));
			if (page.nextPageToken !== null || page.windowExhausted) {
				issues.push({
					code: "ebay.incomplete",
					message:
						"The search stopped before all matching active listings were reviewed.",
				});
			}
			if (mapped.length < page.rows) {
				issues.push({
					code: "ebay.rows_skipped",
					message:
						"Some source rows were malformed or repeated and were excluded.",
				});
			}
			if (comparables.length < mapped.length) {
				issues.push({
					code: "ebay.unpriced",
					message:
						"Some listings had no usable asking price and currency. Their observations remain as facts.",
				});
			}
			return researchResultSchema.parse({
				format: RESULT_FORMAT,
				version: SCHEMA_VERSION,
				packet: reference,
				resultId: input.resultId,
				completedAt: input.observedAt,
				producedBy: { kind: "service", label: "eBay Browse" },
				evidence: mapped.map(({ evidence }) => evidence),
				records: [
					{
						taskId: task.id,
						subject: task.subject,
						status: "partial",
						facts: mapped.map(({ fact }) => fact),
						comparables,
						issues,
						unresolved: [
							{
								question:
									"Which candidates match the exact variant and condition?",
							},
							{
								question: "What prices did comparable completed sales realize?",
							},
						],
					},
				],
			});
		},
	};
}
