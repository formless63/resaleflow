# Product photography workstation

From an Inbox batch, open **Image studio** on an original or saved derivative. Focus the filmstrip and use Left, Right, Home or End to select a photo. An original phone HEIC can be opened through the optional decoder. Use Side by side or Compare slider, zoom and scroll, and choose the settings in Geometry, Color and exposure, and Mask and presentation. The studio supports numeric crop and perspective controls, a drawn crop, quarter turns, and fine straightening. Use Undo, Redo, or Ctrl/Command+Z and Shift+Ctrl/Command+Z. Download or load a JSON recipe for the exact original. Reopening a variant loads its saved recipe.

For prompted foreground selection, choose **Suggest mask from selection** and draw around the full item and accessories. Download the candidate mask and add its PNG to the batch. Select it under **Batch mask**, inspect its shape, and refine or paint erase and restore strokes. Brush editing uses the original geometry. Render after each significant change and compare defects, gaps, finishes, cables, text and identifying features against the original. Keep the original background when it communicates condition better. Use the transparent or solid frame and preview the final margins. The frame fits the image without upscaling. For a low-resolution original, choose a smaller presentation frame or take a better photograph.

Save derivative writes a new private asset only after the server matches the exact preview digest. The original remains available and its metadata stays private. Rendered PNGs contain no original camera metadata. In a proposal, put the hero first using **Make hero** or reorder by dragging the image label or using the buttons. Revising the image set requires a new approval. A historical approved package continues to contain the exact previously approved files.

Open **Batch edits** to carry color and canvas settings to up to eight originals. Review each preview, uncheck any you want to omit, and save the selected derivatives. Individual geometry and masks are handled in the individual editor. The batch stops at the current request if you close the editor or cancel. Saved derivatives remain available in the Inbox.

Use **Radial lens correction** for modest barrel or pincushion distortion. Start near zero and compare straight edges and product proportions. Correction runs before perspective, crop and rotation. Positive values sample progressively farther from the image center, which can create transparent corners. **Soften highlights** rolls off bright areas after the existing color controls. Clipped glare requires a new exposure to recover detail.

## Run the renderer

The normal Node application runs independently. Install the locked Python toolbox on the execution host and set `RESALEFLOW_IMAGE_TOOLBOX` to the absolute path of its trusted `scripts/resaleflow-tools` launcher. The development workbench uses this optional local configuration. The default app image omits Python and the model. A container deployment that enables rendering must provide a compatible launcher and environment inside the app runtime or its isolated execution boundary. Do not accept launcher paths from requests. The browser runs the same executable and recipe as the CLI.

The same-origin, session-authenticated endpoint rechecks organization membership, retained bytes and digest. It reserves one of two per-process render slots, creates a private temporary working directory, starts the fixed local tool with a reduced environment and gives the child 25 seconds. The base toolbox caps decoded input at 24 megapixels and limits address space to 1.5 GiB. Workbench input and output are each limited to 16 MiB. Preview and cancellation are request-scoped. Failed or busy previews can be retried. Use process and network isolation for deployments that run the toolbox on untrusted images.

To enable **Save in background**, configure `RESALEFLOW_IMAGE_DURABLE=1` in the app environment and run the existing pg-boss worker with access to the database, private storage, and the same toolbox. Install the Jobs schema before running the worker. A reviewed save keeps its source, recipe, and expected output digest across disconnects. The worker rechecks the submitting user's organization role when it executes and saves only a byte-exact match. The studio displays the last save status for that original in the same tab after reload. Batch previews and batch saves run in the open studio.

