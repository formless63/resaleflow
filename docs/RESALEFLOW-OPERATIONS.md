# Operating ResaleFlow with an external coding agent

Sign in via the GUI, create or join an organization, and ask its owner or an administrator to set up a dedicated agent API key. The API Keys screen can grant Read workbench and Change workbench independently. Workbench writes also require current administrator or owner membership of the selected organization. Use a separate key for each simultaneous agent so leases remain attributable. Create short-lived keys where practical and keep the key value in your local environment or a secret manager. The key holder's current organization access applies across the eligible workspaces.

```bash
export RESALEFLOW_URL=http://127.0.0.1:3000
# Supply RESALEFLOW_API_KEY using your secret manager or shell environment.
bun run resaleflow workspaces
export RESALEFLOW_ORG=<organization-id>
bun run resaleflow doctor
bun run resaleflow pending
bun run resaleflow tools
```

The versioned API contract is at `/api/openapi.json`. The CLI prints JSON to standard output on success and structured error JSON to standard error. Exit 2 means invalid input, state or usage. Exit 3 means credentials or authorization. Exit 4 means conflict or stale revision. Exit 5 means unavailable, rate-limited or retryable infrastructure failure. A probe or discovery call never launches an agent or changes domain state.

## Working a request

1. Inspect an available agent request and any linked batch or item. Use the CLI registry for exact inputs. Read any human correction before writing another result.
2. Claim and record the returned lease ID and revision locally. Lease duration is 15 minutes. Checkpointing extends the lease and returns a new revision. Another key can reclaim expired work and see the last checkpoint.
3. Submit a concise result with exact record IDs, links and open questions. A human reviewer accepts it or reopens the same request with instructions for a later session.

```bash
umask 077
mkdir -p .resaleflow/work
printf '%s\n' '{"action":"requests.inspect","id":"<request-uuid>"}' | bun run resaleflow read -
printf '%s\n' '{"action":"requests.claim","id":"<request-uuid>","expectedRevision":1}' | bun run resaleflow write -
printf '%s\n' '{"action":"requests.checkpoint","id":"<request-uuid>","expectedRevision":2,"leaseId":"<lease-uuid>","checkpoint":"Preserved original hashes and mapped invoice rows."}' | bun run resaleflow write -
printf '%s\n' '{"action":"requests.submit","id":"<request-uuid>","expectedRevision":3,"leaseId":"<lease-uuid>","result":"Reviewed the files. The manufacturer part number still needs confirmation."}' | bun run resaleflow write -
```

Use current IDs and revisions in place of the example values. Keep intermediate evidence and reports in an ignored, private directory. The authoritative records live in PostgreSQL and immutable object storage. Avoid storing any credentials, raw agent transcripts, invoices or photographs in Git.

## Files and listing packages

```bash
bun run resaleflow upload <batch-id> .resaleflow/work/item.jpg
bun run resaleflow download <asset-id> .resaleflow/work/original.jpg
./scripts/resaleflow-tools image inspect .resaleflow/work/original.jpg
bun run resaleflow upload <batch-id> .resaleflow/work/crop.png 'Group A' <original-id> .resaleflow/work/recipe.json
bun run resaleflow package-export <proposal-id> <approved-revision> .resaleflow/work/listing.zip
bun run resaleflow package-validate .resaleflow/work/listing.zip
```

A downloaded package includes the approved manifest and exact source and listing image bytes referenced by that revision. Inspect acquisition evidence before sharing a package outside your organization. Export uses bounded Store-method ZIP entries with UUID-based paths and verifies every member's length and SHA-256. Validation accepts the Store-method package produced by ResaleFlow. CLI file writes require a new path and use mode 0600. JSON manifest validation checks shape while ZIP validation checks bytes.

See the [photo studio guide](RESALEFLOW-PHOTOGRAPHY.md) for browser editing, the `image` commands and reusable recipes. See the [toolbox guide](RESALEFLOW-TOOLS.md) for the pinned document and imaging environment and the [research guide](RESALEFLOW-RESEARCH.md) for deterministic research and economics.

## Deterministic research

Use `product-extract <metadata.json> <retained-content-file>` on an HTML or supported catalog file obtained with source permission. Metadata includes `format`, `url`, and an ISO `observedAt` timestamp. Extraction produces local structured source evidence and flags image rights as unverified. `comps-summarize <comparables.json>` consumes a native Netlibs comparable array and keeps asking and sold evidence separate.

`ebay-ask <research-packet-or-export.json> <query> [task-id]` calls the official eBay Browse API. Set `RESALEFLOW_EBAY_ENVIRONMENT` to `sandbox` or `production`, supply application credentials as `RESALEFLOW_EBAY_CLIENT_ID` and `RESALEFLOW_EBAY_CLIENT_SECRET`, and optionally set `RESALEFLOW_EBAY_MARKETPLACE`. The command returns a Netlibs result for manual review and submission under `evidence-write`. It fetches active listings and reports them as asking evidence. Only the explicit command reads these credentials.

## Link acquisition evidence and deliver an approved revision

From an intake batch, select source files and choose **Create item from selected files**. Review the invoice in the batch's acquisition panel. To associate a line, keep its original asset linked and enter `review ID | line ID | quantity` in the item editor. Record receipt and observed condition separately. ResaleFlow checks total linked quantities across current working records for the same source digest and line ID. Correcting or splitting a link creates item revisions. Reviewers should retain the same stable line IDs when correcting extracted evidence.

An approved listing ZIP freezes source assets, original image and edit lineage, ordered listing images, the item and proposal revisions, and linked invoice line IDs, digests and evidence fields. Check the bundle before external sharing. Portable exports work without Loxep credentials.

To enable optional delivery, provision a Loxep receiver and set the four `RESALEFLOW_LOXEP_*` values in the server environment. That configuration applies to one selected organization. The receiver must be on a named HTTPS origin and accept the contract in [Loxep receiving requirements](RESALEFLOW-LOXEP.md). The proposal shows the destination, size and approved revision before a human confirms. Pending and failed attempts are retained. Retry from the same revision and connection after any eligible failure. The package, idempotency key and expected Loxep revision stay fixed for that attempt.

After acceptance, choose **Refresh Loxep receipt** in the approved proposal's delivery panel. This reads the receiver with the configured bearer and stores the latest verified status separately from the original acceptance. Refresh a prior receipt from the same panel before sending a later approved source revision. ResaleFlow pre-fills the last verified Loxep draft revision from the previous delivery. Check that value before confirming a new delivery. The first delivery can leave it blank.

When a refresh fails, the panel keeps the last verified status. Try again after a network interruption or token rotation. If Loxep returns `Retry-After`, wait until it expires. Loxep review and publication remain separate operations. Receipt refresh needs a human organization owner or administrator. There is no background delivery scheduler or callback in this workflow.
