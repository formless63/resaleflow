import { z } from "zod";
import { organizationIdSchema } from "./contracts";

export const deliveryInput = z.strictObject({
	organizationId: organizationIdSchema,
	proposalId: z.uuid(),
	revision: z.int().positive().max(2_147_483_646),
});
export const deliverySendInput = deliveryInput.extend({
	expectedRemoteRevision: z
		.string()
		.trim()
		.regex(/^[A-Za-z0-9_.:-]{1,160}$/)
		.optional(),
});
