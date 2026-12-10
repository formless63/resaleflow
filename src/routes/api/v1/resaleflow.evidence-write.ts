import { createFileRoute } from "@tanstack/react-router";
import { evidenceWriteApi } from "#/features/resaleflow/evidence-router.server";
export const Route = createFileRoute("/api/v1/resaleflow/evidence-write")({
	server: { handlers: { POST: ({ request }) => evidenceWriteApi(request) } },
});
