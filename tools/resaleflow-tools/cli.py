"""Structured, offline ResaleFlow toolbox commands."""

import argparse
import csv
import importlib
import json
import logging
import os
import platform
import re
import resource
import shutil
import subprocess
import sys
import zipfile
from importlib.metadata import version
from pathlib import Path

from common import MIB, InvalidInput, MissingTool, read_file, receipt
from documents import (
    extract_csv,
    extract_eml,
    extract_invoice_candidate,
    extract_pdf,
    extract_xlsx,
    ocr_image,
    tesseract_info,
    validate_invoice_profile,
)
from image_batch import MAX_BATCH_BYTES, edit_batch, group_images
from image_recipe import MAX_RECIPE_BYTES, RECIPE_SCHEMA, recipe_digest, recipe_from
from image_review import MAX_REVIEW_MANIFEST_BYTES, photo_review
from imaging import (
    contact_sheet,
    image_edit,
    image_inspect,
    load_image,
    visible_background,
)

PACKAGES = {
    "defusedxml": "defusedxml",
    "ImageHash": "imagehash",
    "invoice2data": "invoice2data",
    "opencv-python-headless": "cv2",
    "openpyxl": "openpyxl",
    "pdfplumber": "pdfplumber",
    "Pillow": "PIL.Image",
    "pillow-heif": "pillow_heif",
    "zxing-cpp": "zxingcpp",
}

REGISTRY = {
    "document.extract": {
        "summary": "Read local PDF, CSV, XLSX or plain-text EML evidence. Optional OCR comparison and private literal-label invoice profiles.",
        "permission": "Local file read",
        "sideEffects": [],
        "example": "document extract invoice.pdf --invoice-template synthetic-distributor-v1",
        "result": "Source digest, pages with coordinates, table rows or MIME metadata, plus optional invoice candidates",
    },
    "image.inspect": {
        "summary": "Measure focus and tonal clipping, compute a perceptual hash, and decode barcodes.",
        "permission": "Local file read",
        "sideEffects": [],
        "example": "image inspect original.png",
        "result": "Source digest, oriented dimensions, heuristic diagnostics, and barcode coordinates",
    },
    "image.ocr": {
        "summary": "Run Tesseract on a local photo with its EXIF orientation applied.",
        "permission": "Local file read",
        "sideEffects": [],
        "optional": ["Tesseract"],
        "example": "image ocr label.jpg --language eng",
        "result": "Source digest, text and word-level coordinates and confidence",
    },
    "image.validate-recipe": {
        "summary": "Validate a v1 or v2 recipe without opening or writing image assets.",
        "permission": "Local file read",
        "sideEffects": [],
        "example": "image validate-recipe edit.json",
        "recipeSchema": RECIPE_SCHEMA,
        "result": "Validated recipe and canonical recipe digest",
    },
    "image.edit": {
        "summary": "Run a SHA-256-bound geometry, tone and background recipe with optional mask corrections.",
        "permission": "Local file read and private scratch write",
        "sideEffects": ["Creates one PNG at a new path"],
        "example": "image edit original.jpg --recipe edit.json --output derivative.png",
        "recipeSchema": RECIPE_SCHEMA,
        "result": "Source, output and optional mask digests and executed recipe",
    },
    "image.mask": {
        "summary": "Generate a source-bound mask with rectangle-guided GrabCut or optional offline BiRefNet Lite.",
        "permission": "Local file read and private scratch write",
        "optional": [
            "background-model Python extra",
            "verified BiRefNet Lite ONNX weights",
        ],
        "sideEffects": ["Creates one PNG mask at a new path"],
        "example": "image mask original.jpg --method grabcut --rectangle 0.15 0.15 0.85 0.85 --output mask.png",
        "result": "Output mask digest and model provenance",
    },
    "image.pair-matte": {
        "summary": "Estimate soft opacity from two aligned photos with locked exposure and different neutral backgrounds.",
        "permission": "Local file read and private scratch write",
        "sideEffects": ["Creates one RGBA PNG at a new path"],
        "example": "image pair-matte dark.png light.png --output matte.png",
        "result": "Both source digests, background levels, alpha diagnostics and output digest",
    },
    "image.sam2-mask": {
        "summary": "Generate a source-bound grayscale mask from a box and foreground or background points.",
        "permission": "Local file read and private scratch write",
        "optional": [
            "background-model Python extra",
            "verified SAM 2.1 Hiera Tiny ONNX weights",
        ],
        "sideEffects": ["Creates one PNG mask at a new path"],
        "example": "image sam2-mask original.jpg --assets private-models --prompts points.json --output mask.png",
        "result": "Output mask digest and model, source, prompt and geometry provenance",
    },
    "image.batch": {
        "summary": "Run up to 12 independent image recipes from a manifest.",
        "permission": "Local file read and private scratch write",
        "sideEffects": ["Creates one new PNG per successful manifest entry"],
        "example": "image batch --manifest batch.json --input-dir inputs --output-dir derivatives",
        "result": "Per-entry output receipt or error, with completed work retained",
    },
    "image.review": {
        "summary": "Inspect a photo set and suggest review order within supplied groups.",
        "permission": "Local file read",
        "sideEffects": [],
        "example": "image review front.jpg detail.jpg",
        "result": "Ordered source diagnostics, retained duplicates and tentative hero recommendations",
    },
    "image.group": {
        "summary": "Find exact and perceptual image duplicate candidates.",
        "permission": "Local file read",
        "sideEffects": [],
        "example": "image group first.jpg second.png --distance 6",
        "result": "Exact digest groups and near-duplicate candidate pairs in input order",
    },
    "image.contact-sheet": {
        "summary": "Assemble an ordered contact sheet of up to 24 local images.",
        "permission": "Local file read and private scratch write",
        "sideEffects": ["Creates one PNG at a new path"],
        "example": "image contact-sheet first.jpg second.jpg --output sheet.png",
        "result": "Input digests in order and output digest",
    },
}


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise InvalidInput(message)


