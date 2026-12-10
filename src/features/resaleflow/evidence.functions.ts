import { createServerFn } from "@tanstack/react-start";
import { evidenceReadSchema, evidenceWriteSchema } from "./evidence-commands";

export const evidenceRead = createServerFn({ method: "POST" })
	.validator(evidenceReadSchema)
	.handler(async ({ data }) => {
		const { runEvidenceRead } = await import("./evidence-router.server");
		return runEvidenceRead(
			await (await import("./session.server")).workbenchSessionActor(),
			data,
		);
	});
export const evidenceWrite = createServerFn({ method: "POST" })
	.validator(evidenceWriteSchema)
	.handler(async ({ data }) => {
		const { runEvidenceWrite } = await import("./evidence-router.server");
		const { WorkbenchError } = await import("./workbench.server");
		try {
			return {
				ok: true as const,
				data: await runEvidenceWrite(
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
