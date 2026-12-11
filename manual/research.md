# Research and pricing

## Prepare a research request

1. Open a record in **Working items** and check its product identifier, actual photos and observations. Correct obvious uncertainty before exporting a packet.
2. In **Research evidence**, add **Instructions for this research** when you need to distinguish variants or investigate specific facts. Click **Create research packet** and select the new **Research packet**. Click **Download packet, prompt and schema**.
3. Give the download to your external coding agent or create a linked [request](agent.md). Ask for exact manufacturer and part-number evidence, source citations and comparable observations, with disagreements and unmatched records described explicitly.
4. Select the same packet. Paste or load the result under **Research result JSON** and click **Submit research evidence**. Under **Retained submission**, review diagnostics and **View normalized research**.
5. Check the citations, dates, identifiers and variant match. Partial results can retain useful evidence. If the item changed since packet creation, review the older result against the revision it describes and create a new packet for the current item.

## Keep asking and completed prices separate

- Active eBay Browse and retailer listings are offers. Their prices are asking evidence.
- A completed sale needs a documented transaction or other authorized completed-sale source. Preserve the date, condition, marketplace, currency, lot size and shipping terms when known.
- An undisclosed accepted offer remains an unknown sale amount. Avoid folding aggregate observations, incompatible currencies or unmatched variants into a unit-price estimate.
- Optional SearXNG discovery, public HTTPS collection and network-isolated Chromium capture help obtain authorized source material. The database receives research through the packet workflow. Collecting product or image data does not grant reuse rights.

See the [API and CLI reference](reference/api.md) for credentials, tool discovery and authorized evidence operations. Real eBay credentials, SearXNG and browser capture are optional. No paid or embedded agent service is needed.

## Estimate the economics

Open a proposal and find **Pricing estimate**. Enter offer price and quantity, choose the price basis, and record buyer shipping, seller postage, packaging and cost assumptions. Keep a blank amount for an unknown value. Use zero only when the evidence establishes that the cost is zero.

Choose the applicable fee assumption and a policy reference where supported. ResaleFlow uses explicit decimal values and currency precision, with no built-in eBay fee schedule or currency conversion. Click **Calculate estimate** and compare the fee estimate, proceeds, profit, margin, ROI and break-even. An optional alternative price helps compare scenarios. Keep the assumptions that drove your decision in the proposal review or supporting evidence. The calculator is interactive and the figures are provisional.
