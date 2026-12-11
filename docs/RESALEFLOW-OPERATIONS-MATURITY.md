# Research and operations implementation ledger

This work follows the December 10 advanced operations brief. It starts from `15b0060` and the existing planning baseline `6a22d7658887b8fd9c238123306e8783eac5da877d9729be2fca30c36d180008`. The implementation branch is `work/resaleflow-research-operations`. The companion agent owns `work/loxep-receipt-polling` and Loxep-side tasks. Item approvals, listing-package v1 and Loxep delivery contracts are outside this increment.

| Stage | Acceptance gate | Current state |
| --- | --- | --- |
| Search and product collection | Query a real provider or wire fixture, preserve bounded public source bytes and SHA-256, reject access denials and unsafe destinations | CLI SearXNG adapter, exact identifiers, domain preferences, real HTTPS smoke, DNS and robots checks, and Netlibs extraction |
| Stock acquisition | Require explicit retrieval authority, match MIME and decoded image, and preserve candidate-only status | CLI download and native toolbox decode. Workbench registration uses the existing upload and candidate commands. GUI-originated downloads and durable retrieval receipts remain open. |
| Document intelligence | Preserve native and OCR alternatives on the same page, keep coordinates, reconcile invoice fixtures | Selected-page comparison and native table cell coordinates. Source versions and totals stay separate. Private supplier templates, richer layouts and review overlays remain open. |
| Intake reconciliation | Preview revision-bound edits, conserve quantities and retain references under concurrency | Pending. Work from an explicit preview with item and evidence revision preconditions. |
| Tool deployment | Reproduce the locked toolchain and qualify network-free operation | Optional toolbox image, OCR target, CPU-model build option and Compose profile. App/worker integration and a public browser runner remain open. |
| Durable bulk processing | Resume interrupted work with per-item outcomes, cancellation and immutable outputs | Pending. Existing single-image job provides the starting point. |
| End-to-end qualification | Invoice-first, mixed goods, repeat acquisition and interrupted bulk workflows | Targeted wire, document and image fixtures run independently. Combined workflow coverage remains open. |

## Agent workflow

Prepare exact identifiers before searching. Use an authorized SearXNG service that has JSON enabled, or start the optional private service from the checked-in configuration. Results contain ranked source URLs, snippets, timestamps, image candidates where present, and counts of discarded rows and unavailable engines. Queries are sent to the search service and its configured engines. Keep private invoice fields out of searches.

```bash
export RESALEFLOW_SEARXNG_URL=http://127.0.0.1:8888
printf '%s\n' '{"manufacturer":"Fixture Supply","model":"RF-37","intent":"documentation","preferredDomains":["example.org"]}' > query.json
bun run resaleflow web-search query.json > results.json
printf '%s\n' '{"url":"https://example.com/","format":"html"}' > source.json
bun run resaleflow product-collect source.json source.html > source-receipt.json
bun run resaleflow tools
```

Use `site` for a strict provider query constraint. `preferredDomains` changes projection ordering. Search for exact MPN, GTIN, UPC and EAN values using the `identifier` field. Refine an ambiguous search with the exact variant and a documented manufacturer domain. `imagery` requests the image category. Use `marketplace` with an explicit site or query and treat returned pages as leads. A search result is untrusted evidence and does not establish authenticity, availability or reuse rights.

The CLI product collector makes one robots request and one source request, waits at least a second between them, honors supported crawl delays, refuses all redirects, and verifies TLS against the original hostname. It refuses local/reserved names, literal IPs, mixed public/private DNS answers, nonstandard ports, compressed representations, and source responses over 2 MB. IPv4 is required for the direct socket. JSON formats use their corresponding existing Netlibs extractors. The output file is created exclusively and contains the original bytes. Search and collection keep no cross-process cooldown state. Honor longer reported Retry-After values, avoid parallel requests to one origin, and stop on source access denials or a policy conflict.