def as_language(value):
    if not re.fullmatch(r"[a-z]{3}(?:_vert)?(?:\+[a-z]{3}(?:_vert)?){0,2}", value):
        raise argparse.ArgumentTypeError(
            "Use up to three Tesseract language names, such as eng+spa."
        )
    return value


def parse_args():
    parser = Parser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("doctor", help="Report local runtime and installed tools")
    commands.add_parser(
        "list", help="List tools with permissions, effects and examples"
    )
    describe = commands.add_parser("describe")
    describe.add_argument("operation", choices=REGISTRY.keys())
    commands.add_parser("smoke", help="Run synthetic local fixture smoke tests")

    document = commands.add_parser("document")
    document_actions = document.add_subparsers(dest="action", required=True)
    extract = document_actions.add_parser("extract")
    extract.add_argument("file", type=Path)
    extract.add_argument(
        "--pages", type=int, choices=range(1, 26), default=5, metavar="1..25"
    )
    extract.add_argument("--ocr", action="store_true")
    extract.add_argument(
        "--compare-ocr-page",
        type=int,
        action="append",
        default=[],
        metavar="PAGE",
        help="Retain an OCR alternative on a selected PDF page, up to four pages",
    )
    extract.add_argument("--language", type=as_language, default="eng")
    templates = extract.add_mutually_exclusive_group()
    templates.add_argument("--invoice-template", choices=["synthetic-distributor-v1"])
    templates.add_argument(
        "--invoice-profile", type=Path, help="Private version 1 literal-label profile"
    )
    extract.add_argument("--delimiter", choices=[",", ";", "\t"], default=",")

    image = commands.add_parser("image")
    actions = image.add_subparsers(dest="action", required=True)
    inspect = actions.add_parser("inspect")
    inspect.add_argument("file", type=Path)
    ocr = actions.add_parser("ocr")
    ocr.add_argument("file", type=Path)
    ocr.add_argument("--language", type=as_language, default="eng")
    recipe = actions.add_parser("validate-recipe")
    recipe.add_argument("file", type=Path)
    edit = actions.add_parser("edit")
    edit.add_argument("file", type=Path)
    edit.add_argument("--recipe", type=Path, required=True)
    edit.add_argument("--mask", type=Path)
    edit.add_argument("--output", type=Path, required=True)
    matte = actions.add_parser("pair-matte")
    matte.add_argument("file", type=Path)
    matte.add_argument("light", type=Path)
    matte.add_argument("--dark-level", type=int, default=0)
    matte.add_argument("--light-level", type=int, default=255)
    matte.add_argument("--output", type=Path, required=True)
    mask = actions.add_parser("mask")
    mask.add_argument("file", type=Path)
    mask.add_argument("--method", choices=["birefnet", "grabcut"], default="birefnet")
    mask.add_argument(
        "--rectangle", type=float, nargs=4, metavar=("LEFT", "TOP", "RIGHT", "BOTTOM")
    )
    mask.add_argument("--assets", type=Path)
    mask.add_argument("--output", type=Path, required=True)
    mask.add_argument("--recipe", type=Path)
    mask.add_argument("--provider", choices=["cpu"])
    mask.add_argument("--threads", type=int, choices=range(1, 5))
    sam2 = actions.add_parser("sam2-mask")
    sam2.add_argument("file", type=Path)
    sam2.add_argument("--assets", type=Path, required=True)
    sam2.add_argument("--prompts", type=Path, required=True)
    sam2.add_argument("--output", type=Path, required=True)
    sam2.add_argument("--recipe", type=Path)
    sam2.add_argument("--provider", choices=["cpu"], default="cpu")
    sam2.add_argument("--threads", type=int, choices=range(1, 5), default=2)
    batch = actions.add_parser("batch")
    batch.add_argument("--manifest", type=Path, required=True)
    batch.add_argument("--input-dir", type=Path, required=True)
    batch.add_argument("--output-dir", type=Path, required=True)
    review = actions.add_parser("review")
    review.add_argument("files", type=Path, nargs="*")
    review.add_argument("--manifest", type=Path)
    review.add_argument("--input-dir", type=Path)
    group = actions.add_parser("group")
    group.add_argument("files", type=Path, nargs="+")
    group.add_argument(
        "--distance", type=int, choices=range(17), default=6, metavar="0..16"
    )
    sheet = actions.add_parser("contact-sheet")
    sheet.add_argument("files", type=Path, nargs="+")
    sheet.add_argument("--output", type=Path, required=True)
    return parser.parse_args()


