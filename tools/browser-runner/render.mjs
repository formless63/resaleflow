import { chromium } from "playwright-core";

// This process has no network and no mounted host files. The host supplies
// only the exact responses that already passed collection and policy checks.
async function render(bundle) {
	const sources = new Map(bundle.sources.map((source) => [source.url, source]));
	const blocked = new Set();
	const browser = await chromium.launch({ timeout: 8_000 });
	try {
		const context = await browser.newContext({
			acceptDownloads: false,
			serviceWorkers: "block",
			viewport: { width: 1280, height: 800 },
		});
		await context.routeWebSocket("**/*", (route) => route.close());
		const page = await context.newPage();
		await context.route("**/*", async (route) => {
			const request = route.request();
			const url = request.url();
			const source = sources.get(url);
			const document = request.resourceType() === "document";
			if (request.method() !== "GET" || !source ||
				(document && (url !== bundle.url || request.frame() !== page.mainFrame()))) {
				if (blocked.size < 30 && /^https?:/.test(url)) {
					const parsed = new URL(url);
					blocked.add((parsed.origin + parsed.pathname).slice(0, 1000));
				}
				await route.abort();
				return;
			}
			await route.fulfill({
				status: 200,
				body: Buffer.from(source.base64, "base64"),
				contentType: source.mediaType,
				headers: {
					"x-content-type-options": "nosniff",
					"content-security-policy": "default-src 'self' https: data: blob: 'unsafe-inline' 'unsafe-eval'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
				},
			});
		});
		await page.goto(bundle.url, { waitUntil: "load", timeout: 10_000 });
		if (bundle.readySelector)
			await page.locator(bundle.readySelector).first().waitFor({ state: "attached", timeout: 5_000 });
		const evidence = await page.evaluate(() => ({
			title: document.title.slice(0, 500),
			text: document.body?.innerText.slice(0, 60_000) ?? "",
			html: document.documentElement.outerHTML,
			links: Array.from(document.links).slice(0, 150).map((link) => ({
				url: link.href.slice(0, 4000), text: link.textContent.trim().slice(0, 250),
			})),
		}));
		if (Buffer.byteLength(evidence.html) > 2_000_000) throw new Error("document_too_large");
		const accessibility = (await page.locator("body").ariaSnapshot({ timeout: 4_000 })).slice(0, 40_000);
		const screenshot = await page.screenshot({ type: "jpeg", quality: 75, timeout: 4_000 });
		return { ...evidence, accessibility, blocked: [...blocked], screenshot: screenshot.toString("base64") };
	} finally {
		await browser.close();
	}
}

try {
	const chunks = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		size += chunk.length;
		if (size > 9_000_000) throw new Error("input_too_large");
		chunks.push(chunk);
	}
	const result = await render(JSON.parse(Buffer.concat(chunks).toString("utf8")));
	process.stdout.write(JSON.stringify(result));
} catch {
	process.stderr.write("Browser capture failed or exceeded its limits.\n");
	process.exitCode = 1;
}
