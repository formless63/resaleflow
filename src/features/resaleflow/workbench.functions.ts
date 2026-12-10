import { createServerFn } from "@tanstack/react-start";
import { readSchema, writeSchema } from "./contracts";

export const getWorkspaces = createServerFn({ method: "GET" }).handler(
	async () => {
		const { listWorkspaces } = await import("./workbench.server");
		return listWorkspaces(
			await (await import("./session.server")).workbenchSessionActor(),
		);
	},
);
export const workbenchRead = createServerFn({ method: "POST" })
	.validator(readSchema)
	.handler(async ({ data }) => {
		const { readWorkbench } = await import("./workbench.server");
		return readWorkbench(
			await (await import("./session.server")).workbenchSessionActor(),
			data,
		);
	});
export const workbenchWrite = createServerFn({ method: "POST" })
	.validator(writeSchema)
	.handler(async ({ data }) => {
		const { writeWorkbench, WorkbenchError } = await import(
			"./workbench.server"
		);
		try {
			return {
				ok: true as const,
				data: await writeWorkbench(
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
