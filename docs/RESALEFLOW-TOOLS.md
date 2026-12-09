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

    ./scripts/resaleflow-tools image inspect original.jpg
    ./scripts/resaleflow-tools image ocr label.jpg --language eng
    ./scripts/resaleflow-tools image contact-sheet front.jpg detail.jpg --output sheet.png
    ./scripts/resaleflow-tools image edit original.jpg --recipe edit.json --output derivative.png

Build `edit.json` with `schemaVersion` set to `1` and `sourceSha256` set to `source.sha256` from `image inspect`. Add needed optional properties. `describe image.edit` prints the JSON Schema.

- `perspective` takes normalized corner pairs ordered clockwise from the upper left. Coordinates refer to the EXIF-oriented source.
- `crop` takes normalized left, top, right and bottom bounds in the perspective-corrected image.
- `rotation` takes a clockwise angle that is a multiple of 90 degrees. `exposureFactor` permits a modest overall brightness adjustment from 0.7 through 1.3.
- `maskSha256` binds an optional manually prepared grayscale PNG passed with `--mask`. Supply the mask at the post-rotation dimensions. Black is transparent and white preserves opacity. This enables background removal when you have already separated the subject.
- `maxDimension` caps the longest edge after those operations at 4000 pixels by default.

The command creates a private PNG at a fresh path and records recipe, source, output, mask and tool versions. Inspect both images before proposing the derivative. Include actual-product images that show known defects, serial labels and relevant accessories. Similarity and quality scores are candidate signals. A decoded barcode is evidence to verify against the label and item variant.

## Version and license scope

The uv lock commits exact Python dependencies with registry file hashes. Verification used Linux amd64, CPython 3.12.15 and uv 0.13.0. The toolbox creates no application dependency on Python. Production application images can omit it. Optional OCR requires a Tesseract executable on `PATH` and the appropriate traineddata installed by the operator. `doctor` reports detected languages.

| Direct package | Version | Code license |
| --- | --- | --- |
| [pdfplumber](https://pypi.org/project/pdfplumber/0.11.11/) | 0.11.11 | MIT |
| [invoice2data](https://pypi.org/project/invoice2data/1.2.1/) | 1.2.1 | MIT |
| [openpyxl](https://pypi.org/project/openpyxl/3.1.5/) | 3.1.5 | MIT |
| [defusedxml](https://pypi.org/project/defusedxml/0.7.1/) | 0.7.1 | PSFL |
| [Pillow](https://pypi.org/project/Pillow/13.0.0/) | 13.0.0 | MIT-CMU |
| [OpenCV Python headless](https://pypi.org/project/opencv-python-headless/5.1.0.95/) | 5.1.0.95 | Apache-2.0 |
| [ImageHash](https://pypi.org/project/ImageHash/4.3.2/) | 4.3.2 | BSD-2-Clause |
| [ZXing-C++](https://pypi.org/project/zxing-cpp/3.2.1/) | 3.2.1 | Apache-2.0 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | 5.5.0 verified, optional executable | Apache-2.0 |

The repository distributes source and a dependency lock. The wheels and optional OCR runtime retain their own upstream notices. Review bundled codecs and native/transitive notices before distributing a preassembled toolbox image.

## Verification

The local smoke covers the three-line invoice with freight, tax and discount, an invoice with unknown tax and currency, native PDF words and ruled tables, CSV and XLSX, EML attachment hashes, EAN-13, deterministic geometry and masks, and ordered contact sheets. The same smoke passed label and raster PDF OCR using an unprivileged extraction of Ubuntu's Tesseract 5.5.0 packages with English traineddata. The normal smoke reports that OCR is unavailable when the executable is absent. A separate CLI check ran invoice extraction through the public command and verified that a named pipe is rejected before parsing.

## Boundaries and remaining evaluations

Inputs must be regular files up to 24 MiB. PDF extraction has a page cap and bounded text projections. XLSX inspection limits expanded ZIP size and entry count without extracting entries to disk. Image reads cap decoded pixels, and contact sheets cap the number of sources. Linux runs impose CPU and address-space limits. For unknown or hostile inputs, run the toolbox inside an isolated process with read-only mounted inputs, a private output directory and limits on CPU, memory and wall time. Avoid opening documents in automated environments with access to secrets.

Docling and PaddleOCR need layout/scan comparisons and a verified weight manifest. The first workflow uses pdfplumber, invoice2data and optional Tesseract. The workbench previews original PDFs with PDF.js through a private authenticated download. Model-based background selection with rembg needs rights and edge-quality verification. Sharp is a candidate for app-side thumbnails and is outside this Python editor. ImageMagick and ExifTool should be added only if concrete formats or metadata requirements exceed the present workflow. HEIC and animated or multipage images need format-specific support. Browser collection belongs in an isolated profile and remains separate from local parsing.
