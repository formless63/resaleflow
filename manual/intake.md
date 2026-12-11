# Intake and document review

Use one batch for a delivery, pile of photos or related set of documents. Upload the available originals before you have all the answers. Record questions and intentions in **Instructions or notes**. A different physical unit or unknown variant can stay in the batch until you identify it.

## Organize incoming files

1. In **Inbox**, open **New batch** or an existing batch. Add URLs in the intake form or select files using **Choose files**, the folder chooser or drag and drop.
2. Use the optional group for files that already belong together. For existing files, select their checkboxes in **Batch files**, enter a label in **Move selected files to group**, then click **Apply group**. Submit an empty label to clear the group.
3. Confirm the new label on the cards. **Uploaded in** retains the original group when it differs. Regrouping leaves file IDs, source hashes and existing working-item links intact. If another operator has regrouped the batch, reload and check the selected files before applying another change.
4. Select the files that actually support an item and click **Create item from selected files**. Record a product identifier, quantity and receipt status when you have evidence. **File details** exposes the source asset UUID for tools or a proposal.

## Check an original PDF against extraction

Click the PDF card to open the original preview. For a side-by-side check, choose the PDF in **Acquisition document** and click **Compare PDF and extraction**. Local reports attach under **Toolbox extraction report**. The report's source SHA-256 must match the selected PDF. Use **Extraction page** and the PDF viewer's own page controls to compare the same page.

The report supports native text and available OCR candidates. Compare suspect supplier codes, punctuation, totals and quantities to the original. The browser comparison reads this report locally. Use the **Invoice review** fields to retain a separate normalized record.

Try it immediately with the [synthetic PDF](examples/synthetic-toolbox-invoice.pdf) and its [matching extraction report](examples/synthetic-toolbox-invoice.extraction.json). Upload the PDF to an Inbox batch and attach the JSON in the comparison panel. To generate a report yourself, run the locked optional toolbox. Omit `--compare-ocr-page 1` if Tesseract is unavailable and you only need native text.

```bash
umask 077
mkdir -p .resaleflow/work
./scripts/resaleflow-tools document extract fixtures/resaleflow/synthetic-toolbox-invoice.pdf \
  --pages 1 --compare-ocr-page 1 > .resaleflow/work/synthetic-pdf-report.json
```

<figure class="manual-shot" markdown="1">
![Original PDF beside native PDF text and a separate OCR comparison](images/document-source-review.png)
<figcaption>Native extraction and Tesseract readouts are shown beside their matching synthetic source PDF.</figcaption>
</figure>

## Practice with a synthetic invoice

The [distributor CSV](examples/distributor-invoice.csv) and its [normalized review JSON](examples/distributor-invoice.json) are a matched exercise. This CSV describes lamps and accessories and is separate from the bench meter tutorial.

1. Upload the CSV. Select it under **Acquisition document**. The **Invoice review** panel displays the exact source asset UUID.
2. Before submitting, replace `source.assetId` in the normalized JSON with that UUID. The fixture JSON already holds the hash of the unmodified CSV. If the file changed, go back to the original sample or regenerate and verify the evidence for the new file.
3. Paste the edited JSON into **Invoice review JSON** and click **Submit invoice review**. In **Retained invoice review**, confirm the supplier, quantities and both reported and computed totals of `164.00` USD. The review shows **Receipt unverified**. Copy its **Review ID** and the line ID `row-4`.
4. Select the CSV in the batch and click **Create item from selected files**. For the lamp, enter product identifier `BL28-A` and quantity `2`. Select **Ordered** in **Receipt status**. Enter your real review UUID followed by ` | row-4 | 2` in **Invoice line links (review ID | line ID | quantity)** and save.
5. Confirm the link in **Working items**. For an actual delivery, add photos and receipt observations once the merchandise arrives. Retain unknown costs as unknown. Review supplier, currency, discounts, tax and freight before relying on a provisional cost.

Line quantities are checked across working items for the same source. To correct an allocation, revise the affected item and keep the original document linked. Dedicated automatic item split and merge are still open.
