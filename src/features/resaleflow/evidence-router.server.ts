import type { z } from "zod";
import { requireApiKey } from "#/integrations/api-platform/principal.server";
import { parseJsonBody } from "#/integrations/api-platform/responses";
import {
	createResearchPacket,
	EvidenceError,
	listInvoiceReviews,
	listResearchPackets,
	listResearchResults,
	readInvoiceReview,
	readResearchPacket,
	readResearchResult,
	submitInvoiceReview,
	submitResearchResult,
} from "./evidence.server";
import { evidenceReadSchema, evidenceWriteSchema } from "./evidence-commands";
import { workbenchHttp } from "./http.server";
import {
	inspectStockMedia,
	listStockMedia,
	registerStockMedia,
} from "./stock-media.server";
import { type Actor, scoped, WorkbenchError } from "./workbench.server";

type Read = z.output<typeof evidenceReadSchema>;
type Write = z.output<typeof evidenceWriteSchema>;
function scope(actor: Actor, organizationId: string) {
	return {
		organizationId,
		actorId: actor.keyId ?? actor.userId,
		actorType: actor.keyId ? ("api_key" as const) : ("user" as const),
	};
}
async function normalize<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		if (error instanceof EvidenceError) {
			const message = [
				error.message,
				...error.diagnostics
					.slice(0, 4)
					.map((diagnostic) => diagnostic.message),
			].join(" ");
			throw new WorkbenchError(error.code, message);
		}
		throw error;
	}
}

export function runEvidenceRead(actor: Actor, command: Read) {
	const { action, organizationId } = command;
	if (action === "stock-media.list") return listStockMedia(actor, command);
	if (action === "stock-media.get") return inspectStockMedia(actor, command);
	const context = scope(actor, organizationId);
	return normalize(() =>
		scoped(actor, organizationId, false, async (tx) => {
			switch (action) {
				case "research.packets.list":
					return listResearchPackets(tx, context, command);
				case "research.packets.get":
					return readResearchPacket(tx, context, command);
				case "research.results.list":
					return listResearchResults(tx, context, command);
				case "research.results.get":
					return readResearchResult(tx, context, command);
				case "invoices.list":
					return listInvoiceReviews(tx, context, command);
				case "invoices.get":
					return readInvoiceReview(tx, context, command);
			}
		}),
	);
}

export function runEvidenceWrite(actor: Actor, command: Write) {
	const { action, organizationId } = command;
	if (action === "stock-media.register")
		return registerStockMedia(actor, command);
	const context = scope(actor, organizationId);
	return normalize(() =>
		scoped(actor, organizationId, true, async (tx) => {
			switch (action) {
				case "research.packets.create":
					return createResearchPacket(tx, context, command);
				case "research.results.submit":
					return submitResearchResult(tx, context, command);
				case "invoices.submit":
					return submitInvoiceReview(tx, context, command);
			}
		}),
	);
}

export const evidenceReadApi = (request: Request) =>
	workbenchHttp(async () => {
		const actor = await requireApiKey(request, { resaleflow: ["read"] });
		return runEvidenceRead(
			actor,
			await parseJsonBody(request, evidenceReadSchema),
		);
	});
export const evidenceWriteApi = (request: Request) =>
	workbenchHttp(async () => {
		const actor = await requireApiKey(request, { resaleflow: ["write"] });
		return runEvidenceWrite(
			actor,
			await parseJsonBody(request, evidenceWriteSchema, {
				maxBytes: 1_048_576,
			}),
		);
	});