Sharp/libvips was evaluated for routine preview conversion. Its prebuilt distribution excludes HEVC-encoded HEIC, so this checkpoint uses the existing Python toolbox for authenticated HEIC/AVIF/TIFF conversion and avoids a second edit renderer. Default JPEG, PNG and WebP previews remain ordinary browser images. Konva's declarative layers and Fabric's object editor are useful for larger drawing editors. This studio uses React DOM, CSS and Pointer Events for its bounded crop, comparison and stroke overlays. The Python renderer determines saved pixels. [Sharp format documentation](https://sharp.pixelplumbing.com/api-output/) · [React Konva](https://konvajs.org/docs/react/index.html) · [Fabric.js](https://fabricjs.com/)

## Agent workflow

```bash
bun run resaleflow image-tools list
bun run resaleflow image-tools describe image.edit
bun run resaleflow image inspect original.heic
bun run resaleflow image review front.jpg detail.jpg label.jpg
bun run resaleflow image group front.jpg detail.jpg label.jpg
bun run resaleflow image contact-sheet front.jpg detail.jpg label.jpg --output proof.png
bun run resaleflow image mask original.heic --method grabcut \
  --rectangle 0.12 0.10 0.90 0.86 --output mask.png
bun run resaleflow image validate-recipe recipe.json
bun run resaleflow image edit original.heic --mask mask.png --recipe recipe.json --output listing.png
bun run resaleflow image pair-matte dark.png light.png --output matte-review.png
bun run resaleflow upload <batch-id> listing.png 'Listing images' <original-id> recipe.json
```

Use the source SHA-256 and mask SHA-256 in version 2 JSON. Start with GrabCut when the product separates cleanly from the background. For optional model-assisted CLI work, use automatic BiRefNet-lite or a SAM 2.1 box with correction points, following the exact checkpoint setup in [Local background masks](RESALEFLOW-SEGMENTATION.md). Preserve an agent-created mask in the intake batch if a human needs to reopen the recipe with it. Use [stock media](RESALEFLOW-STOCK-MEDIA.md) for source, rights, retrieval date, and exact variant evidence. Grouping and image selection signals require review. Use the original's actual lossless rendition to review markings, age and wear.

To generate a square, white listing draft from a reviewed mask, use this recipe with the two actual digests returned by the tools. Set `subject` to false to keep the full original framing before fitting the canvas.

```json
{
  "schemaVersion": 2,
  "sourceSha256": "<64-character original SHA-256>",
  "maskSha256": "<64-character mask SHA-256>",
  "framing": {
    "width": 1600, "height": 1600, "padding": 100,
    "background": "#FFFFFF", "subject": true
  }
}
```

For phone-location privacy, choose a normalized derivative as the listing image. Portable packages may also include retained originals as evidence, which can carry camera metadata. Review the contents separately before sharing a package outside your organization.

For the paired-background experiment, hold camera position, focus, lighting, exposure and white balance fixed. Change only the neutral backdrop. Supply the actual sRGB background levels if they differ from black and white, using `--dark-level` and `--light-level`. The tool estimates soft opacity and straight foreground color in linear sRGB and reports both input digests. Treat its output as a review artifact and retain both captures. Tinted transmission, changes in reflections and refraction can violate the model. The diagnostic checks consistency with the model, and physical alignment still needs visual review.

## Scope and evidence

On the 320 × 213 synthetic HEIC, the rectangle-guided CLI mask took 0.30 s and 80,472 KiB peak RSS. The digest-bound render into a 640 × 640 frame took 0.19 s and 41,596 KiB. Both measurements include process startup on vivobo. The separate model benchmark reports a substantially larger CPU and memory requirement.

This pass qualifies phone HEIC, AVIF, common single-frame raster inputs, EXIF and ICC handling, source and rendered digests, mask alignment and corrections, machine duplicate suggestions, and guarded stock approvals. The optics and paired-background checks use synthetic fixtures. The [Intel GPU experiment](RESALEFLOW-SEGMENTATION.md#intel-gpu-experiment) produced a matching SAM mask on one fixture. The measured cold CPU run was faster on this host. Open work includes production GPU execution, real-camera tests for optics and transparent materials, automatic glass matting, HDR conversion, animation, multilayer TIFF and visual embeddings.

See the [desktop studio](screenshots/image-studio-desktop.png), [phone comparison](screenshots/image-studio-mobile.png), [batch preview](screenshots/image-studio-batch.png), and [stock library](screenshots/stock-media.png). These use original synthetic merchandise fixtures.
