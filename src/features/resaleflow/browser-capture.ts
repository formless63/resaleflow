import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { publicResearchUrl, ResearchSourceError } from "./online-research";
import { extractProductSource } from "./research.server";
import { collectPublicSource } from "./research-collection";

const image = "resaleflow-browser:local";
const documentTypes = ["text/html"];
const resourceTypes = [
	"text/css",
	"application/javascript",
	"text/javascript",
	"application/json",
	"image/jpeg",
	"image/png",
	"image/webp",
	"font/woff2",
];
const captureUrl = z.string().max(4000);
export const browserCaptureInput = z.strictObject({
	url: captureUrl,
	resources: z.array(captureUrl).max(6).default([]),
	readySelector: z.string().trim().min(1).max(250).optional(),
});

const browserResult = z.strictObject({
	title: z.string().max(500),
	text: z.string().max(60_000),
	html: z.string().max(2_000_000),
	links: z
		.array(z.strictObject({ url: captureUrl, text: z.string().max(250) }))
		.max(150),
	accessibility: z.string().max(40_000),
	blocked: z.array(z.string().max(1000)).max(30),
	screenshot: z.base64().max(1_500_000),
});

interface CaptureSource {
	url: string;
	mediaType: string;
	base64: string;
}

type Bundle = {
	url: string;
	readySelector?: string;
	sources: CaptureSource[];
};

async function runBrowser(bundle: Bundle) {
	const name = `resaleflow-browser-${randomUUID()}`;
	try {
		const output = await new Promise<string>((resolve, reject) => {
			const child = execFile(
				"docker",
				[
					"run",
					"--rm",
					"--interactive",
					"--init",
					"--pull=never",
					"--name",
					name,
					"--network=none",
					"--read-only",
					"--cap-drop=ALL",
					"--security-opt=no-new-privileges",
					"--memory=1g",
					"--memory-swap=1g",
					"--cpus=2",
					"--pids-limit=128",
					"--shm-size=128m",
					"--tmpfs",
					"/tmp:size=192m,mode=1777",
					image,
				],
				{ timeout: 35_000, maxBuffer: 8_000_000 },
				(error, stdout) => {
					if (error) reject(error);
					else resolve(stdout);
				},
			);
			child.stdin?.on("error", reject);
			child.stdin?.end(JSON.stringify(bundle));
		});
		return browserResult.parse(JSON.parse(output));
	} catch {
		throw new ResearchSourceError(
			"browser_capture_failed",
			"Browser capture failed. Build the pinned runner, then check the page, resource list and optional ready selector.",
		);
	} finally {
		// After an interrupted Docker client, reap only this invocation's container.
		await promisify(execFile)("docker", ["rm", "-f", name], {
			timeout: 3000,
		}).catch(() => {});
	}
}

export async function captureBrowserPage(
	input: z.output<typeof browserCaptureInput>,
	directory: string,
	collect = collectPublicSource,
	render = runBrowser,
) {
	const url = publicResearchUrl(input.url).href;
	const resources = [
		...new Set(input.resources.map((value) => publicResearchUrl(value).href)),
	];
	if (resources.includes(url)) {
		throw new ResearchSourceError(
			"invalid_input",
			"List the document separately from its support resources.",
		);
	}
	const targets = [url, ...resources];
	const receipts = [];
	const sources: CaptureSource[] = [];
	const signal = AbortSignal.timeout(30_000);
	for (const [index, target] of targets.entries()) {
		const result = await collect({
			url: target,
			types: index ? resourceTypes : documentTypes,
			maxBytes: index ? 650_000 : 2_000_000,
			signal,
		});
		sources.push({
			url: result.source.url,
			mediaType: result.source.mediaType,
			base64: result.bytes.toString("base64"),
		});
		receipts.push(result.source);
	}
	const { html, screenshot, ...evidence } = await render({
		url,
		sources,
		readySelector: input.readySelector,
	});
	const result = {
		schemaVersion: 1,
		url,
		capturedAt: new Date().toISOString(),
		sources: receipts,
		...evidence,
		renderedSha256: createHash("sha256").update(html).digest("hex"),
		screenshotSha256: createHash("sha256")
			.update(Buffer.from(screenshot, "base64"))
			.digest("hex"),
		product: extractProductSource({
			url,
			observedAt: receipts[0].observedAt,
			format: "html",
			content: html,
		}),
	};
	await mkdir(directory, { mode: 0o700 });
	await writeFile(join(directory, "rendered.html"), html, {
		flag: "wx",
		mode: 0o600,
	});
	await writeFile(
		join(directory, "viewport.jpg"),
		Buffer.from(screenshot, "base64"),
		{ flag: "wx", mode: 0o600 },
	);
	await writeFile(
		join(directory, "capture.json"),
		JSON.stringify(result, null, 2),
		{ flag: "wx", mode: 0o600 },
	);
	return { directory, ...result };
}
