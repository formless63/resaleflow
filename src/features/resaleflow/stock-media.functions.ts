import { createServerFn } from "@tanstack/react-start";
import {
	stockCreateInput,
	stockInspectInput,
	stockListInput,
	stockReviewInput,
} from "./stock-media.contracts";

export const stockList = createServerFn({ method: "POST" })
	.validator(stockListInput)
	.handler(async ({ data }) => {
		const actor = await (
			await import("./session.server")
		).workbenchSessionActor();
		return (await import("./stock-media.server")).listStockMedia(actor, data);
	});
export const stockInspect = createServerFn({ method: "POST" })
	.validator(stockInspectInput)
	.handler(async ({ data }) => {
		const actor = await (
			await import("./session.server")
		).workbenchSessionActor();
		return (await import("./stock-media.server")).inspectStockMedia(
			actor,
			data,
		);
	});
export const stockRegister = createServerFn({ method: "POST" })
	.validator(stockCreateInput)
	.handler(async ({ data }) => {
		const actor = await (
			await import("./session.server")
		).workbenchSessionActor();
		const { WorkbenchError } = await import("./workbench.server");
		try {
			return {
				ok: true as const,
				...(await (
					await import("./stock-media.server")
				).registerStockMedia(actor, data)),
			};
		} catch (error) {
			if (error instanceof WorkbenchError)
				return { ok: false as const, message: error.message };
			throw error;
		}
	});
export const stockReview = createServerFn({ method: "POST" })
	.validator(stockReviewInput)
	.handler(async ({ data }) => {
		const actor = await (
			await import("./session.server")
		).workbenchSessionActor();
		const { WorkbenchError } = await import("./workbench.server");
		try {
			return {
				ok: true as const,
				...(await (
					await import("./stock-media.server")
				).reviewStockMedia(actor, data)),
			};
		} catch (error) {
			if (error instanceof WorkbenchError)
				return { ok: false as const, message: error.message };
			throw error;
		}
	});
