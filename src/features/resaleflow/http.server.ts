import { env } from "#/env";
import { requireApiKey } from "#/integrations/api-platform/principal.server";
import {
	ApiHttpError,
	apiErrorResponse,
	parseJsonBody,
} from "#/integrations/api-platform/responses";
import { auth } from "#/lib/auth";
import { getAsset, uploadAsset } from "./assets.server";
import {
	assetDownloadQuery,
	assetInput,
	readSchema,
	writeSchema,
} from "./contracts";
import {
	type Actor,
	listWorkspaces,
	readWorkbench,
	WorkbenchError,
	writeWorkbench,
} from "./workbench.server";

export async function humanActor(headers: Headers): Promise<Actor> {
	const session = await auth.api.getSession({ headers });
	if (!session?.user)
		throw new ApiHttpError(
			401,
			"unauthorized",
			"Sign in to use the workbench.",
		);
	return { userId: session.user.id };
}
export async function workbenchHttp(run: () => Promise<unknown>) {
	let response: Response;
	try {
		const value = await run();
		response =
			value instanceof Response ? value : Response.json({ data: value });
	} catch (error) {
		if (error instanceof WorkbenchError) {
			const status = {
				forbidden: 403,
				not_found: 404,
				conflict: 409,
				validation_error: 422,
				storage_unavailable: 503,
			}[error.code];
			response = apiErrorResponse(
				new ApiHttpError(status, error.code, error.message),
			);
		} else {
			response = apiErrorResponse(error);
		}
	}
	response.headers.set("Cache-Control", "private, no-store");
	return response;
}

export const workspaceApi = (request: Request) =>
	workbenchHttp(async () =>
		listWorkspaces(await requireApiKey(request, { resaleflow: ["read"] })),
	);
export const readApi = (request: Request) =>
	workbenchHttp(async () => {
		const actor = await requireApiKey(request, { resaleflow: ["read"] });
		return readWorkbench(actor, await parseJsonBody(request, readSchema));
	});
export const writeApi = (request: Request) =>
	workbenchHttp(async () => {
		const actor = await requireApiKey(request, { resaleflow: ["write"] });
		return writeWorkbench(actor, await parseJsonBody(request, writeSchema));
	});

async function fileActor(request: Request, write: boolean) {
	if (request.headers.has("x-api-key"))
		return requireApiKey(request, { resaleflow: [write ? "write" : "read"] });
	if (
		write &&
		request.headers.get("origin") !== new URL(env.APP_BASE_URL).origin
	) {
		throw new ApiHttpError(
			403,
			"forbidden",
			"Uploads require the workbench origin.",
		);
	}
	return humanActor(request.headers);
}
export const uploadApi = (request: Request) =>
	workbenchHttp(async () => {
		const actor = await fileActor(request, true);
		const result = assetInput.safeParse(
			Object.fromEntries(new URL(request.url).searchParams),
		);
		if (!result.success)
			throw new ApiHttpError(
				422,
				"validation_error",
				"Invalid upload metadata.",
			);
		return uploadAsset(actor, result.data, request);
	});
export const assetApi = (request: Request) =>
	workbenchHttp(async () => {
		const actor = await fileActor(request, false);
		const result = assetDownloadQuery.safeParse(
			Object.fromEntries(new URL(request.url).searchParams),
		);
		if (!result.success)
			throw new ApiHttpError(
				422,
				"validation_error",
				"Invalid asset reference.",
			);
		return getAsset(
			actor,
			result.data.organizationId,
			result.data.id,
			Boolean(result.data.download),
		);
	});
