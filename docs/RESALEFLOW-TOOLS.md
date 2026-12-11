# Offline tools for ResaleFlow

Run these commands inside the checkout with Python 3.12 and uv. The toolbox works in private scratch space. It needs no app, database, object store, browser, model endpoint or marketplace account. Its output is evidence for review and gives you the SHA-256 needed to tie it back to the original asset. Use the application's authenticated workflows to record reviewed findings and upload derivatives.

    uv sync --project tools/resaleflow-tools --locked
    ./scripts/resaleflow-tools doctor
    ./scripts/resaleflow-tools list
    ./scripts/resaleflow-tools describe image.edit
    ./scripts/resaleflow-tools smoke

Commands emit a versioned JSON object on stdout. Errors go to stderr as JSON. Exit 0 means success, 2 means invalid input or an unusable path, 3 means an unavailable tool or runtime, and 4 means the operation encountered a resource limit or tool failure. Operating-system signals may terminate an operation with the usual shell exit status. Keep the work directory private because output may contain invoice text, labels, identifiers, or mailbox data.

## Document evidence

    ./scripts/resaleflow-tools document extract received.pdf --pages 10 > evidence.json
    ./scripts/resaleflow-tools document extract label-scan.pdf --ocr --language eng > scan-evidence.json
    ./scripts/resaleflow-tools document extract fixture.pdf --invoice-template synthetic-distributor-v1 > invoice.json
    ./scripts/resaleflow-tools document extract manifest.xlsx > manifest.json
    ./scripts/resaleflow-tools document extract manifest.csv --delimiter ';' > manifest.json
    ./scripts/resaleflow-tools document extract receipt.eml > receipt.json

PDF pages contain extracted text, inferred ruled tables, and word coordinates relative to the top left in PDF points. Coordinates from OCR are pixels at the reported raster dimensions. OCR uses Tesseract via stdin, only on PDF pages with no native text when the `--ocr` flag is supplied. An OCR word confidence is the engine's score. Native PDF extraction has no calibrated confidence score. When a PDF has both native text and scanned portions, inspect the scan separately.

The synthetic supplier template demonstrates a complete invoice projection. It returns supplier codes, MPNs, quantities, raw decimal strings, line and invoice reconciliation, and page/line references. Unknown charges stay unknown. Ordered merchandise needs separate receipt verification. This template supports the synthetic supplier's explicit text layout. Use the extraction evidence to review other invoice layouts and add tested supplier templates as needed.

CSV accepts UTF-8 and the explicitly selected delimiter. XLSX displays formula expressions and projected scalar values. Preserve original textual amounts and verify any money inferred from spreadsheet numeric cells against the source. EML returns plain text, selected headers and attachment hashes. It leaves HTML, nested attachments and attachment paths unprocessed.

## Image studio

    ./scripts/resaleflow-tools image inspect original.heic
    ./scripts/resaleflow-tools image ocr label.jpg --language eng
    ./scripts/resaleflow-tools image contact-sheet front.jpg detail.jpg --output sheet.png
    ./scripts/resaleflow-tools image group front.jpg detail.jpg --distance 6
    ./scripts/resaleflow-tools image edit original.jpg --recipe edit.json --output derivative.png

Build the recipe with `schemaVersion` set to 1 or 2 and `sourceSha256` set to the digest from `image inspect`. Run `describe image.edit` for the machine-readable schema. Version 1 recipes still work. The command writes a private PNG to a fresh path and returns the original and output digests, recipe, and tool versions.

The operations run in this order.

1. Decode the original. JPEG, PNG, WebP, TIFF, HEIF/HEIC and AVIF are supported for single images. The decoder uses normative HEIF container transforms and EXIF orientation for JPEG and other conventional raster formats. It converts embedded ICC profiles through Little CMS and supported SDR Display P3 HEIF profiles to sRGB. The derivative contains no original metadata. The receipt flags particular inputs that need extra orientation or color review. High-bit-depth and HDR output needs separate qualification.
2. Apply `perspective`, `crop`, then clockwise `rotation`. Perspective takes four normalized corners starting at upper left and continuing clockwise. Crop takes normalized left, top, right and bottom bounds. Rotation takes 0, 90, 180 or 270 degrees. Version 2 then accepts clockwise `straightenDegrees` from −15 through 15 around the image center. It expands the transparent canvas to keep the original corners. The receipt gives the resulting geometry size for mask alignment.
3. Adjust color and tone. Version 2 adds `whiteBalance` RGB gains from 0.75 through 1.25, applied before `exposureFactor`. Exposure accepts 0.7 through 1.3 in either version. Version 2 then applies `contrastFactor` from 0.75 through 1.25 and `saturationFactor` from 0.5 through 1.5.
4. Apply an optional grayscale PNG mask from `--mask` with a matching `maskSha256`. Its dimensions must match the image after geometry and before resizing. In version 2, `maskRefinement` optionally thresholds from 0 through 255, expands or contracts by `offset` from −12 through 12 pixels, and feathers by 0 through 12 pixels. Then `maskCorrections` applies up to 32 ordered erase or restore strokes. Each stroke specifies `mode`, up to 64 normalized `points`, and a `radius` from 0.001 through 0.2 of the short image side. Corrections without an external mask start from a fully opaque mask. Restoring a mask cannot create pixels where the original is transparent.
5. Resize to `maxDimension` or use version 2 `framing`. An exact frame takes `width` and `height` from 64 through 4000 pixels, optional `padding` in pixels, and a `background` of `transparent` or an opaque `#RRGGBB` color. The renderer fits and centers the image within the frame without upscaling. If you specify both options, the frame must fit within `maxDimension`.

