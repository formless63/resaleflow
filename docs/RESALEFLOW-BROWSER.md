# Isolated browser capture

Use the existing collector for ordinary HTML. Use browser capture when the useful content appears only after JavaScript runs. These commands run in the checkout with an authorized local Docker environment.

```sh
docker build -f Dockerfile.browser -t resaleflow-browser:local .
bun run resaleflow browser-capture request.json .resaleflow/capture-one
```

```json
{
  "url": "https://manufacturer.example.org/model",
  "resources": ["https://manufacturer.example.org/static/product.js"],
  "readySelector": "h1"
}
```

The CLI retrieves the document and up to six explicitly listed resources through the TLS, DNS and robots-checked collector. Each URL is independently verified. A resource can be a known stylesheet, script, JSON endpoint, supported image or WOFF2 font. Capture does not auto-fetch resources that the page requests. The output lists blocked HTTP destinations without query strings so an operator can decide whether to amend the explicit list. Redirects, private addresses, and authenticated browsing remain outside this runner. It cannot follow links or submit forms.

Chromium runs once per capture as a non-root container user, with networking disabled, a read-only filesystem, no host mounts, no capabilities and bounded resources. Browser requests are served from captured bytes in memory. The container uses the Docker boundary with Chromium's Playwright default sandbox setting. A page receives no application credentials, cookies from an existing session or direct reachability to the LAN. Site JavaScript and returned content remain untrusted. The runner uses Playwright 1.65.2 and its pinned Chromium image. [Playwright Docker](https://playwright.dev/docs/docker)

The new 0700 directory contains rendered HTML, a viewport JPEG and JSON with the native accessibility tree, visible text, discovered links, hashes and Netlibs product extraction. Keep the directory private and open the HTML only in an isolated browser since it can still contain scripts. The screenshot is evidence of the offline rendering and can differ from a fully connected page. A missing ready selector fails the capture. For an ordinary screenshot of static content, omit it.

The optional fixture uses actual Chromium in the network-disabled container. It verifies a JavaScript-generated product and accessibility snapshot, image digest, and denial of unlisted and loopback browser requests.

```sh
RESALEFLOW_BROWSER_FIXTURE=1 bun run test src/features/resaleflow/browser-capture.test.ts
```
