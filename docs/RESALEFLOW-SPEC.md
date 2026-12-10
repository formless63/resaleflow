# ResaleFlow effective requirements

## Baseline and precedence

All ten files in `formless63/resaleflow-plan` were reviewed at commit `6a22d7658887b8fd9c238123306e8783eac5da877d9729be2fca30c36d180008`. This implementation follows the Dec 9 owner mandate, which adopts the companion architecture and published Netlibs packages. Earlier standalone publishing, inventory, commerce and finance milestones describe historical scope. The implementation starter was imported at `b9cedc2794474b230805ad3b5dda9918d8115289`.

## Product and ownership

ResaleFlow is a private preparation workbench for merchandise. Humans contribute photos, receipts, invoices, spreadsheets, messages, URLs and notes, then review evidence, edit working records and authorize exact package revisions. An external coding agent uses the CLI or versioned API with the operator's existing agent session. The app maintains durable requests, checkpoints and results. It may run deterministic jobs such as thumbnails, extraction and delivery retries.

ResaleFlow owns intake, identification, evidence, provisional landed cost, receipt observations, merchandising, research, estimated economics, proposal revisions and handoff packages. Loxep owns canonical acquisitions and inventory, movements and reservations, marketplace listing drafts and publication, orders, fulfillment and financial facts. eBay is the initial marketplace. Portable export makes Loxep optional. Embedded agents, model API keys, MCP, ongoing seller monitoring and other marketplaces are outside this implementation.

## Intake and items

- Accept bulk and folder selection and drop uploads, with minimal required form entry. Batch instructions and optional grouping, SKU, condition, product and quantity provide hints or operator assertions with provenance. Preserve source bytes, hashes and media types in private object storage.
- Scope deduplication and idempotency to the organization. Link matching inputs without silently conflating similar products or serialized units. Support mixed invoice/photo associations, user corrections and auditable split and merge operations.
- Invoice extraction records supplier, references, date, currency, quantities, manufacturer and supplier IDs, unit costs, discounts, tax, freight and reconciled totals with page/row/region where available. Preserve unknown values and discrepancies. Native text precedes template or OCR fallback as appropriate.
- Ordered, received and verified describe separate observations. Evidence of a purchase never establishes receipt, condition or available inventory. Use exact decimals and explicit allocation policies for provisional cost.

## Research and merchandising

- Keep source facts, inferred claims, exact identifier/variant evidence, conflicts and source dates with each record. Netlibs packet/result contracts govern research export and partial import. Accepted schema validation is a structural check. Explain excluded comparables and uncertainty.
- Use Netlibs market-research, resale-economics, product-extract, provider-http and ebay-client. Planning pins are 0.1.0, 0.1.0, 0.1.0, 0.2.1 and 0.1.0 respectively. Installed and checked versions belong in the handoff.
- eBay Browse contributes active asking prices. Completed sales require authorized manual evidence or a verified provider. Preserve unknown offer amounts, lot sizes, shipping, exclusions and currency. Never aggregate across currencies without explicit FX. No sold-price or sell-through inference from asking prices alone.
- Preserve original and edited images, ordered sequences, reproducible recipes, tool identifiers, source and rights evidence. Stock/reference media and photos of the actual unit are distinct. Unverified stock rights block approval when those assets are included. Edits must preserve product appearance and defects.
- Prefer one consolidated optional Python tool environment plus isolated browser tooling. Pin versions and document licenses and smoke fixtures before bundling. Keep model weights optional until their terms permit use. Use the starter's Storage and File UI where they fit and avoid duplicate storage and viewer stacks.

## Proposals and delivery

- The reviewable revision covers title, description, product identifiers, item specifics, category, condition evidence, quantity and sale mode, proposed and alternate prices, ordered imagery, packaging, costs, research and unresolved questions. Readiness reports missing or conflicting inputs. Reviewers can revise, reject, ask for more work and approve exact immutable snapshots.
- Retain exact decimal currency values. Netlibs computes pricing scenarios, fee and proceeds estimates, margins, ROI and break-even with explicit unknowns and policy assumptions. These remain estimates. Loxep owns eventual actuals.
- Export versioned neutral packages with identity, evidence and proposal revision, explicit receipt claims, acquisition and optional existing inventory references, listing fields and approved media with hashes. Import validation must catch mismatches and malformed archives.
- A Loxep bridge needs durable delivery records, idempotency, bounded retries and visible statuses. The [Loxep receiver brief](RESALEFLOW-LOXEP.md) proposes HTTP routes and maps the existing receiving seams. Receiving-side work includes a scoped authenticated endpoint, immutable receipt/event storage, hash-verified media staging, reconciliation against existing inventory, gated unmatched acquisition/receipt review, draft projection, expected remote revision checks and callbacks or polling. Existing Loxep mapper and catalog services are reference seams. Qualify a synthetic receiver independently of actual Loxep. Package acceptance is distinct from publication approval.

## Agent and security contract

PostgreSQL and object storage are authoritative. The repo-local private scratch area holds disposable projections. Start with read-only pending-request discovery. Claim only assigned work, retain revision and lease authority when writing, and return uncertainties for human review. Store evidence and structured results instead of raw agent transcripts. Use stable exit codes, schema-backed tool help, and the same organization-scoped operations across GUI, CLI and API. Credentials stay outside source and command output.

Bound parser resources, requests, redirects and decompression. Treat external content as untrusted data. External retrieval honors source access restrictions, robots rules, rate limits and image rights. Enforce network egress and SSRF protection before exposing remote URL fetches. Use private defaults, explicit migrations and synthetic fixtures. Keep earlier migrations and reusable starter capability relationships intact.

See the [implementation ledger](RESALEFLOW-STATUS.md) for actual status and the [design](RESALEFLOW-DESIGN.md) for interface conventions.
