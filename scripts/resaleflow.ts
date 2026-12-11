import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
	maxAssetBytes,
	overviewSchema,
	readSchema,
	writeSchema,
} from "../src/features/resaleflow/contracts";
import {
	evidenceReadSchema,
	evidenceWriteSchema,
} from "../src/features/resaleflow/evidence-commands";
import {
	createListingZip,
	validateListingZip,
	validateListingManifest,
} from "../src/features/resaleflow/packages";
import { reviewInvoice } from "../src/features/resaleflow/invoice";
import {
	calculateAcquisitionCosts,
	calculateListingEconomics,
} from "../src/features/resaleflow/research-pricing";

import {
	comparableSchema,
	extractProductSource,
	researchPacketSchema,
	summarizeItemComparables,
} from "../src/features/resaleflow/research.server";
import { createAskingResearch } from "../src/features/resaleflow/research-ebay.server";
import { ResearchSourceError, searxngProvider, webSearchInput } from "../src/features/resaleflow/online-research";
import { collectProduct, collectStockImage, productCollectInput, stockCollectInput } from "../src/features/resaleflow/research-collection";
import { importSoldRows, soldImportInput, soldRowInput } from "../src/features/resaleflow/comparable-import";
import { browserCaptureInput, captureBrowserPage } from "../src/features/resaleflow/browser-capture";

