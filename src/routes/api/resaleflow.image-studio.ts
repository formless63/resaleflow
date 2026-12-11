import { createFileRoute } from "@tanstack/react-router";
import { env } from "#/env";
import { humanActor, workbenchHttp } from "#/features/resaleflow/http.server";
import { studioRequest } from "#/features/resaleflow/image-studio-contracts";
import {
	ApiHttpError,
	parseJsonBody,
} from "#/integrations/api-platform/responses";

export const Route = createFileRoute("/api/resaleflow/image-studio")({
	server: {
		handlers: {
			POST: ({ request }) =>
				workbenchHttp(async () => {
					if (
						request.headers.get("origin") !== new URL(env.APP_BASE_URL).origin
					)
						throw new ApiHttpError(
							403,
							"forbidden",
							"Image editing requires the workbench origin.",
						);
					const actor = await humanActor(request.headers);
					const input = await parseJsonBody(request, studioRequest, {
						maxBytes: 40_960,
					});
					if (
						input.action === "saveOptions" ||
						input.action === "saveStatus" ||
						input.action === "queueSave"
					) {
						const { studioBackgroundSave } = await import(
							"#/features/resaleflow/image-studio-jobs.server"
						);
						return studioBackgroundSave(actor, input);
					}
					if (
						input.action === "queueBulkSave" ||
						input.action === "bulkSaveStatus" ||
						input.action === "retryBulkSave"
					) {
						const { studioBulkSave } = await import(
							"#/features/resaleflow/image-studio-jobs.server"
						);
						return studioBulkSave(actor, input);
					}
					const { renderStudioImage } = await import(
						"#/features/resaleflow/image-studio.server"
					);
					return renderStudioImage(actor, input, request.signal);
				}),
		},
	},
});
