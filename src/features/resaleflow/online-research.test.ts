import { hash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
	publicResearchUrl,
	searxngProvider,
	webSearchInput,
} from "./online-research";
import {
	collectProduct,
	collectStockImage,
	productCollectInput,
	screenedLookup,
	stockCollectInput,
} from "./research-collection";

describe("on-demand online research", () => {
	it.skipIf(process.env.RESALEFLOW_FIXTURE_STUDIO !== "1")(
		"validates received stock bytes with the locked native toolbox",
		async () => {
			const image = await readFile("fixtures/resaleflow/bench-meter.png");
			const input = stockCollectInput.parse({
				url: "https://maker.example.org/meter.png",
				retrievalAuthorized: true,
				permissionBasis: "Synthetic public fixture permits this retrieval.",
			});
			const transport = async (url: URL) =>
				url.pathname === "/robots.txt"
					? {
							status: 404,
							mediaType: "text/plain",
							retryAfterMs: null,
							bytes: Buffer.alloc(0),
						}
					: {
							status: 200,
							mediaType: "image/png",
							retryAfterMs: null,
							bytes: image,
						};
			const result = await collectStockImage(input, transport);
			expect(result).toMatchObject({
				image: {
					format: "PNG",
					width: expect.any(Number),
					height: expect.any(Number),
				},
				source: { sha256: hash("sha256", image) },
				publicationRights: "unverified",
			});
			expect(result.bytes).toEqual(image);
			await expect(
				collectStockImage(input, async (url) => {
					const response = await transport(url);
					return response.status === 200
						? { ...response, mediaType: "image/jpeg" }
						: response;
				}),
			).rejects.toMatchObject({ code: "image_type_mismatch" });
		},
		12_000,
	);
	it("uses the actual provider HTTP client and preserves source and candidate identities", async () => {
		const requests: string[] = [];
		const server = createServer((request, response) => {
			requests.push(request.url ?? "");
			const url = new URL(request.url ?? "/", "http://127.0.0.1");
			if (url.searchParams.get("q") === "unavailable") {
				response.writeHead(429, { "retry-after": "120" }).end("try later");
				return;
			}
			response.setHeader("content-type", "application/json");
			response.end(
				JSON.stringify({
					results: [
						{ url: "https://retailer.example.org/widget", title: "Retailer" },
						{
							url: "https://media.maker.example.org/widget#specs",
							title: "Manufacturer",
							img_src: "https://cdn.example.org/widget.jpg",
						},
						{
							url: "https://media.maker.example.org/widget",
							title: "Duplicate",
							img_src: "https://cdn.example.org/widget.jpg",
						},
						{ url: "https://127.0.0.1/", title: "Local" },
					],
					unresponsive_engines: [["one engine", "timeout"]],
				}),
			);
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		try {
			const address = server.address();
			if (!address || typeof address === "string")
				throw new Error("Fixture must use TCP");
			const provider = searxngProvider(`http://127.0.0.1:${address.port}`);
			expect(
				await provider.search(
					webSearchInput.parse({
						manufacturer: "Meter Co",
						model: "RW-37",
						intent: "imagery",
						preferredDomains: ["maker.example.org"],
					}),
				),
			).toMatchObject({
				query: '"Meter Co" "RW-37"',
				results: [
					{
						title: "Manufacturer",
						url: "https://media.maker.example.org/widget",
						imageUrl: "https://cdn.example.org/widget.jpg",
					},
					{ title: "Retailer" },
				],
				diagnostics: { discardedRows: 2, unresponsiveEngineCount: 1 },
			});
			expect(requests[0]).toContain("categories=images");
			await expect(
				provider.search(webSearchInput.parse({ query: "unavailable" })),
			).rejects.toMatchObject({
				code: "throttled",
				httpStatus: 429,
				retryAfterMs: 120_000,
			});
			expect(requests).toHaveLength(2);
		} finally {
			await new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve())),
			);
		}
	});

	it("rejects local targets and mixed DNS answers before opening a socket", async () => {
		for (const url of [
			"https://localhost",
			"https://127.1",
			"https://[::ffff:127.0.0.1]",
			"https://intranet.local",
			"https://example.org:8000",
			"https://a:b@example.com",
		]) {
			expect(() => publicResearchUrl(url)).toThrow("public HTTPS");
		}
		const error = await new Promise((resolve) => {
			screenedLookup(async () => [
				{ address: "8.8.8.8", family: 4 },
				{ address: "10.0.0.1", family: 4 },
			])("example.com", { all: true }, resolve);
		});
		expect(error).toMatchObject({ code: "unsafe_dns" });
		await new Promise<void>((resolve, reject) => {
			screenedLookup(async () => [{ address: "8.8.8.8", family: 4 }])(
				"example.com",
				{ all: true },
				(error, records) => {
					if (error) return reject(error);
					expect(records).toEqual([{ address: "8.8.8.8", family: 4 }]);
					resolve();
				},
			);
		});
	});

	it("checks robots first, keeps raw bytes, and extracts product data only on a permitted response", async () => {
		const html = Buffer.from(
			'<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Fixture meter","sku":"RF-37"}</script>',
		);
		const robots = {
			status: 200,
			bytes: Buffer.from("User-agent: *\nDisallow: /private\n"),
			mediaType: "text/plain",
			retryAfterMs: null,
		};
		const transport = vi.fn(async (url: URL) =>
			url.pathname === "/robots.txt"
				? robots
				: {
						status: 200,
						bytes: html,
						mediaType: "text/html",
						retryAfterMs: null,
					},
		);
		await expect(
			collectProduct(
				productCollectInput.parse({
					url: "https://maker.example.org/private/sku",
				}),
				transport,
			),
		).rejects.toMatchObject({ code: "robots_denied" });
		expect(transport).toHaveBeenCalledTimes(1);
		const result = await collectProduct(
			productCollectInput.parse({ url: "https://maker.example.org/meter" }),
			transport,
		);
		expect(result.source).toMatchObject({
			robots: "allowed",
			sha256: hash("sha256", html),
		});
		expect(JSON.stringify(result.extraction)).toContain("Fixture meter");
		expect(result.bytes).toEqual(html);
		transport.mockImplementation(async (url) =>
			url.pathname === "/robots.txt"
				? robots
				: { ...robots, status: 302, bytes: Buffer.alloc(0) },
		);
		await expect(
			collectProduct(
				productCollectInput.parse({
					url: "https://maker.example.org/redirect",
				}),
				transport,
			),
		).rejects.toMatchObject({ code: "redirect_refused" });
		expect(transport).toHaveBeenCalledTimes(5);
	});
});
