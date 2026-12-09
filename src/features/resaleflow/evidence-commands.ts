import { z } from "zod";
import { organizationIdSchema } from "./contracts";
import {
	createResearchPacketInput,
	listInvoiceReviewsInput,
	listResearchPacketsInput,
	listResearchResultsInput,
	readInvoiceReviewInput,
	readResearchPacketInput,
	readResearchResultInput,
	submitInvoiceReviewInput,
	submitResearchResultInput,
} from "./evidence-contracts";

const organizationId = organizationIdSchema;
export const evidenceReadSchema = z.discriminatedUnion("action", [
	listResearchPacketsInput.extend({
		action: z.literal("research.packets.list"),
		organizationId,
	}),
	readResearchPacketInput.extend({
		action: z.literal("research.packets.get"),
		organizationId,
	}),
	listResearchResultsInput.extend({
		action: z.literal("research.results.list"),
		organizationId,
	}),
	readResearchResultInput.extend({
		action: z.literal("research.results.get"),
		organizationId,
	}),
	listInvoiceReviewsInput.extend({
		action: z.literal("invoices.list"),
		organizationId,
	}),
	readInvoiceReviewInput.extend({
		action: z.literal("invoices.get"),
		organizationId,
	}),
]);
export const evidenceWriteSchema = z.discriminatedUnion("action", [
	createResearchPacketInput.extend({
		action: z.literal("research.packets.create"),
		organizationId,
	}),
	submitResearchResultInput.extend({
		action: z.literal("research.results.submit"),
		organizationId,
	}),
	submitInvoiceReviewInput.extend({
		action: z.literal("invoices.submit"),
		organizationId,
	}),
]);
