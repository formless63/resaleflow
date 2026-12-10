import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { StockMediaLibrary } from "#/features/resaleflow/stock-media";
import { getWorkspaces } from "#/features/resaleflow/workbench.functions";

const search = z.object({
	org: z.string().max(128).optional(),
	id: z.uuid().optional(),
	asset: z.uuid().optional(),
});
export const Route = createFileRoute("/app/stock-media")({
	validateSearch: (value) => search.parse(value),
	loader: () => getWorkspaces(),
	component: StockRoute,
});
function StockRoute() {
	const workspaces = Route.useLoaderData();
	const { org, id, asset } = Route.useSearch();
	const navigate = Route.useNavigate();
	const workspace =
		workspaces.find((entry) => entry.id === org) ?? workspaces[0];
	return (
		<StockMediaLibrary
			key={`${workspace?.id ?? ""}:${asset ?? ""}`}
			workspaces={workspaces}
			workspace={workspace}
			selected={id}
			prefilledAsset={asset}
			select={(selected) =>
				void navigate({ search: { org: workspace?.id, id: selected } })
			}
			selectWorkspace={(organizationId) =>
				void navigate({ search: { org: organizationId } })
			}
		/>
	);
}
