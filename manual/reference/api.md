# API and CLI reference

Use the versioned machine API to move workbench data between ResaleFlow and your own scripts or coding agent. Use the native CLI for discovery, files, reviewed packages and local research tools.

- [Interactive API reference](http://192.168.1.227:3130/docs/api) reads the running application's OpenAPI document.
- [OpenAPI 3.1 JSON](http://192.168.1.227:3130/api/openapi.json) describes paths, stable operation IDs, action payloads, and permission metadata.
- [Agent handoff](../agent.md) covers who claims work and who reviews it. [First-day walkthrough](../first-day.md) covers the corresponding browser workflow.

## Get a credential

1. Sign in to the workbench. Open **API keys** in app navigation or visit [API keys](http://192.168.1.227:3130/app/api-keys).
2. Choose **New key**, enter a **Name** that identifies the agent and choose an **Expiration**.
3. Select **Read workbench** to discover and inspect records. Select **Change workbench** too if the agent will create batches, upload files, claim requests or write evidence. These permissions are independent.
4. Choose **Create key** and copy the value when **Copy this key now** appears. The workbench displays the raw value once.

The API accepts the key in the `X-API-Key` header. Each key acts within its holder's current memberships. An organization owner or administrator must hold a key used to change that organization's records. An organization ID in a request selects a workspace within those permissions. It grants no additional access. Use a separate key per agent so leases can be attributed and revoked independently.

Use the CLI from the checkout on the ResaleFlow server. It accepts a bare HTTPS origin or HTTP on loopback. The current LAN preview serves HTTP, so run authenticated commands from the host through loopback. For a configured HTTPS deployment, replace the shell value with its HTTPS origin. Avoid sending a key over LAN HTTP. Keep it out of source files, command history and screenshots.

Examples use Bash, Bun, and `jq`. Run them from the repository root.

```bash
export RESALEFLOW_URL=http://127.0.0.1:3130
read -r -s -p 'ResaleFlow API key: ' RESALEFLOW_API_KEY
printf '\n'
export RESALEFLOW_API_KEY

bun run resaleflow doctor
bun run resaleflow workspaces | jq -r '.data[] | [.id, .name, (.canEdit | if . then "editor" else "viewer" end)] | @tsv'
read -r -p 'Test workspace ID: ' RESALEFLOW_ORG
export RESALEFLOW_ORG
```

Choose a workspace intended for synthetic examples below. `doctor` checks application health and, when a key is present, reports accessible organizations. Set `RESALEFLOW_ORG` to the workspace's returned `id`. CLI action JSON can supply its own `organizationId`, which takes precedence. Direct HTTP action JSON includes it explicitly.

## Endpoints

Paths in the table are relative to `/api/v1/resaleflow`. Use `Content-Type: application/json` for action requests.

| Method and path | OpenAPI operation ID | Key permission | Purpose |
| --- | --- | --- | --- |
| `GET /workspaces` | `resaleWorkspaces` | Read | List accessible organizations and indicate whether the holder can edit |
| `POST /read` | `resaleRead` | Read | List or inspect batches, items, requests and proposals, or read an approved listing manifest |
| `POST /write` | `resaleWrite` | Change | Create and revise records, or advance an agent request |
| `GET /assets` | `resaleAssetDownload` | Read | Fetch an asset by `organizationId` and `id` query parameters. Add `download=1` for attachment delivery |
| `POST /assets` | `resaleAssetUpload` | Change | Upload raw file bytes with `organizationId`, `batchId`, and `name` query parameters. `group` is optional |
| `POST /evidence-read` | `resaleEvidenceRead` | Read | List or read invoice reviews, research packets, research results and stock-media records |
| `POST /evidence-write` | `resaleEvidenceWrite` | Change | Submit evidence, create a research packet or register a stock candidate |

Responses use `{"data": ...}` for JSON success and `{"error":{"code":"...","message":"...","details":[...]}}` for failure. Validation details are optional. Asset downloads return the file bytes. The asset upload result has its own nested receipt under `.data`, containing `data` for the asset and `duplicate` for deduplication status. For paginated results, pass `.data.nextCursor` as `before` in the next request with the same workspace, action and filters. A null cursor ends pagination.

Workbench JSON requests accept up to 64 KiB. Evidence writes accept up to 1 MiB, subject to the selected action's field limits. A file upload accepts up to 16 MiB. Use the CLI to encode file and derivative query parameters.

| HTTP status | Meaning and next step |
| --- | --- |
| 400, 413, 422 | Check JSON, body size, and action schema. Correct invalid state or fields before retrying |
| 401 | Check that the key exists, is active, and is being sent in `X-API-Key` |
| 403 | Check key permissions, current workspace role, and whether the action requires a human session |
| 404 | Check record ID and selected workspace |
| 408 | The server timed out reading the request body. Check the client connection and upload size |
| 409 | Read the latest record before retrying. Typical causes are a stale revision, an expired lease or a reused ID with differing inputs |
| 429, 500, 503 | Check rate limiting, application health, or storage. Use a bounded backoff and decide whether the write is safe to retry |

The following calls the same endpoint as `bun run resaleflow workspaces`. This form keeps the header value out of the argument list. Run from the host or through an HTTPS origin.

```bash
printf 'X-API-Key: %s\n' "$RESALEFLOW_API_KEY" |
  curl --silent --show-error --fail-with-body --header @- \
    "$RESALEFLOW_URL/api/v1/resaleflow/workspaces" |
  jq '.data'
```

## Discover commands

```bash
bun run resaleflow help
bun run resaleflow tools | jq '.tools[] | select(.action == "inbox.regroup")'
bun run resaleflow pending
bun run resaleflow image-tools list
```

`tools` lists machine actions, permission requirements, side effects and input schemas. `help` lists CLI commands. `pending` reads agent work available in the selected organization, including expired claims. Discovery never claims work or starts an AI agent. The `read`, `write`, `evidence-read` and `evidence-write` commands accept a JSON filename or `-` for standard input.

Command results go to standard output as JSON and errors go to standard error as JSON. The Bun launcher may also print its command banner on standard error.

| Exit | Native CLI meaning |
| --- | --- |
| 0 | Success |
| 2 | Invalid arguments, configuration, local files, or request. This includes ordinary HTTP 4xx responses outside the cases below |
| 3 | Missing credentials, denied access or insufficient permission |
| 4 | HTTP revision or state conflict. Local source tools also use it for collection failures |
| 5 | Unreachable or unavailable API, server failure, or rate limiting |

The delegated `image` and `image-tools` commands use the toolbox's exit status. Run `image-tools doctor` for the available local capabilities.

## Create and regroup a synthetic intake batch

Run the following blocks in the same shell, in order. Generate and record a UUID before sending each creation or regroup action. Keep the command if the response is interrupted so you can replay that same operation.

```bash
umask 077
work_dir="$(mktemp -d)"
new_id() { bun run resaleflow id | jq -er '.id'; }
batch_id="$(new_id)"
jq -n --arg id "$batch_id" '{
  action: "inbox.create", id: $id,
  batch: {
    title: "API starter example",
    instructions: "Synthetic bench meter for the API walkthrough."
  }
}' > "$work_dir/create-batch.json"
bun run resaleflow write "$work_dir/create-batch.json"

bun run resaleflow upload "$batch_id" fixtures/resaleflow/bench-meter.png "Incoming" \
  > "$work_dir/upload.json"
asset_id="$(jq -er '.data.data.id' "$work_dir/upload.json")"
expected_sha256="$(jq -er '.data.data.sha256' "$work_dir/upload.json")"
```

An original has immutable bytes. The upload receipt gives its ID and SHA-256. Download an independent copy and verify it before relying on the bytes.

```bash
bun run resaleflow download "$asset_id" "$work_dir/original.png"
printf '%s  %s\n' "$expected_sha256" "$work_dir/original.png" | sha256sum -c -
```

Fetch the latest grouping revision, then give the selected file a new working group.

```bash
jq -n --arg id "$batch_id" '{action:"inbox.inspect", id:$id}' > "$work_dir/inspect.json"
bun run resaleflow read "$work_dir/inspect.json" > "$work_dir/batch.json"
group_revision="$(jq -er '.data.groupingRevision' "$work_dir/batch.json")"
change_id="$(new_id)"
jq -n --arg id "$change_id" --arg batch "$batch_id" --arg asset "$asset_id" \
  --argjson revision "$group_revision" '{
    action: "inbox.regroup", id: $id, batchId: $batch, assetIds: [$asset],
    expectedRevision: $revision, group: "Meter photos"
  }' > "$work_dir/regroup.json"
bun run resaleflow write "$work_dir/regroup.json" | jq '.data'
bun run resaleflow read "$work_dir/inspect.json" |
  jq '.data | {groupingRevision, assets: [.assets[] | {id, group, uploadGroup, sha256}]}'
```

`inbox.inspect` returns `batch`, `assets` and `groupingRevision`, which starts at `0`. Each asset reports its effective `group` and the original `uploadGroup`. The group receipt contains `id`, `batchId`, `revision`, `assetIds`, `group`, `createdAt` and `createdBy`. The receipt's `id` is the change ID. The action accepts 1–64 distinct asset IDs from the same batch. Use an empty `group` to ungroup those files.

If the response was lost, replay `regroup.json` unchanged to recover the existing receipt. If a different edit won, fetch the batch again, review the changes and submit the intended new edit with the latest revision and a new change ID. Regrouping retains original file bytes and upload groups. It changes grouping within an intake batch.

To inspect the same batch with a direct API call, include the workspace ID in the JSON file before posting.

```bash
jq --arg org "$RESALEFLOW_ORG" '. + {organizationId: $org}' \
  "$work_dir/inspect.json" > "$work_dir/http-inspect.json"
printf 'X-API-Key: %s\n' "$RESALEFLOW_API_KEY" |
  curl --silent --show-error --fail-with-body --header @- \
    --header 'Content-Type: application/json' \
    --data-binary @"$work_dir/http-inspect.json" \
    "$RESALEFLOW_URL/api/v1/resaleflow/read" |
  jq '.data | {groupingRevision, batch: .batch.title}'
```


To register a derivative, supply a new file, its group, the original asset ID and a JSON recipe. The recipe must use schema version 1 or 2 and carry the source SHA-256. Use the retained recipe when replaying an upload.

```bash
bun run resaleflow upload "$batch_id" ./edited.png "Meter photos" "$asset_id" ./recipe.json
```

See [Image studio](../studio.md) for nondestructive editing and recipe preparation.

## Agent request lifecycle

The example creates a request against the synthetic batch above. For day-to-day requests created in the GUI, begin with `pending` and inspect the selected request by ID.

```bash
request_id="$(new_id)"
jq -n --arg id "$request_id" --arg batch "$batch_id" '{
  action: "requests.create", id: $id, request: {
    title: "Inspect the synthetic bench meter",
    instructions: "Verify the original photo hash and report the scope of your check.",
    assignee: {kind: "agent"}, batchId: $batch
  }
}' | bun run resaleflow write -
bun run resaleflow pending

jq -n --arg id "$request_id" '{action:"requests.inspect", id:$id}' |
  bun run resaleflow read - > "$work_dir/request.json"
revision="$(jq -er '.data.request.revision' "$work_dir/request.json")"
jq -n --arg id "$request_id" --argjson rev "$revision" '{
  action: "requests.claim", id: $id, expectedRevision: $rev
}' | bun run resaleflow write - > "$work_dir/claim.json"
lease_id="$(jq -er '.data.leaseId' "$work_dir/claim.json")"
revision="$(jq -er '.data.revision' "$work_dir/claim.json")"

jq -n --arg id "$request_id" --argjson rev "$revision" --arg lease "$lease_id" '{
  action: "requests.checkpoint", id: $id, expectedRevision: $rev, leaseId: $lease,
  checkpoint: "Retained source digest and checked the downloaded file."
}' | bun run resaleflow write - > "$work_dir/checkpoint.json"
revision="$(jq -er '.data.revision' "$work_dir/checkpoint.json")"

jq -n --arg id "$request_id" --argjson rev "$revision" --arg lease "$lease_id" '{
  action: "requests.submit", id: $id, expectedRevision: $rev, leaseId: $lease,
  result: "Verified the synthetic source PNG against its upload receipt."
}' | bun run resaleflow write -
```

A claim lasts 15 minutes. Checkpointing extends it and advances the revision. Always use the latest successful response's `revision`; a checkpoint keeps the same lease ID. Another credential can reclaim an expired lease for an available agent request. A new claim gets a fresh lease ID and can read the prior checkpoint. If a response is uncertain, inspect the request and its events before issuing a new write.

Submission clears the lease and moves the request to **Submitted**. In the GUI, a human opens the request, enters a **Review note**, and chooses **Accept result** or **Request revision**. Requesting a revision makes it available to claim again. Human responses, request review, proposal approval or rejection, and stock-rights decisions require browser access with the appropriate role. A machine key can draft a proposal and register a stock candidate. A registered candidate starts with unverified rights.

## Read and submit evidence

The contract separates the evidence endpoints from ordinary workbench reads and writes. Use `tools` for the current action's input schema. For example, list invoice reviews linked to a document asset and pick a review ID for `invoices.get`.

```bash
read -r -p 'Document asset UUID: ' document_asset_id
jq -n --arg asset "$document_asset_id" '{action:"invoices.list", assetId:$asset}' |
  bun run resaleflow evidence-read -
bun run resaleflow tools | jq '.tools[] | select(.action == "invoices.submit") | .input'
```

Relevant write actions include `invoices.submit`, `research.packets.create`, `research.results.submit` and `stock-media.register`. The invoice document identifies its retained source by asset ID and hash when submitted as workbench evidence. Research packets are bound to a working-item revision. Research results are appended to a specific packet. See [Research and evidence](../research.md) for output review and source provenance.

## Export an approved package

Use the exact approved proposal revision from the browser. `packages.export` returns a manifest. The CLI's `package-export` also downloads its referenced assets and creates the portable ZIP. Export is independent of Loxep delivery.

```bash
read -r -p 'Approved proposal UUID: ' proposal_id
read -r -p 'Approved revision number: ' proposal_revision
jq -n --arg id "$proposal_id" --argjson rev "$proposal_revision" '{
  action:"packages.export", id:$id, revision:$rev
}' | bun run resaleflow read - | jq '.data'

bun run resaleflow package-export "$proposal_id" "$proposal_revision" "$work_dir/listing.zip"
bun run resaleflow package-validate "$work_dir/listing.zip" |
  jq '{valid, verifiedAssetBytes}'
```

The ZIP carries a `resaleflow.listing-package/1` manifest. ZIP validation checks member paths, sizes and SHA-256. Validating only a JSON manifest checks its structure without verifying downloaded bytes. Download and export refuse to overwrite existing files. Review acquisition evidence and images before sharing the package. Clear the key from the shell with `unset RESALEFLOW_API_KEY` when you finish.

## Client integration notes

- Use the versioned endpoints in the OpenAPI document. Image Studio bulk-save calls are private workbench operations with a human session and exact origin validation. They are outside the public machine contract.
- Preserve opaque pagination cursors, asset IDs and digests. Keep request lease IDs in private scratch state and collection provenance with the evidence.
- HTTP errors expose a structured code. Retain the code and request action in diagnostics. Omit API keys, raw asset data and private evidence from logs.
- In the repository, `src/features/resaleflow/contracts.ts` and `evidence-commands.ts` define the runtime action schemas. `api-contracts.ts` describes public operations, and `scripts/resaleflow.ts` implements the CLI. The OpenAPI route derives its document from the operation registry.
