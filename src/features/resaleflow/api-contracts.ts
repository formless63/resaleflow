import { z } from "zod";
import {
	type ApiOperation,
	defineApiOperation,
} from "#/integrations/api-platform/contracts";
import { apiErrorSchema } from "#/integrations/api-platform/responses";
import {
	assetDownloadQuery,
	assetUploadQuery,
	batchInput,
	itemInput,
	listingPackageSchema,
	overviewSchema,
	proposalInput,
	readSchema,
	requestInput,
	requestStates,
	writeSchema,
} from "./contracts";

import { evidenceReadSchema, evidenceWriteSchema } from "./evidence-commands";

const errors = Object.fromEntries(
	[
		[400, "Invalid JSON"],
		[401, "Missing or invalid credential"],
		[403, "Insufficient permission"],
		[404, "Record not found"],
		[408, "Request timed out"],
		[409, "Revision or state conflict"],
		[413, "Payload too large"],
		[422, "Invalid request or state"],
		[429, "Credential rate limit exceeded"],
		[500, "Unavailable"],
		[503, "Storage unavailable"],
	].map(([status, description]) => [
		status,
		{ description, schema: apiErrorSchema },
	]),
);

const id = z.uuid();
const timestamp = z.iso.datetime();
const created = { createdAt: timestamp, createdBy: z.string() };
const rev = { revision: z.number().int().positive(), ...created };
const scoped = { id, organizationId: z.string().min(1).max(128), ...created };
const batch = batchInput.extend(scoped);
const grouping = z.object({
	id,
	batchId: id,
	...rev,
	assetIds: z.array(id).min(1).max(64),
	group: z.string().max(120),
});
const asset = z.object({
	id,
	batchId: id,
	name: z.string(),
	group: z.string(),
	originalId: id.nullable(),
	recipe: z.string(),
	createdAt: timestamp,
	bytes: z.number().int(),
	mediaType: z.string(),
	sha256: z.string(),
});
const item = z.object({ ...scoped, revision: rev.revision, data: itemInput });
const proposal = z.object({
	...scoped,
	revision: rev.revision,
	itemId: id,
	data: proposalInput,
	state: z.enum(["draft", "approved", "rejected"]),
});
const request = z.object({
	...scoped,
	revision: rev.revision,
	input: requestInput,
	state: z.enum(requestStates),
	leaseId: id.nullable(),
	leaseUntil: timestamp.nullable(),
	checkpoint: z.string().nullable(),
	result: z.string().nullable(),
	note: z.string().nullable(),
});
const event = z.object({
	requestId: id,
	revision: rev.revision,
	action: z.string(),
	content: z.string().nullable(),
	actor: z.string(),
	createdAt: timestamp,
});
const readResult = z.union([
	...[batch, item, proposal, request].map((schema) =>
		z.object({ items: z.array(schema), nextCursor: id.nullable() }),
	),
	z.object({
		batch,
		groupingRevision: z.int().nonnegative(),
		assets: z.array(asset.extend({ uploadGroup: z.string() })),
	}),
	z.object({ request, events: z.array(event) }),
	z.object({
		workingItem: item,
		itemHistory: z.array(z.object({ ...rev, itemId: id, data: itemInput })),
		sources: z.array(asset),
	}),
	z.object({
		proposal,
		item,
		blockers: z.array(z.string()),
		canReview: z.boolean(),
		versions: z.array(
			z.object({ ...rev, proposalId: id, data: proposalInput }),
		),
		reviews: z.array(
			z.object({
				...rev,
				decision: z.enum(["approve", "reject"]),
				note: z.string(),
			}),
		),
	}),
	listingPackageSchema,
]);
const tag = ["ResaleFlow"];
export const workbenchOperations: ApiOperation[] = [
	defineApiOperation({
		path: "/api/v1/resaleflow/evidence-read",
		method: "POST",
		operationId: "resaleEvidenceRead",
		summary: "Read research, invoice review and stock media evidence",
		tags: tag,
		machineAuth: true,
		permissions: { resaleflow: ["read"] },
		requestBody: evidenceReadSchema,
		responses: {
			...errors,
			200: {
				description:
					"Action-specific research, invoice or stock media evidence",
				schema: z.object({ data: z.json() }),
			},
		},
	}),
	defineApiOperation({
		path: "/api/v1/resaleflow/evidence-write",
		method: "POST",
		operationId: "resaleEvidenceWrite",
		summary:
			"Create a research packet, append evidence or register a stock media candidate",
		tags: tag,
		machineAuth: true,
		permissions: { resaleflow: ["write"] },
		requestBody: evidenceWriteSchema,
		responses: {
			...errors,
			200: {
				description: "Stored evidence or packet",
				schema: z.object({ data: z.json() }),
			},
		},
	}),
	defineApiOperation({
		path: "/api/v1/resaleflow/assets",
		method: "GET",
		operationId: "resaleAssetDownload",
		summary: "Download an authorized source asset",
		tags: tag,
		machineAuth: true,
		permissions: { resaleflow: ["read"] },
		queryParams: assetDownloadQuery,
		responses: { ...errors, 200: { description: "Asset bytes", binary: true } },
	}),
	defineApiOperation({
		path: "/api/v1/resaleflow/assets",
		method: "POST",
		operationId: "resaleAssetUpload",
		summary: "Attach an immutable original or derivative to an intake batch",
		tags: tag,
		machineAuth: true,
		description:
			"Upload file bytes (up to 16 MiB). Derivatives require both originalId and a source-bound recipe (version 1 or 2).",
		permissions: { resaleflow: ["write"] },
		queryParams: assetUploadQuery,
		binaryBody: true,
		responses: {
			...errors,
			200: {
				description: "Deduplicated asset receipt",
				schema: z.object({
					data: z.object({ data: asset, duplicate: z.boolean() }),
				}),
			},
		},
	}),
	defineApiOperation({
		path: "/api/v1/resaleflow/workspaces",
		method: "GET",
		operationId: "resaleWorkspaces",
		summary: "List organizations available to the credential holder",
		tags: tag,
		machineAuth: true,
		permissions: { resaleflow: ["read"] },
		responses: {
			...errors,
			200: {
				description: "Available organizations",
				schema: z.object({ data: z.array(overviewSchema) }),
			},
		},
	}),
	defineApiOperation({
		path: "/api/v1/resaleflow/read",
		method: "POST",
		operationId: "resaleRead",
		summary: "Read workbench records or export an approved manifest",
		tags: tag,
		machineAuth: true,
		permissions: { resaleflow: ["read"] },
		requestBody: readSchema,
		responses: {
			...errors,
			200: {
				description: "Action-specific data",
				schema: z.object({ data: readResult }),
			},
		},
	}),
	defineApiOperation({
		path: "/api/v1/resaleflow/write",
		method: "POST",
		operationId: "resaleWrite",
		summary: "Write workbench records or advance a request lease",
		tags: tag,
		machineAuth: true,
		description:
			"Requires organization owner or administrator membership. Human review actions require a GUI session.",
		permissions: { resaleflow: ["write"] },
		requestBody: writeSchema,
		responses: {
			...errors,
			200: {
				description: "Updated record",
				schema: z.object({
					data: z.union([batch, grouping, item, request, proposal]),
				}),
			},
		},
	}),
];
