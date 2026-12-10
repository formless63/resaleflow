import { z } from "zod";
import { invoiceDocumentSchema, invoiceReviewOptionsSchema } from "./invoice";

const id = z.uuid();
const cursor = { before: id.optional() };
export const maxResearchResultBytes = 512 * 1024;

export const createResearchPacketInput = z.strictObject({
	id,
	itemId: id,
	expectedRevision: z.int().min(1).max(2_147_483_646),
	instructions: z.string().trim().max(8_000).default(""),
});

export const readResearchPacketInput = z.strictObject({ id });
export const listResearchPacketsInput = z.strictObject({
	itemId: id,
	...cursor,
});

export const submitResearchResultInput = z.strictObject({
	id,
	packetId: id,
	resultJson: z.string().min(1).max(maxResearchResultBytes),
});

export const readResearchResultInput = z.strictObject({ id });
export const listResearchResultsInput = z.strictObject({
	packetId: id,
	...cursor,
});

export const submitInvoiceReviewInput = z.strictObject({
	id,
	document: invoiceDocumentSchema,
	options: invoiceReviewOptionsSchema.optional(),
});

export const readInvoiceReviewInput = z.strictObject({ id });
export const listInvoiceReviewsInput = z.strictObject({
	assetId: id.optional(),
	...cursor,
});
