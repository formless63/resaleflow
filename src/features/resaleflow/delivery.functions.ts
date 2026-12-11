import { createServerFn } from "@tanstack/react-start";
import { deliveryInput, deliverySendInput } from "./delivery-commands";

export const deliveryPreview = createServerFn({ method: "POST" })
	.validator(deliveryInput)
	.handler(async ({ data }) => {
		const { previewDelivery } = await import("./delivery.server");
		return previewDelivery(
			await (await import("./session.server")).workbenchSessionActor(),
			data,
		);
	});
export const deliverProposal = createServerFn({ method: "POST" })
	.validator(deliverySendInput)
	.handler(async ({ data }) => {
		const { sendApprovedPackage } = await import("./delivery.server");
		const { WorkbenchError } = await import("./workbench.server");
		try {
			return {
				ok: true as const,
				data: await sendApprovedPackage(
					await (await import("./session.server")).workbenchSessionActor(),
					data,
				),
			};
		} catch (error) {
			if (error instanceof WorkbenchError)
				return { ok: false as const, message: error.message };
			throw error;
		}
	});

export const refreshLoxepReceipt = createServerFn({ method: "POST" })
	.validator(deliveryInput)
	.handler(async ({ data }) => {
		const { refreshDeliveryReceipt } = await import("./delivery.server");
		const { WorkbenchError } = await import("./workbench.server");
		try {
			return {
				ok: true as const,
				data: await refreshDeliveryReceipt(
					await (await import("./session.server")).workbenchSessionActor(),
					data,
				),
			};
		} catch (error) {
			if (error instanceof WorkbenchError)
				return { ok: false as const, message: error.message };
			throw error;
		}
	});
