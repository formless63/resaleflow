import { isIP } from "node:net";
import {
	createHttpClient,
	isPrivateHost,
	ProviderError,
} from "@formless63/provider-http";
import { classifyStatus, repeatAdvice } from "@formless63/provider-http/policy";
import { z } from "zod";

export class ResearchSourceError extends Error {
	constructor(
		readonly code: string,
		message: string,
		readonly httpStatus?: number,
		readonly retryAfterMs?: number | null,
	) {
		super(message);
	}
}

export function sourceStatusError(
	status: number,
	retryAfterMs?: number | null,
) {
	const outcome = classifyStatus(status);
	return new ResearchSourceError(
		status >= 300 && status < 400
			? "redirect_refused"
			: outcome === "success"
				? "invalid_response"
				: outcome,
		`Source returned HTTP ${status}.${repeatAdvice("GET", outcome).repeat ? " Check source availability before trying later." : ""}`,
		status,
		retryAfterMs,
	);
}

export function publicResearchUrl(input: string) {
	const url = input.length <= 4000 ? URL.parse(input) : null;
	if (
		url?.protocol !== "https:" ||
		url.port ||
		url.username ||
		url.password ||
		isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
		isPrivateHost(url.hostname)
	) {
		throw new ResearchSourceError(
			"unsafe_source_url",
			"Use a public HTTPS hostname on its default port without credentials.",
		);
	}
	url.hash = "";
	return url;
}

const host = z
	.string()
	.toLowerCase()
	.max(253)
	.regex(
		/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
	)
	.refine((name) => !isPrivateHost(name), "Use a public domain");
const term = z
	.string()
	.trim()
	.min(1)
	.max(200)
	.regex(/^[^"\p{Cc}]+$/u);
export const webSearchInput = z
	.strictObject({
		query: term.optional(),
		manufacturer: term.optional(),
		model: term.optional(),
		identifier: term.optional(),
		intent: z
			.enum([
				"general",
				"manufacturer",
				"retailer",
				"documentation",
				"imagery",
				"marketplace",
			])
			.default("general"),
		site: host.optional(),
		preferredDomains: z.array(host).max(10).default([]),
		limit: z.number().int().min(1).max(30).default(12),
	})
	.refine(
		(input) =>
			Boolean(
				input.query || input.manufacturer || input.model || input.identifier,
			),
		{
			message: "Supply at least one search term",
		},
	);
type SearchInput = z.output<typeof webSearchInput>;

export function searchQuery(input: SearchInput) {
	const keywords = {
		general: "",
		manufacturer: "official product",
		retailer: "distributor buy",
		documentation: "datasheet specifications",
		imagery: "",
		marketplace: "",
	}[input.intent];
	return [
		input.query,
		...[input.manufacturer, input.model, input.identifier]
			.filter(Boolean)
			.map((value) => `"${value}"`),
		keywords,
		input.site ? `site:${input.site}` : undefined,
	]
		.filter(Boolean)
		.join(" ");
}

const resultFields = z.object({
	url: z.string(),
	title: z.string(),
	content: z.string().nullish(),
	img_src: z.string().nullish(),
	engine: z.string().optional(),
});
const searchResponse = z.object({
	results: z.array(z.unknown()).max(500),
	unresponsive_engines: z.array(z.unknown()).max(200).optional(),
});
const requestedCategory = {
	general: "general",
	manufacturer: "general",
	retailer: "general",
	documentation: "general",
	imagery: "images",
	marketplace: "general",
} as const;

export interface SearchProvider {
	search(input: SearchInput): Promise<unknown>;
}

function resultUrl(input: string | null | undefined) {
	if (!input) return null;
	try {
		return publicResearchUrl(input).href;
	} catch {
		return null;
	}
}

export function searxngProvider(endpoint: string): SearchProvider {
	// Only trusted operator configuration supplies this origin. Requests cannot override it.
	const url = URL.parse(endpoint);
	if (
		url?.pathname !== "/" ||
		url.search ||
		url.hash ||
		url.username ||
		url.password ||
		(url.protocol !== "https:" &&
			!(
				url.protocol === "http:" &&
				["127.0.0.1", "[::1]"].includes(url.hostname)
			))
	) {
		throw new ResearchSourceError(
			"search_configuration",
			"Configure a trusted HTTPS search origin or an explicit HTTP loopback origin.",
		);
	}
	const http = createHttpClient({
		provider: "searxng",
		baseUrl: url.origin,
		allowLoopbackHttp: true,
		timeoutMs: 12_000,
		maxResponseBytes: 1_000_000,
		headers: { Accept: "application/json" },
	});
	return {
		async search(input) {
			const query = searchQuery(input);
			let response: Awaited<ReturnType<typeof http.request>>;
			try {
				response = await http.request({
					operation: "search",
					path: "/search",
					query: {
						q: query,
						format: "json",
						categories: requestedCategory[input.intent],
					},
				});
			} catch (error) {
				const kind = error instanceof ProviderError ? error.kind : "network";
				throw new ResearchSourceError(
					kind,
					"Search request could not be completed.",
				);
			}
			if (response.status !== 200)
				throw sourceStatusError(response.status, response.retryAfterMs);
			if (
				response.header("content-type")?.split(";")[0]?.trim().toLowerCase() !==
				"application/json"
			) {
				throw new ResearchSourceError(
					"invalid_response",
					"Search did not return JSON.",
				);
			}
			let data: z.output<typeof searchResponse>;
			try {
				data = searchResponse.parse(response.json());
			} catch {
				throw new ResearchSourceError(
					"invalid_response",
					"Search returned an unsupported JSON response.",
				);
			}
			const seen = new Set<string>();
			const results = data.results.flatMap((entry, index) => {
				const parsed = resultFields.safeParse(entry);
				if (!parsed.success) return [];
				const row = parsed.data;
				const sourceUrl = resultUrl(row.url);
				const imageUrl = resultUrl(row.img_src);
				const id =
					input.intent === "imagery" ? (imageUrl ?? sourceUrl) : sourceUrl;
				const title = row.title.trim().slice(0, 500);
				if (!id || !sourceUrl || !title || seen.has(id)) return [];
				seen.add(id);
				const hostname = new URL(sourceUrl).hostname;
				const rank = input.preferredDomains.findIndex(
					(domain) => hostname === domain || hostname.endsWith(`.${domain}`),
				);
				return [
					{
						url: sourceUrl,
						title,
						imageUrl,
						excerpt: row.content?.trim().slice(0, 1200) || null,
						engine: row.engine?.slice(0, 80) ?? null,
						providerRank: index + 1,
						preferenceRank: rank < 0 ? input.preferredDomains.length : rank,
					},
				];
			});
			return {
				schemaVersion: 1,
				provider: "searxng",
				query,
				intent: input.intent,
				retrievedAt: new Date().toISOString(),
				results: results
					.sort(
						(a, b) =>
							a.preferenceRank - b.preferenceRank ||
							a.providerRank - b.providerRank,
					)
					.slice(0, input.limit),
				diagnostics: {
					providerResults: data.results.length,
					discardedRows: data.results.length - results.length,
					unresponsiveEngineCount: data.unresponsive_engines?.length ?? 0,
				},
			};
		},
	};
}
