# Research, invoice review, and pricing adapters

The application uses these exact published MIT packages. The Bun lockfile records the npm artifact integrity. The source and fixture review used Netlibs commit `1bec6c1481ce27f3b15e79ef019c4f68d2d5a16e`.

| Package | Version | Application use |
| --- | --- | --- |
| `@formless63/market-research` | 0.1.0 | Packet and result version 2.0, submission preview, manual comparable contract, exact summaries |
| `@formless63/resale-economics` | 0.1.0 | Landed-cost allocation, estimates, named scenarios, break-even |
| `@formless63/product-extract` | 0.1.0 | Offline extraction from retained HTML or supported catalog JSON |
| `@formless63/provider-http` | 0.2.1 | Bounded provider transport and per-client eBay rate budget |
| `@formless63/ebay-client` | 0.1.0 | Read-only eBay Browse asking evidence through app credentials |

The starter already uses Netlibs S3 Storage and File Delivery for private asset handling, Messy Table for ambiguous tabular input and JSON Redact for logging. Inbox PDF previews lazy-load its pinned Viewer Core, Viewer PDF 0.1.0 and PDF.js 6.5.438 in a browser worker. Viewer Media remains available for downstream preview work. Keep server domains responsible for authorization and private object access. The existing editor packages can remain dormant until a workbench flow needs them.

## Research

1. Build an item packet using `buildItemResearchPacket`. Keep the exact packet with the task and its source observations. `exportResearchInstructions` gives the agent a plain-text prompt, packet, and the native JSON Schema.
2. Preview submissions through `previewResearchSubmission`. Preserve the raw upload and its diagnostics alongside the accepted normalized result and content hash. Use `compareSubmissions` for retries and collisions. The preview accepts useful partial records with diagnostics. Human review establishes source quality, match, and permission to use cited material.
3. Use `summarizeItemComparables` for default unit-price groups split by evidence kind, currency, market, condition, variant, and match quality. Rows with unknown lot size have no per-unit value. Explicitly request listing-price or delivered-price analysis where appropriate. A summary of aggregate observations is a summary of rows. Deduplicate at the source or comparable-review step using stable listing and transaction identities. Default summary deduplication is off because URL-less but otherwise identical observations can describe separate sales.
4. `extractProductSource` takes retained HTML or supported catalog JSON with an HTTPS or HTTP source URL and an observation timestamp. It limits input to 2 MB UTF-8, does no network or script execution, and returns a SHA-256 of the UTF-8 input text. Keep the original uploaded asset hash separately when decoding may change bytes. Product data, variant candidates, conflicts, and image URLs describe the source. The adapter reports image rights as unverified.