def doctor():
    packages = {}
    for distribution, module in PACKAGES.items():
        try:
            importlib.import_module(module)
            packages[distribution] = {
                "status": "available",
                "version": version(distribution),
            }
        except (ImportError, OSError):
            packages[distribution] = {"status": "unavailable"}
    tesseract = shutil.which("tesseract")
    optional = {"status": "unavailable"}
    if tesseract:
        try:
            languages = subprocess.run(
                [tesseract, "--list-langs"],
                capture_output=True,
                timeout=3,
                check=True,
                text=True,
            ).stdout.splitlines()[1:101]
            optional = {
                "status": "available",
                "version": tesseract_info(tesseract),
                "languages": languages,
            }
        except (subprocess.SubprocessError, OSError, IndexError):
            optional = {"status": "unhealthy"}
    background_model = {"status": "unavailable"}
    try:
        importlib.import_module("onnxruntime")
        background_model = {
            "status": "runtime-available",
            "version": version("onnxruntime"),
            "operations": ["image.mask:birefnet", "image.sam2-mask"],
        }
    except (ImportError, OSError):
        pass
    ready = all(item["status"] == "available" for item in packages.values())
    return (
        {
            "python": platform.python_version(),
            "packages": packages,
            "optional": {"tesseract": optional, "backgroundModel": background_model},
            "ready": ready,
        },
        0 if ready else 3,
    )


