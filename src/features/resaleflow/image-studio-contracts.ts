import { z } from "zod";
import { organizationIdSchema } from "./contracts";

export const imageDigest = z.string().regex(/^[0-9a-f]{64}$/);
export const studioRecipeEnvelope = z.looseObject({
	schemaVersion: z.union([z.literal(1), z.literal(2)]),
	sourceSha256: imageDigest,
	maskSha256: imageDigest.optional(),
});

const common = z.object({
	organizationId: organizationIdSchema,
	assetId: z.uuid(),
});
const edge = z.number().min(0).max(1);
const recipe = z.object({
	recipe: studioRecipeEnvelope.refine(
		(value) => JSON.stringify(value).length <= 4000,
		"Recipe must fit in the asset provenance record.",
	),
	maskId: z.uuid().optional(),
});
export const studioRequest = z.discriminatedUnion("action", [
	common.extend({ action: z.literal("original") }).strict(),
	common
		.extend({
			action: z.literal("mask"),
			rectangle: z.tuple([edge, edge, edge, edge]),
		})
		.strict(),
	common
		.merge(recipe)
		.extend({ action: z.literal("preview") })
		.strict(),
	common
		.merge(recipe)
		.extend({
			action: z.literal("save"),
			expectedSha256: imageDigest,
		})
		.strict(),
]);

export type StudioRequest = z.infer<typeof studioRequest>;
