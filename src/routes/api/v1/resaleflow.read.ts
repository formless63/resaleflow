import { createFileRoute } from "@tanstack/react-router";
import { readApi } from "#/features/resaleflow/http.server";
export const Route = createFileRoute("/api/v1/resaleflow/read")({
	server: { handlers: { POST: ({ request }) => readApi(request) } },
});