### Background selection

    ./scripts/resaleflow-tools image mask original.jpg --method grabcut --rectangle 0.15 0.15 0.85 0.85 --output mask.png

Draw the rectangle around the merchandise with visible background on every side. GrabCut uses the rectangle as a foreground hint on an at-most-800-pixel working raster, then projects the mask to the original geometry. Pass the same `--recipe` to both masking and editing when a crop, rotation or perspective change is needed. Use the returned `mask_sha256` in the edit recipe and pass the mask file with `--mask`. Review thin cables, transparent materials, cutouts and reflections in particular. Use corrections to preserve any merchandise pixels lost at the mask edge.

The optional BiRefNet Lite ONNX runtime also produces masks without a rectangle. The locked extra, verified model download, licensing and measured RAM requirements are documented in the [segmentation guide](RESALEFLOW-SEGMENTATION.md).

### Batch and similarity review

Run `image batch --manifest batch.json --input-dir originals --output-dir derivatives` with a JSON object containing `schemaVersion: 1` and up to 12 `entries`. Each entry has a unique portable `id`, a source basename, a complete recipe object, and an optional mask basename. The command writes `<id>.png` for each successful entry and leaves those outputs in place when another entry fails. A partially failed batch exits 4 and prints the per-entry results on stdout. Reuse successful results and retry the remaining entries with an updated manifest.

Grouping compares two to 24 photos. It reports exact SHA-256 groups and perceptual near-duplicate pairs separately.

    ./scripts/resaleflow-tools image review front.jpg detail.jpg label.jpg
    ./scripts/resaleflow-tools image review --manifest review.json --input-dir originals

Photo review accepts one to 24 inputs. A version 1 manifest has an entries array with a source basename, an optional unique id and an optional group label on each row. The JSON report preserves every photo and its input position, including exact duplicates and unreadable files. Each operator-assigned group gets a suggested hero and review order. Unlabelled entries share a review set. The output includes the ranking priority and each recommendation's reason codes. Exact duplicates stay in the report. A partially unreadable review exits 4 and still prints its report on stdout.

The image sample flags small resolution, unusually narrow or wide aspect ratios, low edge detail, and large near-black or near-white areas. Those areas can be deliberate background and are not conclusive evidence of clipping. Photos with alpha can expose visible coverage and edge contact. On opaque photos the border sample can describe uniformity, with no inferred subject mask. Barcode checks use the oriented sample raster, so use the full image inspect command when looking for small labels. Similarity, barcode and review suggestions require human confirmation.

## Version and license scope

The uv lock commits exact Python dependencies with registry file hashes. Verification used Linux amd64, CPython 3.12.15 and uv 0.13.0. The toolbox creates no application dependency on Python. Production application images can omit it. Optional OCR requires a Tesseract executable on `PATH` and the appropriate traineddata installed by the operator. `doctor` reports detected languages.