Market Research validates evidence references and packet binding. Source truth, listing readiness, and image rights remain review decisions. Useful supplied HTML and completed-sale evidence can be processed offline. The [agent CLI collects authorized public sources](RESALEFLOW-OPERATIONS-MATURITY.md#agent-workflow) through a bounded direct request with DNS, TLS and robots enforcement. An isolated scripted browser and persistent cross-process pacing remain separate work.

Keep retained page bytes and the collector receipt in the private research workspace. When the source permits internal retention, upload an exact byte copy with a `.txt` extension through the existing Inbox and cite the asset and SHA-256 in the research packet. The app serves it as inert text. Keep provider excerpts and extraction output separate from reviewed claims.

## Workbench evidence

Working items can create research packets linked to their exact revision. The packet download includes the Netlibs packet, prompt, and output schema. The item view reports older packets after a revision and retains validated full or partial agent submissions. The retained result view shows normalized records and validation diagnostics. The invoice view accepts normalized review JSON for the selected source asset, verifies its digest, and shows documented quantities and reconciled totals.

Send the same client UUID and exact input for a retry. An identical retained result or invoice submitted under a different client UUID returns the retained record ID with a conflict. Accepted evidence is immutable. Correct an invoice with a new review. Submit new research against the relevant packet and use a new result ID when revising an earlier result.

The proposal pricing panel is an interactive estimate. Keep fee and shipping assumptions in the proposal review when the decision depends on them.

## eBay

`createAskingResearch` takes a trusted server configuration with an explicit `sandbox` or `production` environment, application client ID and secret, and optional marketplace (default `EBAY_US`). Call its `search` method against an exact packet and task. Reuse a client or supply a shared rate budget per keyset. The default budget applies within that client process. The operation reads one bounded page of up to 40 results, returning warnings for additional pages, skipped rows, and missing prices. An active auction price is identified as such. Foreign prices remain in their original currencies where eBay reports them, and shipping with a differing currency remains unknown in the comparable. Raw amounts and provider conversion facts remain in the record.

The fixture exercises application-token OAuth and Browse with a synthetic transport. No live eBay account has been exercised. Historical sold-comparable access remains unresolved. Operator-supplied or otherwise authorized completed-sale records use the same Netlibs result contract. eBay publication and order synchronization are owned by Loxep.

## Invoice review

Use `invoiceDocumentSchema` to validate a normalized version 1 review input with original asset ID and SHA-256, document method, supplier identifiers, currency and explicit exponent, source locations, amounts and quantities. Its page references can carry coordinates. Table references carry row, sheet, and cell. A route that persists a review must verify that the recorded ID and digest match a readable source asset in the same organization.

Record an unreadable or uncertain amount as `null`. Optional charges can be omitted when review established that they do not apply. Use gross goods amounts before separately stated discounts. An invoice with a discount already absorbed into the reported extension should record that distinction in the review before calculating. The adapter flags conflicts between a stated extended line price and quantity times unit price for correction.

`reviewInvoice` calculates provisional costs at the explicit currency scale and returns subtotal and grand-total reconciliation. Review defaults are allocation weighted by each line’s goods value, half-up rounding, and tax excluded from capitalized cost. Tax still participates in the invoice total. Returned reconciliation reports missing, mismatched, or over-precision totals. Manifests retain quantities and source references without recording acquisition cost. Receipt remains unverified until the application receives separate receipt evidence.

The synthetic CSV is a source fixture and the adjacent JSON is a normalized review fixture. The test verifies the source SHA-256 and exact allocation. It does not exercise an automated CSV-to-invoice mapper. Uploaded invoices still require deterministic extraction and reviewed mapping into this normalized contract.

## Listing economics

Pass `calculateListingEconomics` explicit currency, minor-unit exponent, rounding, price basis (unit or bundle), order quantities, and priced or unknown costs. Use a versioned or source-referenced fee policy with rules applicable to the intended transaction. An unknown policy is `null` and makes dependent outputs unknown. Use an explicit empty rule list only when the operator expects no fees. Both assumptions and calculated outputs are available for provenance.

The adapter returns estimated proceeds, profit, margin and ROI, break-even with solver status, and up to ten named alternatives. Compare a research price with a pricing scenario after deciding on currency rounding. The calculator rejects excess precision at the currency scale and has no currency conversion or built-in eBay fee schedule. Keep unsupported and uncertified solver results visible. Loxep owns actual acquisition and financial records.

## Verification

Run `bun run test src/features/resaleflow/invoice.test.ts src/features/resaleflow/research.test.ts` under the project-pinned Node 26 and Bun. The fixtures check exact packet binding, stale and invalid results, partial results, source hashing and extraction, distinct asking and sold summaries, eBay commission assumptions, confirmed and unknown invoice totals, and provisional acquisition and listing costs.


For PostgreSQL qualification, explicitly migrate a disposable loopback database named `resaleflow_evidence_check`, then run `RESALEFLOW_EVIDENCE_TEST_URL=postgresql://…/resaleflow_evidence_check bun run test src/features/resaleflow/evidence.integration.test.ts`. The test covers concurrent exact replays, cross-organization isolation, changed revisions, source-hash mismatches, audit coupling, and one retained record per accepted result.
