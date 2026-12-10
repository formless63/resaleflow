import { createFileRoute } from "@tanstack/react-router";
import { workspaceApi } from "#/features/resaleflow/http.server";
export const Route = createFileRoute("/api/v1/resaleflow/workspaces")({
	server: { handlers: { GET: ({ request }) => workspaceApi(request) } },
});
