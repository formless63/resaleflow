import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { browserCaptureInput, captureBrowserPage } from "./browser-capture";

const base = "https://maker.example.org/";
const script = new URL("product.js", base).href;

it("rejects private resource URLs before collecting anything", async () => {
	const collect = vi.fn();
	await expect(
		captureBrowserPage(
			browserCaptureInput.parse({
				url: base,
				resources: ["https://127.0.0.1/private"],
			}),
			"/unused",
			collect,
		),
	).rejects.toMatchObject({ code: "unsafe_source_url" });
	expect(collect).not.toHaveBeenCalled();
});

it.skipIf(process.env.RESALEFLOW_BROWSER_FIXTURE !== "1")(
	"renders explicit scripts in offline Chromium and leaves other requests blocked",
	async () => {
		const temporary = await mkdtemp(join(tmpdir(), "resaleflow-browser-test-"));
		try {
			const origin = `${base}product`;
			const collect = vi.fn(async ({ url }: { url: string }) => {
				const mediaType = url === origin ? "text/html" : "text/javascript";
				const bytes = Buffer.from(
					url === origin
						? '<title>Workbench fixture</title><main></main><script src="/product.js"></script>'
						: `
						document.querySelector("main").innerHTML = "<h1 id='ready'>Meter RF-37</h1>";
						const product = document.createElement("script");
						product.type = "application/ld+json";
						product.text = JSON.stringify({"@context":"https://schema.org","@type":"Product","name":"Meter RF-37"});
						document.body.append(product);
						fetch("https://127.0.0.1/stolen").catch(() => {});
						fetch("/unlisted").catch(() => {});
					`,
				);
				return {
					bytes,
					source: {
						url,
						mediaType,
						observedAt: "2026-12-10T12:00:00.000Z",
						byteLength: bytes.length,
						sha256: createHash("sha256").update(bytes).digest("hex"),
						robots: "allowed" as const,
					},
				};
			});
			const directory = join(temporary, "capture");
			const result = await captureBrowserPage(
				browserCaptureInput.parse({
					url: origin,
					readySelector: "#ready",
					resources: [script],
				}),
				directory,
				collect,
			);
			expect(result.text).toContain("Meter RF-37");
			expect(result.accessibility).toContain("Meter RF-37");
			expect(result.blocked.sort()).toEqual([
				"https://127.0.0.1/stolen",
				`${base}unlisted`,
			]);
			expect(collect).toHaveBeenCalledTimes(2);
			expect(JSON.stringify(result.product)).toContain("Meter RF-37");
			const bytes = await readFile(join(directory, "viewport.jpg"));
			expect(createHash("sha256").update(bytes).digest("hex")).toBe(
				result.screenshotSha256,
			);
		} finally {
			await rm(temporary, { recursive: true });
		}
	},
	50_000,
);