def document_action(args):
    extension = args.file.suffix.lower()
    if extension != ".pdf" and (
        args.ocr
        or args.compare_ocr_page
        or args.invoice_template
        or args.invoice_profile
    ):
        raise InvalidInput("PDF OCR and invoice templates apply only to PDF inputs.")
    data = read_file(args.file)
    match extension:
        case ".pdf":
            extracted = extract_pdf(
                data, args.pages, args.ocr, args.language, args.compare_ocr_page
            )
            profile_data = (
                read_file(args.invoice_profile, limit=16 * 1024)
                if args.invoice_profile
                else None
            )
            profile = (
                validate_invoice_profile(json.loads(profile_data))
                if profile_data is not None
                else None
            )
            if args.invoice_template or profile:
                template_name = (
                    profile["template"] if profile else args.invoice_template
                )
                if extracted["truncated"] or any(
                    page["truncated"] for page in extracted["pages"]
                ):
                    extracted["invoice"] = {
                        "status": "incomplete",
                        "template": template_name,
                    }
                else:
                    extracted["invoice"] = (
                        extract_invoice_candidate(extracted["pages"], profile)
                        if profile
                        else extract_invoice_candidate(extracted["pages"])
                    )
                if profile_data is not None:
                    extracted["invoice"]["profileSource"] = receipt(profile_data)
        case ".csv":
            extracted = extract_csv(data, args.delimiter)
        case ".xlsx":
            extracted = extract_xlsx(data)
        case ".eml":
            extracted = extract_eml(data)
        case _:
            raise InvalidInput("Choose a PDF, CSV, XLSX or EML input.")
    return {"source": receipt(data), "kind": extension[1:], **extracted}


def image_action(args):
    if (
        args.action in ("contact-sheet", "edit", "mask", "sam2-mask", "pair-matte")
        and args.output.suffix.lower() != ".png"
    ):
        raise InvalidInput("Use a .png derivative output path.")
    if args.action == "contact-sheet":
        return contact_sheet(args.files, args.output)
    if args.action == "batch":
        return edit_batch(
            read_file(args.manifest, limit=MAX_BATCH_BYTES),
            args.input_dir,
            args.output_dir,
        )
    if args.action == "review":
        manifest = (
            read_file(args.manifest, limit=MAX_REVIEW_MANIFEST_BYTES)
            if args.manifest
            else None
        )
        return photo_review(args.files, manifest=manifest, input_dir=args.input_dir)
    if args.action == "group":
        return group_images(args.files, args.distance)
    if args.action == "validate-recipe":
        recipe = recipe_from(read_file(args.file, limit=MAX_RECIPE_BYTES))
        return {"recipe": recipe, "recipeSha256": recipe_digest(recipe)}
    source = read_file(args.file)
    match args.action:
        case "pair-matte":
            from pair_matte import pair_matte

            return pair_matte(
                source,
                read_file(args.light),
                args.dark_level,
                args.light_level,
                args.output,
            )
        case "inspect":
            return image_inspect(source)
        case "ocr":
            return {
                "source": receipt(source),
                **ocr_image(visible_background(load_image(source)), args.language),
            }
        case "mask":
            recipe = (
                recipe_from(read_file(args.recipe, limit=MAX_RECIPE_BYTES))
                if args.recipe
                else None
            )
            if args.method == "grabcut":
                from image_masks import grabcut_mask

                if args.rectangle is None or any(
                    option is not None
                    for option in (args.assets, args.provider, args.threads)
                ):
                    raise InvalidInput(
                        "GrabCut requires --rectangle and uses the base image toolbox."
                    )
                return grabcut_mask(
                    source, output=args.output, rectangle=args.rectangle, recipe=recipe
                )

            from segmentation import generate_mask

            if args.assets is None or args.rectangle is not None:
                raise InvalidInput(
                    "BiRefNet requires --assets and does not accept --rectangle."
                )
            return generate_mask(
                source,
                output=args.output,
                assets=args.assets,
                provider=args.provider or "cpu",
                threads=args.threads or 2,
                recipe=recipe,
            )
        case "sam2-mask":
            from sam2_segmentation import (
                SAM2_MAX_PROMPT_BYTES,
                generate_sam2_mask,
                parse_sam2_prompts,
            )

            recipe = (
                recipe_from(read_file(args.recipe, limit=MAX_RECIPE_BYTES))
                if args.recipe
                else None
            )
            prompts = parse_sam2_prompts(
                read_file(args.prompts, limit=SAM2_MAX_PROMPT_BYTES)
            )
            return generate_sam2_mask(
                source,
                output=args.output,
                assets=args.assets,
                prompts=prompts,
                provider=args.provider,
                threads=args.threads,
                recipe=recipe,
            )
        case "edit":
            recipe = recipe_from(read_file(args.recipe, limit=MAX_RECIPE_BYTES))
            mask = read_file(args.mask) if args.mask else None
            return image_edit(source, recipe, mask, args.output)


