import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";
import { Workbench } from "#/features/resaleflow/workbench";
import { getWorkspaces } from "#/features/resaleflow/workbench.functions";

const views = z.enum(["inbox", "items", "requests", "proposals"]);
const searchSchema = z.object({
	org: z.string().optional(),
	id: z.uuid().optional(),
});
export const Route = createFileRoute("/app/workbench/$view")({
	validateSearch: (value) => searchSchema.parse(value),
	beforeLoad: ({ params }) => {
		const parsed = views.safeParse(params.view);
		if (!parsed.success) throw notFound();
		return { view: parsed.data };
	},
	loader: () => getWorkspaces(),
	component: WorkbenchRoute,
});
function WorkbenchRoute() {
	const { view } = Route.useRouteContext();
	const workspaces = Route.useLoaderData();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();
	const workspace =
		workspaces.find(({ id }) => id === search.org) ?? workspaces[0];
	return (
		<Workbench
			key={`${workspace?.id ?? ""}:${view}`}
			view={view}
			workspaces={workspaces}
			workspace={workspace}
			selected={search.id}
			select={(id) => void navigate({ search: { org: workspace?.id, id } })}
			selectWorkspace={(org) => void navigate({ search: { org } })}
		/>
	);
}
