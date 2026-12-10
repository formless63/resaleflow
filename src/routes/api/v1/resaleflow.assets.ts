import { createFileRoute } from "@tanstack/react-router";
import { assetApi, uploadApi } from "#/features/resaleflow/http.server";
export const Route = createFileRoute("/api/v1/resaleflow/assets")({
	server: {
		handlers: {
			GET: ({ request }) => assetApi(request),
			POST: ({ request }) => uploadApi(request),
		},
	},
});
