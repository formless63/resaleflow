# Stock media

The organization-scoped Stock media library records reusable originals, their source URLs and exact variant evidence. It uses the same private object bytes and asset IDs as the Inbox. A source URL is a citation. Adding one does not fetch files or confer usage rights.

## Record and review a candidate

1. Upload the original JPEG, PNG or WebP to the Inbox. Keep the original intact.
2. On **Stock media**, register its asset ID, a public HTTPS source URL, the exact product identifier and evidence that identifies the depicted variant. Omit query strings and credentials from the URL. A source record with the same hash is reused within its organization, including when the asset was uploaded under another name.
3. A human organization owner or administrator reviews use rights. Record the permission source and relevant restrictions as evidence, then save Licensed, Operator-owned, Unverified or Revoked. Rights history retains the actor and each revision. Record a revocation as soon as authorization is withdrawn.
4. To use the image, select the library asset ID or a ResaleFlow derivative linked to that original in the proposal's image list. Use the Stock image category, the currently verified rights category and the exact stored source URL. The working item's identifier must match the library record. Include a separate photo of the actual merchandise.

Proposal approval checks recorded stock provenance for originals, private duplicates and derivatives. It refuses a known stock image labeled as an actual-product photo, missing variant or rights checks, and stock images included only as supporting attachments. The review stores the exact reviewed rights revision alongside the immutable proposal approval. Portable `resaleflow.listing-package/1` keeps the approved image's source URL and rights category. The detailed license notes and authority revisions are retained in ResaleFlow.

Existing approved packages remain exact snapshots. A later rights revision governs subsequent approvals. Before reusing an old exported package, check current rights and use a newly approved listing revision when anything changes. This library identifies exact source hashes and linked derivatives. An unrelated upload of altered bytes still needs operator classification.

## Coding agent operations

Use the existing machine endpoints through `bun run resaleflow evidence-read` or `bun run resaleflow evidence-write`. The CLI fills `organizationId` from `RESALEFLOW_ORG` when omitted.

| Action | Arguments | Permission and effect |
| --- | --- | --- |
| `stock-media.list` | Optional `identifier` and `before` cursor | Workbench read. Pages over current records within the organization. |
| `stock-media.get` | `id` | Workbench read. Returns the candidate and its rights history. |
| `stock-media.register` | `id`, then `candidate` with `assetId`, `sourceUrl`, `productIdentifier`, `variantEvidence` | Workbench write and organization owner/admin. Files an unverified candidate. |

Rights decisions use the passwordless human workbench. Machine keys may record a candidate without asserting license or approval. Downloading the source bytes still uses the authorized asset endpoint. Keep product image access and license evidence separate when researching third-party sources.

## Verification

Use a fresh migrated synthetic loopback database named `resaleflow_stock_check` and run `RESALEFLOW_STOCK_TEST=1 bun run test src/features/resaleflow/stock-media.integration.test.ts`. The product browser workflow also runs `e2e/stock-media.e2e.ts` with real Mailpit and S3-compatible storage fixtures.

## Retrieve an authorized original

After checking the source terms and receiving authority to download the image, record that basis in a private input file.

```json
{
  "url": "https://media.example.org/product/rf-37.png",
  "retrievalAuthorized": true,
  "permissionBasis": "Supplier media pack terms recorded in the private research packet."
}
```

Run `bun run resaleflow stock-collect permission.json rf-37.png > retrieval.json`. It checks robots policy, verifies public DNS and TLS, enforces an 8 MiB limit, and decodes JPEG, PNG or WebP with the locked toolbox. The image is saved only after its detected format and hash match the response. The receipt includes retrieval date, source SHA-256, dimensions and the operator's stated authorization basis. Publication rights are unverified. Retain the receipt in the private research workspace and use the existing Inbox upload and Stock media candidate form to register the verified variant. Machine registration remains available through `evidence-write`.