| Direct package | Version | Code license |
| --- | --- | --- |
| [pdfplumber](https://pypi.org/project/pdfplumber/0.11.11/) | 0.11.11 | MIT |
| [invoice2data](https://pypi.org/project/invoice2data/1.2.1/) | 1.2.1 | MIT |
| [openpyxl](https://pypi.org/project/openpyxl/3.1.5/) | 3.1.5 | MIT |
| [defusedxml](https://pypi.org/project/defusedxml/0.7.1/) | 0.7.1 | PSFL |
| [Pillow](https://pypi.org/project/Pillow/13.0.0/) | 13.0.0 | MIT-CMU |
| [pillow-heif](https://pypi.org/project/pillow-heif/1.9.0/) | 1.9.0, tested wheel libheif 1.23.7 | BSD-3-Clause wrapper, see wheel notices for codecs |
| [OpenCV Python headless](https://pypi.org/project/opencv-python-headless/5.1.0.95/) | 5.1.0.95 | Apache-2.0 |
| [ImageHash](https://pypi.org/project/ImageHash/4.3.2/) | 4.3.2 | BSD-2-Clause |
| [ZXing-C++](https://pypi.org/project/zxing-cpp/3.2.1/) | 3.2.1 | Apache-2.0 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | 5.5.0 verified, optional executable | Apache-2.0 |

The repository distributes source and a dependency lock. The wheels and optional OCR runtime retain their own upstream notices. Review bundled codecs and native/transitive notices before distributing a preassembled toolbox image.

## Verification

The local smoke covers the three-line invoice with freight, tax and discount, an invoice with unknown tax and currency, native PDF words and ruled tables, CSV and XLSX, EML attachment hashes, and EAN-13. Imaging fixtures verify deterministic v1 geometry, v2 tonal controls and mask edits, exact-size framing, center straightening, alpha-subject bounds, AVIF and HEIF decoding, orientation metadata and ICC stripping, GrabCut source alignment, batch continuation, similarity candidates and ordered contact sheets. A separate synthetic perspective fixture produced identical v1 bytes with the previous editor. The same smoke passed label and raster PDF OCR using an unprivileged extraction of Ubuntu's Tesseract 5.5.0 packages with English traineddata. The normal smoke reports that OCR is unavailable when the executable is absent. A separate CLI check ran invoice extraction through the public command and verified that a named pipe is rejected before parsing.

## Boundaries and remaining evaluations

Inputs must be regular files up to 24 MiB. PDF extraction has a page cap and bounded text projections. XLSX inspection limits expanded ZIP size and entry count without extracting entries to disk. Image reads cap decoded pixels, and contact sheets cap the number of sources. Linux runs impose CPU and address-space limits. For unknown or hostile inputs, run the toolbox inside an isolated process with read-only mounted inputs, a private output directory and limits on CPU, memory and wall time. Avoid opening documents in automated environments with access to secrets.

Docling and PaddleOCR need layout/scan comparisons and a verified weight manifest. The first workflow uses pdfplumber, invoice2data and optional Tesseract. The workbench previews original PDFs with PDF.js through a private authenticated download. The optional model uses a pinned ONNX runtime directly to keep inference and model acquisition explicit. Sharp is a candidate for app-side thumbnails. ImageMagick and ExifTool are candidates for additional formats or metadata requirements. Animated or multipage images remain outside the photo editor. Browser collection belongs in an isolated profile and remains separate from local parsing.

## Selected-page OCR comparison

Use `./scripts/resaleflow-tools document extract invoice.pdf --pages 8 --ocr --compare-ocr-page 2 --compare-ocr-page 5` to extract native text, OCR scanned-only pages and compare explicit mixed pages. The comparison retains OCR text, word boxes and confidence in raster coordinates alongside native words and ruled-table cell boxes in PDF points. The distinct-token counts help locate disagreements. They do not establish characters, line quantities or values. Verify those against the source and retain the correction separately. The comparison accepts up to four selected pages per run and never silently replaces native text or supplier template fields. The synthetic check includes a raster-only SKU on a page with a native header. [Optional toolbox image and Compose profile](RESALEFLOW-OPERATIONS-MATURITY.md#optional-services)

## Private supplier profiles

Use a versioned JSON profile in the ignored operations workspace for an invoice with a predictable native-text layout. The profile selects a literal issuer alias and item boundaries. Header fields use the exact label followed by a colon and a space. Within the item boundaries, separate supplier ID, MPN, quantity, unit cost and extended cost with the configured punctuation and surrounding spaces. This adapter accepts two-decimal amounts and does not guess unknown charges or interpret credits, wrapped columns or arbitrary OCR text.

```json
{
  "schemaVersion": 1,
  "template": "fixture-supply-v1",
  "issuer": "Fixture Supply",
  "aliases": ["Fixture Supply", "Fixture Supply Ltd."],
  "itemStart": "BEGIN ITEMS",
  "itemEnd": "END ITEMS",
  "delimiter": "|",
  "labels": {
    "invoice_number": "Invoice",
    "currency": "Currency",
    "subtotal": "Subtotal",
    "discount": "Discount",
    "freight": "Freight",
    "tax": "Tax",
    "amount": "Total"
  }
}
```

Run `./scripts/resaleflow-tools document extract invoice.pdf --invoice-profile profile.json`. The receipt includes the exact profile digest, template identifier, source lines, line-extension checks and grand-total reconciliation. Verify the issuer, fields and every expected line against the source. Test a known invoice with a deliberate mismatch or missing value before adopting a profile and increase the template version when you change its layout. Profiles cannot include executable code, raw regexes, or implicit default currency. Keep before-and-after examples and any genuine supplier identifiers private. Convert verified candidates into the separate invoice review contract for exact provisional allocations.
