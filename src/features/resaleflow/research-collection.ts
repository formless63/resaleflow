import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:https";
import type { LookupFunction } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { isPrivateHost, parseRetryAfter } from "@formless63/provider-http";
import robotsParser from "robots-parser";
import { z } from "zod";
import {
	publicResearchUrl,
	ResearchSourceError,
	sourceStatusError,
} from "./online-research";
import { extractProductSource, productSourceSchema } from "./research.server";

const userAgent = "ResaleFlowResearch";
const formats = productSourceSchema.options.flatMap((option) => {
	const schema = option.shape.format;
	return "options" in schema ? schema.options : [schema.value];
});
export const productCollectInput = z.strictObject({
	url: z.string().max(4000),
	format: z.enum(formats).default("html"),
	currency: z
		.string()
		.regex(/^[A-Z]{3}$/)
		.optional(),
});

export const stockCollectInput = z.strictObject({
	url: z.string().max(4000),
	retrievalAuthorized: z.literal(true),
	permissionBasis: z.string().trim().min(8).max(1500),
});

const stockImageFormats = {
	"image/jpeg": "JPEG",
	"image/png": "PNG",
	"image/webp": "WEBP",
} as const;

const inspectedImage = z.object({
	width: z.number().int().positive(),
	height: z.number().int().positive(),
	image: z.object({ format: z.string() }),
	source: z.object({ sha256: z.string() }),
});

type Address = Awaited<ReturnType<typeof lookupAll>>[number];
const lookupAll = (hostname: string) => lookup(hostname, { all: true });

export function screenedLookup(
	resolve: (hostname: string) => Promise<Address[]> = lookupAll,
): LookupFunction {
	return (hostname, options, callback) => {
		void resolve(hostname).then(
			(records) => {
				// Only route to screened IPv4 addresses. A mixed answer containing any
				// private address is rejected before a socket can connect.
				const safe = records.filter(({ family }) => family === 4);
				if (
					!safe.length ||
					records.some(({ address }) => isPrivateHost(address))
				) {
					callback(
						new ResearchSourceError(
							"unsafe_dns",
							"The source did not resolve exclusively to public addresses with IPv4 available.",
						),
						"",
					);
				} else if (options.all) {
					callback(null, safe);
				} else {
					callback(null, safe[0].address, 4);
				}
			},
			(error) => callback(error, ""),
		);
	};
}

type WorkerResponse = {
	status: number;
	mediaType: string;
	retryAfterMs: number | null;
	bytes: Buffer;
};
type Transport = (
	url: URL,
	types: readonly string[],
	maxBytes: number,
	signal: AbortSignal,
) => Promise<WorkerResponse>;

function readSource(
	url: URL,
	types: readonly string[],
	maxBytes: number,
	signal: AbortSignal,
): ReturnType<Transport> {
	return new Promise((resolve, reject) => {
		const req = request(
			url,
			{
				agent: false,
				signal,
				lookup: screenedLookup(),
				rejectUnauthorized: true,
				maxHeaderSize: 8192,
				headers: {
					Accept: types.join(", "),
					"Accept-Encoding": "identity",
					"User-Agent": userAgent,
				},
			},
			(response) => {
				void (async () => {
					const status = response.statusCode ?? 0;
					const mediaType =
						response.headers["content-type"]
							?.split(";")[0]
							?.trim()
							.toLowerCase() ?? "";
					const retryAfterMs = parseRetryAfter(
						response.headers["retry-after"] ?? null,
					);
					if (status !== 200) {
						resolve({
							status,
							mediaType,
							retryAfterMs,
							bytes: Buffer.alloc(0),
						});
						return;
					}
					if (
						!types.includes(mediaType) ||
						![undefined, "identity"].includes(
							response.headers["content-encoding"],
						)
					) {
						throw new ResearchSourceError(
							"invalid_content_type",
							"The source returned an unsupported type or encoding.",
						);
					}
					if (Number(response.headers["content-length"]) > maxBytes) {
						throw new ResearchSourceError(
							"body_too_large",
							"The source body exceeds the byte limit.",
						);
					}
					const chunks: Buffer[] = [];
					let length = 0;
					for await (const chunk of response) {
						length += chunk.length;
						if (length > maxBytes)
							throw new ResearchSourceError(
								"body_too_large",
								"The source body exceeds the byte limit.",
							);
						chunks.push(chunk);
					}
					resolve({
						status,
						mediaType,
						retryAfterMs,
						bytes: Buffer.concat(chunks, length),
					});
				})()
					.catch(reject)
					.finally(() => response.destroy());
			},
		);
		req.on("error", reject);
		req.end();
	});
}

function utf8(bytes: Buffer) {
	try {
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
			bytes,
		);
	} catch {
		throw new ResearchSourceError(
			"invalid_encoding",
			"The source is not valid UTF-8.",
		);
	}
}

