import { createHash } from "node:crypto";
import {
	comparableSchema,
	createManualComparable,
	dateOrTimeSchema,
} from "@formless63/market-research";
import { z } from "zod";
import { ResearchSourceError } from "./online-research";

export const soldRowInput = z.strictObject({
	sourceRow: z.string().trim().min(1).max(120),
	market: z.string().trim().min(1).max(120),
	soldAt: dateOrTimeSchema,
	price: z.string().trim().max(64).nullable(),
	currency: z
		.string()
		.trim()
		.regex(/^[A-Z]{3}$/),
	shipping: z.string().trim().max(64).optional(),
	lotSize: z.number().int().positive().max(1_000_000).optional(),
	condition: z.string().trim().max(200).optional(),
	variant: z.string().trim().max(300).optional(),
	url: z
		.url({ protocol: /^https?$/ })
		.max(4000)
		.refine((value) => {
			const url = new URL(value);
			return !url.username && !url.password;
		})
		.optional(),
	saleType: comparableSchema.shape.saleType.optional(),
});

export const soldImportInput = z.strictObject({
	source: z.strictObject({
		kind: z.enum(["seller-hub", "authorized-export", "operator-observation"]),
		sha256: z.string().regex(/^[a-f0-9]{64}$/),
		observedAt: dateOrTimeSchema,
		retentionBasis: z.string().trim().min(8).max(1000),
	}),
	// Preserve partial results by parsing each external row independently.
	rows: z.array(z.unknown()).min(1).max(500),
});

type ImportInput = z.output<typeof soldImportInput>;

export function importSoldRows(input: ImportInput, artifact: Uint8Array) {
	const sha256 = createHash("sha256").update(artifact).digest("hex");
	if (sha256 !== input.source.sha256) {
		throw new ResearchSourceError(
			"source_hash_mismatch",
			"The retained sale evidence does not match the source digest.",
		);
	}
	const candidates = input.rows.map((row) => soldRowInput.safeParse(row));
	const keys = new Map<string, number>();
	for (const result of candidates) {
		if (result.success) {
			const key = result.data.sourceRow;
			keys.set(key, (keys.get(key) ?? 0) + 1);
		}
	}
	const results = candidates.map((result, index) => {
		const row = index + 1;
		if (!result.success) {
			return {
				row,
				status: "invalid",
				diagnostics: result.error.issues.map(({ path, message }) => ({
					path,
					message,
				})),
			} as const;
		}
		const { sourceRow, price, ...fields } = result.data;
		if ((keys.get(sourceRow) ?? 0) > 1) {
			return {
				row,
				sourceRow,
				status: "invalid",
				diagnostics: [
					{
						path: ["sourceRow"],
						message: "The capture reference is repeated.",
					},
				],
			} as const;
		}
		const id = createHash("sha256")
			.update(sha256)
			.update("\n")
			.update(sourceRow)
			.digest("hex")
			.slice(0, 32);
		return {
			row,
			sourceRow,
			...createManualComparable({
				...fields,
				id: `observed_${id}`,
				kind: "sold",
				price: price ?? "",
				priceUnknown: price === null,
				observedAt: input.source.observedAt,
			}),
		};
	});
	return { schemaVersion: 1, source: input.source, results };
}
