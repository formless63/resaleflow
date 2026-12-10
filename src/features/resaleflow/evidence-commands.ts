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

import {
	stockCreateInput,
	stockInspectInput,
	stockListInput,
} from "./stock-media.contracts";

const organizationId = organizationIdSchema;
export const evidenceReadSchema = z.discriminatedUnion("action", [
	stockListInput.extend({ action: z.literal("stock-media.list") }),
	stockInspectInput.extend({ action: z.literal("stock-media.get") }),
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
	stockCreateInput.extend({ action: z.literal("stock-media.register") }),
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