def tool_metadata(operation):
    metadata = {"id": operation, **REGISTRY[operation]}
    if operation == "image.sam2-mask":
        from sam2_segmentation import SAM2_PROMPT_SCHEMA

        metadata["promptSchema"] = SAM2_PROMPT_SCHEMA
    return metadata


def apply_limit(kind, limit):
    current_soft, current_hard = resource.getrlimit(kind)
    candidates = [
        value
        for value in (current_soft, current_hard, limit)
        if value != resource.RLIM_INFINITY
    ]
    effective = min(candidates)
    resource.setrlimit(kind, (effective, effective))


def set_limits(args):
    # Set the numeric backend configuration before importing any parser or decoder.
    os.environ.update(
        OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", OPENCV_FOR_THREADS_NUM="1"
    )
    cpu_seconds, memory_mib = 45, 1536
    if args.command == "image":
        if args.action == "mask" and args.method == "birefnet":
            cpu_seconds, memory_mib = 90, 10 * 1024
        elif args.action == "sam2-mask":
            cpu_seconds, memory_mib = 60, 4 * 1024
    apply_limit(resource.RLIMIT_CPU, cpu_seconds)
    if sys.platform.startswith("linux"):
        apply_limit(resource.RLIMIT_AS, memory_mib * MIB)
    logging.disable(logging.CRITICAL)


def main():
    try:
        args = parse_args()
        set_limits(args)
        status = 0
        match args.command:
            case "doctor":
                result, status = doctor()
            case "list":
                result = {"tools": [tool_metadata(operation) for operation in REGISTRY]}
            case "describe":
                result = tool_metadata(args.operation)
            case "document":
                result = document_action(args)
            case "image":
                result = image_action(args)
                if args.action in ("batch", "review") and not result["complete"]:
                    status = 4
            case "smoke":
                from smoke import run

                result = run()
        print(
            json.dumps(
                {"schemaVersion": 1, **result}, ensure_ascii=True, allow_nan=False
            )
        )
        return status
    except InvalidInput as error:
        message, status, code = str(error), 2, "invalid_input"
    except MissingTool as error:
        message, status, code = str(error), 3, "unavailable"
    except ImportError:
        message, status, code = (
            "A local tool is unavailable. Run doctor.",
            3,
            "unavailable",
        )
    except (UnicodeError, zipfile.BadZipFile, csv.Error, ValueError):
        message, status, code = (
            "Input could not be parsed in the requested format.",
            2,
            "invalid_input",
        )
    except (FileNotFoundError, PermissionError):
        message, status, code = (
            "A local input or output path is unavailable.",
            2,
            "invalid_path",
        )
    except (MemoryError, subprocess.TimeoutExpired):
        message, status, code = (
            "Operation exceeded a local resource limit.",
            4,
            "resource_limit",
        )
    # Decoder exception messages can include arbitrary source text or local paths.
    except Exception as error:  # noqa: BLE001
        message, status, code = (
            f"Local operation failed ({type(error).__name__}).",
            4,
            "tool_error",
        )
    print(json.dumps({"error": {"code": code, "message": message}}), file=sys.stderr)
    return status


if __name__ == "__main__":
    sys.exit(main())
