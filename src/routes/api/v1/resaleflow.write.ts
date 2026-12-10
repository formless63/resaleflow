import { createFileRoute } from "@tanstack/react-router";
import { writeApi } from "#/features/resaleflow/http.server";
export const Route = createFileRoute("/api/v1/resaleflow/write")({
	server: { handlers: { POST: ({ request }) => writeApi(request) } },
});
