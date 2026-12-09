# ResaleFlow implementation handoff

Planning baseline `6a22d7658887b8fd9c238123306e8783eac5da877d9729be2fca30c36d180008` from `formless63/resaleflow-plan`. The owner confirmed the companion ownership boundary. See the [effective requirements](RESALEFLOW-SPEC.md) for the consolidated implementation baseline and [draft PR #1](https://github.com/formless63/resaleflow/pull/1) for the branch and CI.

| Slice | Delivered and checked | Remaining |
| --- | --- | --- |
| A. Foundation | Profile, independent passwordless workbench, application-scoped CLI/API, audit, additive migrations and private Compose workflow. All 29 installed starter capabilities are retained. | Expand production backup/restore qualification. |
| B. Intake and requests | File/drop/folder selection, group hints, notes and URLs, private content-hash storage, contact previews and lazy PDF.js canvas viewing, named human/agent requests, lease and checkpoint mechanics, review and revision requests. | Large-file resumable ingest, retention/orphan reconciliation and dedicated notifications. |
| C. Acquisition and working items | Real PDF/text/tabular/EML and optional OCR fixtures, reviewed invoice JSON, exact allocation and reconciliation, immutable sources, linked line assignments and revisioned corrections. | More supplier templates, purpose-built split/merge actions and applied receipt evidence records. |
| D. Identification and research | Barcodes and OCR via local tools, explicit product IDs, native Netlibs packet/result import, partial results, offline product extraction, exact comparable summaries, optional eBay asking CLI. | Live credentials qualification, authorized sold source, richer match review and authorized browser/search configuration. |
| E. Images | Authenticated [photo studio](RESALEFLOW-PHOTOGRAPHY.md), HEIC/AVIF/TIFF decoding, shared v1/v2 recipes, prompted GrabCut, optional tested BiRefNet, exact derivative saves, hero ordering and [stock rights review](RESALEFLOW-STOCK-MEDIA.md). | Full photo-set review, durable jobs, GPU/alternate model qualification and richer handling of reflective and transparent subjects. |
| F. Proposals | Proposal editing, readiness blockers, human approval of exact item/proposal revisions, revision history, exact interactive estimate and scenario calculator. | Bulk review and persisted, versioned economics assumptions per proposal. |
| G. Package and delivery | JSON/ZIP export and validation, invariant media hashes and acquisition provenance. Optional durable Loxep delivery, human confirmation, stable idempotency, manual retry and recorded receipts, tested synthetically. | Loxep receiver, staged media and inventory mapping, callbacks, exact integration and worker retry scheduling. |
| H. Verification | Clean/migrated PostgreSQL, actual Chromium, protected CLI and API, production build, Docker browser CI, synthetic receipt replay and tooling smoke tests. | Full physical-device checks and workflow performance under sustained data volume. |

## Run and operate

- [Deployment guide](RESALEFLOW-DEPLOYMENT.md) covers the Node/Bun app, explicit application and Jobs migrations, RustFS, Mailpit, external S3 and Compose. The isolated development browser fixture used `http://127.0.0.1:3130` and local Mailpit `http://127.0.0.1:3131`.
- Authenticated screens include Inbox, Working items with research, Requests, Proposals with pricing/export and delivery, and the existing Organizations, Notifications and API Keys settings.
- Use `bun run resaleflow help`, `tools`, `doctor`, `workspaces`, `pending`, `read`, `write`, `evidence-read`, `evidence-write`, `upload`, `download`, `package-export`, `package-validate`, `product-extract`, `comps-summarize`, `ebay-ask`, `invoice-review`, `allocation-calculate` and `price-calculate`. The [operations guide](RESALEFLOW-OPERATIONS.md) provides credential setup and concrete commands. Machine routes are under `/api/v1/resaleflow`. Contract and interactive docs are at `/api/openapi.json` and `/docs/api`.
- Development qualification used Node 26.13.1, Bun 1.4.5, PostgreSQL 18.7, RustFS 1.0.0, Mailpit 1.33.1, Playwright Chromium build 1255 and Python 3.12.15. The [toolbox manifest](RESALEFLOW-TOOLS.md) records the Python libraries, licenses and Tesseract 5.5.0 fixture. The [research guide](RESALEFLOW-RESEARCH.md) records exact Netlibs imports and the upstream code pin.
- Screenshots of the actual synthetic fixture are in [docs/screenshots](screenshots). They cover public login and the desktop Inbox, PDF preview, proposal review, and dark phone proposal.

## Verification evidence

- The full root `bun run check` passed locally with 465 Bun tests. Three fixture-dependent cases were skipped in that command and passed separately on migrated PostgreSQL 18.7. The Node production build passed. The delivery test also used RustFS. It verified expired-lease recovery, rights and stale-approval denial, send serialization, interrupted-response replay, and byte-identical package digest.
- Local Chromium exercised passwordless Mailpit sign-in, mixed selected files, original image GET integrity, duplicate uploads, organization isolation, invoice reconciliation and digest rejection, linked-quantity conflict, two API keys acting on successive request revisions, partial research and invalid packet rejection, CLI derivative ingestion, human approval, exact signed-off ZIP, and responsive layout. The application checkpoint `ec2bff6` passed all 28 local production Chromium cases and all 25 applicable development cases, with three declared fixture skips. Both hosted Docker browser jobs passed, including PDF canvas rendering. The PDF preview also passed keyboard open, Escape, focus return and viewport bounds at 1440, 390 and 320 CSS pixels. The hosted starter CI also passed its verification job and all 29 capability lifecycle jobs. [Push browser job](https://github.com/formless63/resaleflow/actions/runs/48260560453) · [PR browser job](https://github.com/formless63/resaleflow/actions/runs/48260571142) · [Starter CI](https://github.com/formless63/resaleflow/actions/runs/48260568321)
- A same-host synthetic restore recovered a fixture PostgreSQL dump and five source objects into a separate database and bucket. Three regenerated accepted packages matched their retained ZIP digests. The rehearsal used local fixture data.
- The offline toolbox passed all seven smoke groups with task-local OCR, including real raster PDF and product label OCR. The offline path without optional OCR passed six groups.
- Current patched application pins are `esbuild@0.28.2`, `fflate@0.8.3`, `source-map-js@1.3.0` and `ws@8.23.0`. The production dependency audit reported zero findings after pinning. The old constraints came from starter transitive dependencies. [esbuild advisory](https://github.com/advisories/GHSA-67mh-4wv8-2f99) · [fflate advisory](https://github.com/advisories/GHSA-px8p-9vwx-vf98) · [source-map-js advisory](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) · [ws advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)

## Photography checkpoint

- The shared browser and CLI rendering path passed plain-HTTP Chromium with the synthetic HEIC original. The journey exercised rectangle-guided masks, undo/redo, exact preview-to-CLI and storage SHA-256 matches, replayed Save, bounded concurrency, cross-organization and cross-origin denial, mobile comparison, and reopening the saved recipe.
- The mixed intake browser test changes an approved image set and checks that the new revision has no export. The historical approved ZIP retains its earlier image and hash. The stock browser and PostgreSQL fixtures cover rights and variant checks, the inherited source status of a derivative, and immutable earlier approvals.
- The optional local model passed real CPU inference on six synthetic materials and shape cases. It often filled openings and could not recover partial transparency. The measurements, exact weight pin and missing GPU qualification are in [Local background masks](RESALEFLOW-SEGMENTATION.md).

## Acceptance coverage

| Scenario | Verified path | Remaining coverage |
| --- | --- | --- |
| Photo-first | The mixed browser journey uploads an original photo, checks its fetched hash, creates a source-linked derivative, imports evidence and exports the approved image. Standalone image fixtures exercise geometry, label and mask operations. | A distinct photo-only browser run with a larger unordered batch. |
| Invoice-first | The offline extractor reconciles the three-line PDF at USD 92.40 including freight, discount and tax. Workbench fixtures verify reviewed invoice digests, exact allocation and receipt and image-rights approval checks. | Broader layouts and a distinct invoice-only browser run from upload to multi-quantity review. |
| Mixed intake | Chromium verifies upload replay, invoice-to-item linkage, quantity conflicts, derivatives, research, exact approval and portable export. | Dedicated merge and split actions. |
| Human and agent handoff | Chromium creates requests, then two independently authorized CLI/API credentials act on successive revisions. Human review and approval are checked in the browser. | Longer-running work and larger request queues. |
| Recovery | Focused fixtures cover expired claims, invalid evidence, stale approval, unknown costs, duplicate operations and repeat delivery. A separate database and bucket restore regenerated three accepted packages. | Off-host restore and prolonged outage operation. |
| Loxep handoff | A synthetic HTTP receiver verifies ZIP and asset hashes, replay and conflicts. PostgreSQL and RustFS exercise the durable sender and interrupted-response retry. | Implement and qualify the receiving endpoint and callbacks in Loxep. |

## Continue next

1. Review draft PR CI and keep additive migrations frozen. Exercise backed-up private assets and database together in a restore rehearsal.
2. Add inbox re-grouping and an item/line split-and-merge transaction, then richer acquisition and inspection evidence. Keep corrections revisioned.
3. Extend the qualifying [photo studio](RESALEFLOW-PHOTOGRAPHY.md) with durable isolated render jobs, batch review, and a second verified segmentation and matting candidate. Expand real-camera and physical-device checks.
4. Implement the [Loxep receiver contract](RESALEFLOW-LOXEP.md) in Loxep in its own reviewed task. Qualify staged media, conflict handling, inventory reconciliation and callbacks synthetically before any real account connection.
5. Add workbench-native search/index projections, durable notifications and deterministic retry jobs. Qualify an authorized completed-sale source before expanding valuation.
6. Keep the optional toolbox local unless distribution and execution isolation have been reviewed. Evaluate wider invoice2data supplier coverage, Docling, PaddleOCR, more weight-licensed segmentation models, Crawl4AI and SearXNG. No live marketplace activity has been exercised.

For software work, start with [repository guidance](../AGENTS.md), run profile checks and use a disposable database. For inventory work, start with `bun run resaleflow pending` and the ResaleFlow handoff skill. Application work and inventory records use separate workflows.
