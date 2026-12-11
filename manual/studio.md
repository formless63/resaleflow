# Image studio and stock media

## Edit the actual photo

1. In **Inbox**, open a batch and click **Image studio** on an original. Select another image in the filmstrip or use Left, Right, Home and End while a filmstrip button has focus.
2. Use **Geometry** for crop, rotation, perspective or straightening. Open **Color and exposure** to adjust the photo conservatively. The comparison should preserve readable labels, color, wear and included accessories.
3. Use **Side by side** or **Compare slider**. With **Mask and presentation**, choose a canvas and background. Click **Render preview** after edits and **Save derivative** once the preview represents the actual item. The rendered PNG has no original camera metadata.
4. Reopen the derivative from its card to continue editing from the saved recipe. Undo and redo work in the editor. Use Ctrl/Command+Z and Shift+Ctrl/Command+Z for keyboard control.

<figure class="manual-shot" markdown="1">
![Desktop image studio with original and edited bench meter side by side](images/image-studio-desktop.png)
<figcaption>Use the side-by-side comparison to check the edit before saving. The original remains in the batch.</figcaption>
</figure>

<figure class="manual-shot phone" markdown="1">
![Mobile studio showing the original-to-edited comparison slider](images/image-studio-mobile.png)
<figcaption>On a phone, use the comparison slider and scroll to reach the editing controls.</figcaption>
</figure>

## Review a background mask

Choose **Suggest mask from selection**, then draw a rectangle around the entire item with background on each side. Review the candidate at full scale. Keep cables, gaps, worn surfaces, transparent edges and included accessories. Download and add an accepted mask PNG to the same intake batch, then choose it under **Batch mask**. Use erase and restore controls for small corrections. Take another photo when segmentation or exposure hides meaningful product details.

The optional CLI toolbox supports HEIC decoding, contact sheets, recipe validation, similarity suggestions and local segmentation. Use [Toolbox commands](reference/api.md) and the [repository photography guide](https://github.com/formless63/resaleflow/blob/work/resaleflow-research-operations/docs/RESALEFLOW-PHOTOGRAPHY.md) for recipes and model setup. Treat automated group and hero suggestions as review inputs, especially when multiple physical units look alike.

## Apply batch adjustments

1. Open **Batch edits**, select up to eight originals, and click **Render batch previews**. The batch carries color and canvas settings. Handle geometry and masks individually.
2. Review each image and uncheck anything to omit. **Save N selected previews** runs in the open studio. The completed derivatives remain in the Inbox if you close while saving.
3. Installations with a configured durable worker also offer **Queue N reviewed previews**. After queueing, use the **Background batch saves** panel to see each job, copy its run ID, and reopen it in the same batch. Use **Retry failed images** if needed. The worker checks the exact reviewed output digest before saving. Durable background saving is disabled on the current LAN fixture.

<figure class="manual-shot" markdown="1">
![Batch edit panel with two selected originals and individual previews](images/image-studio-batch.png)
<figcaption>Review individual previews before saving a selected subset. This fixture screenshot shows the immediate-save path.</figcaption>
</figure>

## Register and review stock imagery

1. Upload the authorized original JPEG, PNG or WebP to the Inbox. Copy its UUID from **File details**.
2. Open **Stock media**. Enter the **Original image asset ID**, public HTTPS **Source URL**, exact **Product identifier** and **Variant evidence**. Click **Record candidate**.
3. Open the candidate, inspect the registered image and its original SHA-256, and compare the source with the exact product variant. A source URL establishes where a file came from. Permission requires separate evidence.
4. An organization owner or administrator chooses **Rights status**, enters **Rights evidence** and clicks **Save rights revision**. Expand **Rights history** when you need to check a previous decision.
5. In **Proposals**, use **Stock image** and record the matching rights and exact source URL for an eligible library image or its derivative. Preserve an actual-product photo in the listing. Unverified or revoked rights and mismatched variants block approval.

<figure class="manual-shot" markdown="1">
![Stock media review showing the registered image, source and rights revision](images/stock-media.png)
<figcaption>The stock library retains the original image and every human rights revision. The example permission is synthetic.</figcaption>
</figure>