const [, , command = "help", ...args] = process.argv;
const maxJson = 1_048_576;
const maxZip = 65 * 1024 * 1024;
const help = {
	version: 1,
	usage: "bun run resaleflow <command> [arguments]",
	auth: ["RESALEFLOW_URL", "RESALEFLOW_API_KEY", "RESALEFLOW_ORG"],
	commands: {
		doctor:
			"Probe application health and, when configured, credential organization access.",
		tools:
			"Print callable workbench operations, side effects and JSON input schemas.",
		workspaces: "List organizations authorized for this credential.",
		pending: "Discover available or expired agent requests in RESALEFLOW_ORG.",
		read: "read <command.json> | use - for stdin",
		write: "write <command.json> | use - for stdin",
		"evidence-read": "evidence-read <command.json> | use - for stdin",
		"evidence-write": "evidence-write <command.json> | use - for stdin",
		upload:
			"upload <batch-id> <file> [group] | derivative: supply original-id and recipe.json after group",
		download: "download <asset-id> <new-output-file>",
		image: "image <operator> [arguments] (local Python toolbox, no credentials)",
		"image-tools": "image-tools [list | doctor | describe <operator> | smoke]",
		"package-export":
			"package-export <proposal-id> <approved-revision> <new-output.zip>",
		"package-validate": "package-validate <listing.zip|listing.json>",
		"invoice-review": "invoice-review <invoice.json>",
		"product-extract":
			"product-extract <source.json> or product-extract <metadata.json> <retained-content-file>",
		"web-search": "web-search <query.json> (uses the configured SearXNG service)",
		"product-collect": "product-collect <source.json> <new-output-file> (public HTTPS, robots checked)",
		"stock-collect": "stock-collect <permission.json> <new-image-file> (authorized retrieval and local image validation)",
		"browser-capture": "browser-capture <capture.json> <new-directory> (operator-selected public resources, offline Chromium)",
		"comps-summarize": "comps-summarize <comparables.json>",
		"sold-import": "sold-import <mapped-observations.json> <retained-evidence-file> (verified local source)",
		"ebay-ask": "ebay-ask <research-packet-or-export.json> <query> [task-id]",
		"price-calculate": "price-calculate <estimate.json>",
		"allocation-calculate": "allocation-calculate <allocation.json>",
	},
	examples: [
		"bun run resaleflow pending",
		"bun run resaleflow read ./inspect-batch.json",
		"bun run resaleflow write ./claim.json",
	],
};
class CliError extends Error {
	constructor(
		readonly exit: number,
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}

function required(value: string | undefined, name: string) {
	if (!value)
		throw new CliError(2, "usage", `Missing ${name}. Run resaleflow help.`);
	return value;
}
function org() {
	return required(process.env.RESALEFLOW_ORG, "RESALEFLOW_ORG");
}
function baseUrl() {
	const url = new URL(process.env.RESALEFLOW_URL ?? "http://127.0.0.1:3000");
	const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (
		(url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		url.pathname !== "/"
	) {
		throw new CliError(
			2,
			"configuration",
			"RESALEFLOW_URL must be a bare HTTPS origin or HTTP loopback origin.",
		);
	}
	return url;
}
async function bytesFrom(stream: ReadableStream<Uint8Array>, limit: number) {
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > limit)
				throw new CliError(
					2,
					"too_large",
					"Input or response exceeds the supported size.",
				);
			chunks.push(value);
		}
		return Buffer.concat(chunks, size);
	} finally {
		void reader.cancel().catch(() => {});
	}
}
async function fileBytes(path: string, limit: number) {
	if (path === "-") {
		const chunks: Buffer[] = [];
		let length = 0;
		for await (const chunk of process.stdin) {
			const bytes = Buffer.from(chunk);
			length += bytes.length;
			if (length > limit)
				throw new CliError(
					2,
					"too_large",
					"Standard input exceeds the supported size.",
				);
			chunks.push(bytes);
		}
		return Buffer.concat(chunks, length);
	}
	const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size > limit)
			throw new CliError(
				2,
				"invalid_file",
				"Choose a regular file within the supported size.",
			);
		const bytes = Buffer.alloc(stat.size + 1);
		let offset = 0;
		while (offset < bytes.length) {
			const { bytesRead } = await file.read(
				bytes,
				offset,
				bytes.length - offset,
				offset,
			);
			if (!bytesRead) break;
			offset += bytesRead;
		}
		if (offset !== stat.size)
			throw new CliError(
				2,
				"invalid_file",
				"Input size changed during the read.",
			);
		return bytes.subarray(0, offset);
	} finally {
		await file.close();
	}
}
function decodeJson(bytes: Uint8Array): unknown {
	return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
async function readJson(path: string | undefined) {
	return decodeJson(
		await fileBytes(required(path, "input JSON path"), maxJson),
	);
}
async function outputFile(path: string | undefined, bytes: Uint8Array) {
	const output = await open(required(path, "new output path"), "wx", 0o600);
	try {
		await output.writeFile(bytes);
	} finally {
		await output.close();
	}
}
async function request(path: string, init?: RequestInit, withKey = true) {
	const headers = new Headers(init?.headers);
	if (withKey) {
		const key = process.env.RESALEFLOW_API_KEY;
		if (!key)
			throw new CliError(
				3,
				"unauthorized",
				"Set RESALEFLOW_API_KEY to a scoped API key.",
			);
		headers.set("X-API-Key", key);
	}
	let response: Response;
	try {
		response = await fetch(new URL(path, baseUrl()), {
			...init,
			headers,
			redirect: "error",
			signal: AbortSignal.timeout(60_000),
		});
	} catch (error) {
		if (error instanceof CliError) throw error;
		throw new CliError(
			5,
			"unavailable",
			"The ResaleFlow endpoint could not be reached.",
		);
	}
	if (response.ok) return response;
	const payload = z
		.object({ error: z.object({ code: z.string(), message: z.string() }) })
		.safeParse(
			response.body ? decodeJson(await bytesFrom(response.body, 65_536)) : null,
		);
	const exit =
		response.status === 401 || response.status === 403
			? 3
			: response.status === 409
				? 4
				: response.status >= 500 || response.status === 429
					? 5
					: 2;
	throw new CliError(
		exit,
		payload.success ? payload.data.error.code : "http_error",
		payload.success
			? payload.data.error.message
			: `Request failed (${response.status}).`,
	);
}
async function responseJson(response: Response) {
	if (!response.body)
		throw new CliError(
			5,
			"unavailable",
			"The endpoint returned an empty response.",
		);
	return decodeJson(await bytesFrom(response.body, 4 * maxJson));
}
async function jsonRequest(path: string, value?: unknown) {
	return responseJson(
		await request(
			path,
			value === undefined
				? undefined
				: {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(value),
					},
		),
	);
}
const api = "/api/v1/resaleflow";
const dataEnvelope = z.object({ data: z.unknown() });
async function downloadAsset(organizationId: string, id: string) {
	const search = new URLSearchParams({
		organizationId,
		id: z.uuid().parse(id),
		download: "1",
	});
	const result = await request(`${api}/assets?${search}`);
	if (!result.body)
		throw new CliError(5, "unavailable", "The asset download was empty.");
	return bytesFrom(result.body, maxAssetBytes);
}

async function run(): Promise<unknown> {
	switch (command) {
		case "help":
		case "--help":
		case "-h":
			return help;
		case "doctor": {
			const health = await responseJson(
				await request("/api/health", undefined, false),
			);
			const credential = process.env.RESALEFLOW_API_KEY
				? z
						.object({ data: z.array(overviewSchema) })
						.parse(await jsonRequest(`${api}/workspaces`)).data
				: null;
			return {
				health,
				availableOrganizations: credential,
				toolbox: "./scripts/resaleflow-tools doctor",
			};
		}
		case "tools": {
			const tools = [
				...[...readSchema.options, ...evidenceReadSchema.options].map(
					(schema) => ({
						action: schema.shape.action.value,
						permission: "resaleflow:read",
						sideEffect: "none",
						input: z.toJSONSchema(schema, { io: "input" }),
					}),
				),
				...[...writeSchema.options, ...evidenceWriteSchema.options]
					.filter(
						(schema) =>
							![
								"requests.respond",
								"requests.review",
								"proposals.review",
							].includes(schema.shape.action.value),
					)
					.map((schema) => ({
						action: schema.shape.action.value,
						permission: "resaleflow:write + organization editor",
						sideEffect: "revisioned application write",
						input: z.toJSONSchema(schema, { io: "input" }),
					})),
			];
			return {
				version: 1,
				tools,
				functions: help.commands,
				researchTools: [
					{ action: "web-search", permission: "configured search provider", sideEffect: "transmits search terms to the provider", input: z.toJSONSchema(webSearchInput, { io: "input" }) },
					{ action: "product-collect", permission: "operator-authorized collection", sideEffect: "retrieves source bytes and creates an exclusive local file", input: z.toJSONSchema(productCollectInput, { io: "input" }) },
					{ action: "stock-collect", permission: "explicit authorization to retrieve media", sideEffect: "retrieves and validates bytes, creating an exclusive local file", input: z.toJSONSchema(stockCollectInput, { io: "input" }) },
					{ action: "browser-capture", permission: "operator-authorized source collection and local Docker", sideEffect: "retrieves explicit sources, renders in a disposable offline container and writes private evidence", input: z.toJSONSchema(browserCaptureInput, { io: "input" }) },
					{ action: "sold-import", permission: "authorized retained completed-sale evidence", sideEffect: "reads two local files and returns comparable candidates", input: z.toJSONSchema(soldImportInput, { io: "input" }), rowInput: z.toJSONSchema(soldRowInput, { io: "input" }) },
				],
				localTools: "bun run resaleflow image-tools list",
				openapi: "/api/openapi.json",
			};
		}
		case "workspaces":
			return jsonRequest(`${api}/workspaces`);
		case "pending":
			return jsonRequest(`${api}/read`, {
				action: "requests.list",
				organizationId: org(),
				status: "pending",
				before: args[0],
			});
		case "read":
		case "write":
		case "evidence-read":
		case "evidence-write": {
			const raw = z
				.record(z.string(), z.unknown())
				.parse(await readJson(args[0]));
			const input = { ...raw, organizationId: raw.organizationId ?? org() };
			const schema = {
				read: readSchema,
				write: writeSchema,
				"evidence-read": evidenceReadSchema,
				"evidence-write": evidenceWriteSchema,
			}[command];
			return jsonRequest(`${api}/${command}`, schema.parse(input));
		}
		case "upload": {
			const batchId = z.uuid().parse(required(args[0], "batch ID"));
			const path = required(args[1], "file");
			const bytes = await fileBytes(path, maxAssetBytes);
			const query = new URLSearchParams({
				organizationId: org(),
				batchId,
				name: path.split("/").at(-1) ?? path,
				group: args[2] ?? "",
			});
			if (args[3]) {
				query.set("originalId", z.uuid().parse(args[3]));
				query.set("recipe", JSON.stringify(await readJson(args[4])));
			}
			return responseJson(
				await request(`${api}/assets?${query}`, {
					method: "POST",
					body: new Uint8Array(bytes),
					headers: { "content-type": "application/octet-stream" },
				}),
			);
		}
		case "download": {
			const bytes = await downloadAsset(org(), required(args[0], "asset ID"));
			await outputFile(args[1], bytes);
			return { written: args[1], bytes: bytes.length };
		}
		case "package-export": {
			const organizationId = org();
			const data = dataEnvelope.parse(
				await jsonRequest(
					`${api}/read`,
					readSchema.parse({
						action: "packages.export",
						organizationId,
						id: required(args[0], "proposal ID"),
						revision: Number(args[1]),
					}),
				),
			).data;
			const zip = await createListingZip(data, (asset) =>
				downloadAsset(organizationId, asset.assetId),
			);
			await outputFile(args[2], zip);
			return { written: args[2], bytes: zip.length };
		}
		case "package-validate": {
			const path = required(args[0], "package path");
			const manifest = path.endsWith(".json")
				? validateListingManifest(await readJson(path))
				: await validateListingZip(await fileBytes(path, maxZip));
			return {
				valid: true,
				verifiedAssetBytes: !path.endsWith(".json"),
				manifest,
			};
		}
		case "product-extract": {
			if (!args[1]) return extractProductSource(await readJson(args[0]));
			const metadata = z
				.record(z.string(), z.unknown())
				.parse(await readJson(args[0]));
			const bytes = await fileBytes(args[1], 2_000_000);
			const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
			return extractProductSource({ ...metadata, content });
		}
		case "web-search":
			return searxngProvider(required(process.env.RESALEFLOW_SEARXNG_URL, "RESALEFLOW_SEARXNG_URL"))
				.search(webSearchInput.parse(await readJson(args[0])));
		case "product-collect": {
			const path = required(args[1], "new output file");
			const result = await collectProduct(productCollectInput.parse(await readJson(args[0])));
			await outputFile(path, result.bytes);
			return { artifact: path, ...result.extraction, retrieval: result.source };
		}
		case "stock-collect": {
			const path = required(args[1], "new image file");
			const { bytes, ...result } = await collectStockImage(stockCollectInput.parse(await readJson(args[0])));
			await outputFile(path, bytes);
			return { artifact: path, ...result };
		}
		case "browser-capture":
			return captureBrowserPage(browserCaptureInput.parse(await readJson(args[0])), required(args[1], "new capture directory"));
		case "comps-summarize": {
			const comparables = z
				.array(comparableSchema)
				.max(2000)
				.parse(await readJson(args[0]));
			return summarizeItemComparables(comparables);
		}
		case "sold-import": {
			const input = soldImportInput.parse(await readJson(args[0]));
			return importSoldRows(input, await fileBytes(required(args[1], "retained evidence file"), maxAssetBytes));
		}
		case "ebay-ask": {
			const environment = z
				.enum(["sandbox", "production"])
				.parse(process.env.RESALEFLOW_EBAY_ENVIRONMENT);
			const clientId = required(
				process.env.RESALEFLOW_EBAY_CLIENT_ID,
				"RESALEFLOW_EBAY_CLIENT_ID",
			);
			const clientSecret = required(
				process.env.RESALEFLOW_EBAY_CLIENT_SECRET,
				"RESALEFLOW_EBAY_CLIENT_SECRET",
			);
			const packetInput = await readJson(args[0]);
			const packet = researchPacketSchema.parse(
				packetInput &&
					typeof packetInput === "object" &&
					"packet" in packetInput
					? packetInput.packet
					: packetInput,
			);
			const query = required(args[1], "eBay Browse query");
			const taskId = required(
				args[2] ?? (packet.tasks.length === 1 ? packet.tasks[0].id : undefined),
				"research task ID",
			);
			try {
				return await createAskingResearch({
					clientId,
					clientSecret,
					environment,
					marketplaceId: process.env.RESALEFLOW_EBAY_MARKETPLACE,
				}).search(packet, {
					taskId,
					query,
					observedAt: new Date().toISOString(),
					resultId: randomUUID(),
				});
			} catch (error) {
				if (error instanceof z.ZodError || error instanceof RangeError)
					throw error;
				throw new CliError(
					5,
					"provider_unavailable",
					"eBay Browse could not complete the active-listing request.",
				);
			}
		}
		case "invoice-review":
			return reviewInvoice(await readJson(args[0]));
		case "price-calculate":
			return calculateListingEconomics(await readJson(args[0]));
		case "allocation-calculate":
			return calculateAcquisitionCosts(await readJson(args[0]));
		case "id":
			return { id: randomUUID() };
		default:
			throw new CliError(2, "usage", "Unknown command. Run resaleflow help.");
	}
}
try {
	if (command === "image" || command === "image-tools") {
		const path = fileURLToPath(new URL("./resaleflow-tools", import.meta.url));
		const toolboxArgs = command === "image" ? ["image", ...args] : args.length ? args : ["list"];
		process.exitCode = await new Promise<number>((resolve, reject) => {
			const job = spawn(path, toolboxArgs, { stdio: "inherit" });
			job.once("error", reject);
			job.once("close", (code, signal) => resolve(code ?? (signal === "SIGINT" ? 130 : 4)));
		});
	} else {
		process.stdout.write(`${JSON.stringify(await run(), null, 2)}\n`);
	}
} catch (error) {
	const expected = error instanceof CliError;
	const sourceFailure = error instanceof ResearchSourceError;
	const validation = error instanceof z.ZodError;
	process.exitCode = expected ? error.exit : sourceFailure && error.code !== "search_configuration" ? 4 : 2;
	process.stderr.write(
		`${JSON.stringify({
			error: {
				code: expected || sourceFailure ? error.code : "validation_error",
				message: expected || sourceFailure
					? error.message
					: "Input or output could not be processed. Check the schema and local path.",
				...(sourceFailure ? { httpStatus: error.httpStatus, retryAfterMs: error.retryAfterMs } : {}),
				...(validation
					? {
							details: error.issues.map((issue) => ({
								path: issue.path.join("."),
								message: issue.message,
							})),
						}
					: {}),
			},
		})}\n`,
	);
}