Prefer the CLI HTML path for structured product data. The existing locked Playwright is the preferred candidate for a reproducible isolated browser runner. agent-browser adds a convenient interactive accessibility snapshot and navigation shell, but domain filters are insufficient as a network boundary. A future public browser runner needs restricted network egress, explicit download bounds, and fresh profiles isolated from application credentials. Keep authorized captures in private workspaces, then pass their HTML to the existing `product-extract` command. Crawl4AI, Crawlee and article text extraction offer little additional value for the verified structured-product path. Revisit them for a specific collection gap with a representative fixture. [SearXNG Search API](https://docs.searxng.org/dev/search_api.html) · [agent-browser trust boundaries](https://github.com/vercel-labs/agent-browser/blob/main/skill-data/core/references/trust-boundaries.md)

For sold evidence, use observations the operator is allowed to retain from eBay Seller Hub Product Research, an authorized data export, or another documented completed-sale source. Record the capture, region, dates, filters and provenance, distinguish a single transaction from aggregated metrics, and leave an undisclosed accepted-offer price unknown. Feed those observations through the existing Netlibs research result and comparable contracts. Browse results and retail offers are asking evidence. Marketplace Insights remains limited release and this increment used no live marketplace account. [Seller Hub Product Research](https://www.ebay.com/help/selling/selling-tools/research?id=4853) · [eBay Buy API access](https://developer.ebay.com/develop/get-started/get-started-on-a-buying-application)

## Optional services

For a private checkout-local search endpoint, set a random `RESALEFLOW_SEARCH_SECRET` and run:

```bash
docker compose -f compose.research.yaml --profile research up -d --wait search
export RESALEFLOW_SEARXNG_URL=http://127.0.0.1:8888
```

The example search profile uses the unmodified SearXNG image under AGPL-3.0-or-later on a dedicated network and publishes only to loopback. It communicates with the application tooling over HTTP. The application uses the separate MIT-licensed `robots-parser` 3.1.2 dependency. The sample engine list is an operator-editable starting point. Each engine is independently subject to access restrictions and upstream availability. Search can run independently of the workbench and its data services. [SearXNG container configuration](https://docs.searxng.org/admin/installation-docker.html) · [SearXNG license](https://github.com/searxng/searxng/blob/master/LICENSE) · [robots-parser license](https://github.com/samclarke/robots-parser/blob/master/LICENSE.md)

For offline parsing and imaging, choose the base toolbox or the OCR target:

```bash
docker compose -f compose.toolbox.yaml --profile toolbox build toolbox
docker compose -f compose.toolbox.yaml --profile toolbox run --rm toolbox doctor
RESALEFLOW_TOOLBOX_TARGET=toolbox-ocr docker compose -f compose.toolbox.yaml --profile toolbox build toolbox
docker compose -f compose.toolbox.yaml --profile toolbox run --rm toolbox smoke
```

The toolbox uses Python 3.12.15, uv 0.13.0 and the existing locked dependencies. The OCR target adds Debian Tesseract 5.3.0 and English language data. Run against operator-owned private folders mounted at `/work`, with write permission only on the output mount for the selected container UID. Images are separate from the thin app. Set `RESALEFLOW_TOOLBOX_CPU_MODELS=1` at build time for the pinned ONNX runtime. Mount verified model files read-only and use `RESALEFLOW_TOOLBOX_MEMORY=3g` for the qualified SAM case. The default 2 GiB is for base document and photo operations. The transient 512 MiB scratch mount accommodates verified local copies of SAM model sidecars. BiRefNet-lite needs substantially more memory. Use the [segmentation manifest](RESALEFLOW-SEGMENTATION.md) for exact model versions and separate licensing and hardware results. No additional GPU backend was tested in this increment.

## Completed-sale import

Map only documented single-sale observations to the row format in `bun run resaleflow tools`. Paste the SHA-256 of the retained screenshot, export or observation record into the source block. Use a stable source row or listing reference, exact decimal strings, and `null` for an undisclosed sale amount. An omitted shipping amount remains unknown. Keep aggregate Seller Hub metrics as separately cited observations.

```json
{
  "source": {
    "kind": "operator-observation",
    "sha256": "<64 lowercase hex characters>",
    "observedAt": "2026-12-10",
    "retentionBasis": "Permission to retain this capture is recorded with the task."
  },
  "rows": [
    {
      "sourceRow": "row 4",
      "market": "eBay US",
      "soldAt": "2026-12-04",
      "price": null,
      "currency": "USD",
      "saleType": "best_offer"
    }
  ]
}
```

Run `bun run resaleflow sold-import observations.json capture.png > comparables.json`. A changed source digest aborts import. Review invalid rows and link valid Netlibs comparables to the exact item packet and source evidence before submitting. Import is local and does not contact eBay or save to the database. It records the documented observations supplied by the operator.

## Qualification

- The pinned SearXNG 2026.12.6-410179429 container returned ten results for a public domain query. The CLI projected the requested five. An independent local wire test verified ranked preferences, duplicate suppression, rate-limit diagnostics and no automatic retry. Direct HTTPS collection of the IANA example page preserved 577 bytes and a matching SHA-256. A native toolbox fixture accepted a truthful PNG header, measured its dimensions and hash, and rejected a false JPEG header.
- The OCR toolbox passed all 16 smoke groups in a read-only container with networking disabled, a 2 GiB limit and no capabilities. The private one-page mixed-invoice fixture retained three lines and reconciled USD 92.40. Host native extraction took 0.14 s and about 43 MiB peak RSS. Native plus Tesseract comparison took 0.76 s and about 83 MiB and recovered a SKU printed only in the raster layer. These single-process timings include startup and describe this fixture only.
- The CPU Toolbox Compose profile inferred a SAM 2.1 Hiera Tiny mask with ONNX Runtime 1.32.0 on a synthetic product photo. Two threads took 3.35 seconds with 1.01 GiB of peak process RSS. PNG bytes matched the same locked host tool and prompts exactly.
- The production build and all 30 Chromium tests passed on application checkpoint `3ec7f3d`. Chromium used a dedicated PostgreSQL browser database and private synthetic object bucket, including mixed intake and exact exports, stock review and the existing studio worker. The hosted product workflow passed again on `d3527dd`, including the new OCR container and online and sold-import fixtures. See the existing [synthetic GUI screenshots](screenshots) for workbench navigation. [Product CI](https://github.com/formless63/resaleflow/actions/runs/48712072040) · [Draft PR checks](https://github.com/formless63/resaleflow/pull/2/checks)
- The local root check passed 468 default tests. Four skipped PostgreSQL and S3 cases passed against dedicated fixtures, and the skipped native decoder case passed with its optional toolbox enabled. The completed-sale adapter added a passing focused regression and a CLI run that kept an undisclosed Best Offer amount unknown.
