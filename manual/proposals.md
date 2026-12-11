# Proposals, approval and export

A proposal collects the description, marketplace category, condition evidence, price, quantity, sale mode and ordered images. You can include identifiers, item specifics, research, alternative prices, costs, package dimensions and outstanding questions.

1. In **Proposals**, click **New proposal**, choose the **Working item** and enter listing fields. Unit, lot and set have different meanings. Use the sale mode and quantity that match how the offer will be sold.
2. In **Listing images in order**, use **Add image** and enter each exact **Asset ID**. Keep an actual-product photo and record each image's usage rights. Use **Make hero** on the lead image or reorder using the arrow or drag handle.
3. Click **Create proposal**. Read **Readiness** and open **Edit proposal** to correct missing facts. Confirm the price and currency, evidence, receipt state, quantity and image rights. Note unanswered questions before asking for more work.
4. A human with approval access reviews the exact displayed revision. Use **Review note** to retain decisions and **Approve revision N** or **Reject revision**. To ask the agent to investigate a blocker, open **Requests** and link the working item.
5. Use **Listing ZIP** for the manifest and asset bytes, or **JSON manifest** for metadata. Check **Revision history** to locate a previous approval and its retained files. Changes to the listing image set or other proposal fields need review of the new revision.

## Inspect a portable package

The ZIP contains the exact approved `resaleflow.listing-package/1` manifest and the asset bytes referenced there. It can include acquisition records and original photographs in addition to listing derivatives. Before sharing, inspect source privacy and rights, the approved revision and image order.

```bash
bun run resaleflow package-validate path/to/listing.zip
```

ZIP validation verifies retained asset sizes and SHA-256 digests. JSON-only validation checks the manifest structure. Keep the approved ZIP unchanged if you plan to use it as a handoff artifact.

## Deliver to Loxep where configured

Portable export is available independently. The optional delivery panel previews the destination, size and approved revision before a human confirms. It retains durable attempts and their status. Retry an eligible failure from the same revision and connection. An accepted delivery receipt concerns handoff. Loxep owns matching against authoritative inventory, marketplace listing drafts and eventual publication. Use the [receiver contract](https://github.com/formless63/resaleflow/blob/work/resaleflow-research-operations/docs/RESALEFLOW-LOXEP.md) for exact receiving requirements and current integration limits.
