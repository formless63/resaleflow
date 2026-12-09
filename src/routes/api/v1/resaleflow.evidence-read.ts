import { createFileRoute } from "@tanstack/react-router";
import { evidenceReadApi } from "#/features/resaleflow/evidence-router.server";
export const Route = createFileRoute("/api/v1/resaleflow/evidence-read")({
	server: { handlers: { POST: ({ request }) => evidenceReadApi(request) } },
});
