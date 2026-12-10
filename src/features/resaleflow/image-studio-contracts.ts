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
export const studioSaveRequest = common
	.merge(recipe)
	.extend({
		action: z.literal("save"),
		expectedSha256: imageDigest,
	})
	.strict();
export const studioRenderRequest = z.discriminatedUnion("action", [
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
	studioSaveRequest,
]);
export const studioRequest = z.union([
	studioRenderRequest,
	common.extend({ action: z.literal("saveOptions") }).strict(),
	common.extend({ action: z.literal("saveStatus"), jobId: z.uuid() }).strict(),
	studioSaveRequest
		.extend({ action: z.literal("queueSave"), jobId: z.uuid() })
		.strict(),
]);
export const studioSaveStatus = z.object({
	jobId: z.uuid(),
	state: z.enum([
		"created",
		"retry",
		"active",
		"completed",
		"cancelled",
		"failed",
	]),
});
export type StudioSaveStatus = z.infer<typeof studioSaveStatus>;
export type StudioRenderRequest = z.infer<typeof studioRenderRequest>;
export type StudioRequest = z.infer<typeof studioRequest>;