export async function collectPublicSource(
	input: {
		url: string;
		types: readonly string[];
		maxBytes: number;
		signal?: AbortSignal;
	},
	transport: Transport = readSource,
) {
	const url = publicResearchUrl(input.url);
	const robotsUrl = new URL("/robots.txt", url);
	const deadline = AbortSignal.timeout(16_000);
	const signal = input.signal
		? AbortSignal.any([input.signal, deadline])
		: deadline;
	let policy: "allowed" | "absent";
	try {
		const robots = await transport(robotsUrl, ["text/plain"], 512_000, signal);
		let delayMs = 1_000;
		if (robots.status === 200) {
			const directives = robotsParser(robotsUrl.href, utf8(robots.bytes));
			if (directives.isAllowed(url.href, userAgent) !== true) {
				throw new ResearchSourceError(
					"robots_denied",
					"The source robots policy disallows this path.",
				);
			}
			delayMs = Math.max(
				delayMs,
				(directives.getCrawlDelay(userAgent) ?? 0) * 1000,
			);
			policy = "allowed";
		} else if (robots.status === 404 || robots.status === 410) {
			policy = "absent";
		} else {
			throw sourceStatusError(robots.status, robots.retryAfterMs);
		}
		if (delayMs > 10_000)
			throw new ResearchSourceError(
				"source_pacing",
				"The robots crawl delay exceeds the CLI request window.",
			);
		await setTimeout(delayMs, undefined, { signal });
		const page = await transport(url, input.types, input.maxBytes, signal);
		if (page.status !== 200)
			throw sourceStatusError(page.status, page.retryAfterMs);
		return {
			bytes: page.bytes,
			source: {
				url: url.href,
				observedAt: new Date().toISOString(),
				mediaType: page.mediaType,
				byteLength: page.bytes.length,
				sha256: createHash("sha256").update(page.bytes).digest("hex"),
				robots: policy,
			},
		};
	} catch (error) {
		if (error instanceof ResearchSourceError) throw error;
		throw new ResearchSourceError(
			signal.aborted ? "timeout" : "network_error",
			"Source collection could not be completed.",
		);
	}
}

export async function collectProduct(
	input: z.output<typeof productCollectInput>,
	transport?: Transport,
) {
	const result = await collectPublicSource(
		{
			url: input.url,
			types:
				input.format === "html"
					? ["text/html", "application/xhtml+xml"]
					: ["application/json", "application/ld+json"],
			maxBytes: 2_000_000,
		},
		transport,
	);
	const extraction = extractProductSource({
		url: result.source.url,
		observedAt: result.source.observedAt,
		format: input.format,
		currency: input.currency,
		content: utf8(result.bytes),
	});
	return { ...result, extraction };
}

export async function collectStockImage(
	input: z.output<typeof stockCollectInput>,
	transport?: Transport,
) {
	const url = publicResearchUrl(input.url);
	if (url.search) {
		throw new ResearchSourceError(
			"unsafe_source_url",
			"Use the public image URL without signed parameters or query strings.",
		);
	}
	const result = await collectPublicSource(
		{
			url: url.href,
			types: Object.keys(stockImageFormats),
			maxBytes: 8 * 1024 * 1024,
		},
		transport,
	);
	const scratch = await mkdtemp(join(tmpdir(), "resaleflow-stock-"));
	let inspected: z.output<typeof inspectedImage>;
	try {
		const photo = join(scratch, "source.image");
		await writeFile(photo, result.bytes, { flag: "wx", mode: 0o600 });
		const { stdout } = await promisify(execFile)(
			fileURLToPath(
				new URL("../../../scripts/resaleflow-tools", import.meta.url),
			),
			["image", "inspect", photo],
			{
				timeout: 25_000,
				maxBuffer: 256 * 1024,
				env: { PATH: process.env.PATH, HOME: scratch, LANG: "C.UTF-8" },
			},
		);
		inspected = inspectedImage.parse(JSON.parse(stdout));
	} catch {
		throw new ResearchSourceError(
			"image_inspection_failed",
			"The bounded toolbox could not decode the image. Check the file and run the toolbox doctor.",
		);
	} finally {
		await rm(scratch, { recursive: true });
	}
	if (
		inspected.source.sha256 !== result.source.sha256 ||
		Object.entries(stockImageFormats).find(
			([type]) => type === result.source.mediaType,
		)?.[1] !== inspected.image.format
	) {
		throw new ResearchSourceError(
			"image_type_mismatch",
			"The decoded image format or digest did not match the retrieved source.",
		);
	}
	return {
		...result,
		image: {
			format: inspected.image.format,
			width: inspected.width,
			height: inspected.height,
		},
		permissionBasis: input.permissionBasis,
		classification: "stock_candidate",
		publicationRights: "unverified",
	};
}
