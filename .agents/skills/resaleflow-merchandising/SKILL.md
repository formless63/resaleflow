---
name: resaleflow-merchandising
description: Inspect and prepare truthful product images and revisioned eBay proposals in ResaleFlow.
---

Download authorized workspace originals using the authenticated CLI. Use `bun run resaleflow image-tools list` to discover inspection, review, contact sheets, segmentation and recipe operations. Pass the operator's group labels to `image review` and check suggested duplicates and hero images side by side. Review flags are based on sampled pixels and cannot establish identity.

Use `image mask` for a rectangle-guided candidate or follow the optional model setup in [Local background masks](../../../docs/RESALEFLOW-SEGMENTATION.md). Check the mask around openings, markings, transparent surfaces and accessories. Retain the unmasked view when it shows condition more faithfully. Preserve the mask and receipt, pin both source and mask hashes in the version 2 recipe, and validate it before rendering. Upload the mask for GUI reuse and register each listing derivative with its original ID and exact recipe. Review the ordered set using the [photo studio guide](../../../docs/RESALEFLOW-PHOTOGRAPHY.md).

Distinguish actual photos and stock images. Record source and rights evidence. Escalate unknown rights or condition as a question. Prepare or revise a proposal with the exact item, price assumptions, ordered images and sources. Human review is required for package approval. The workbench has no marketplace publication action.
