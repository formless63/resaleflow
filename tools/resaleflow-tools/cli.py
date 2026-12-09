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
    extract_pdf,
    extract_xlsx,
    ocr_image,
    synthetic_invoice,
    tesseract_info,
)
from imaging import (
    RECIPE_SCHEMA,
    contact_sheet,
    image_edit,
    image_inspect,
    load_image,
    recipe_from,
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
    "zxing-cpp": "zxingcpp",
}

REGISTRY = {
    "document.extract": {
        "summary": "Read local PDF, CSV, XLSX or plain-text EML evidence. Optional OCR and synthetic supplier invoice template.",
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
    "image.edit": {
        "summary": "Run a SHA-256-bound geometry, exposure and optional background transparency recipe.",
        "permission": "Local file read and private scratch write",
        "sideEffects": ["Creates one PNG at a new path"],
        "example": "image edit original.jpg --recipe edit.json --output derivative.png",
        "recipeSchema": RECIPE_SCHEMA,
        "result": "Source, output and optional mask digests and executed recipe",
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
    extract.add_argument("--language", type=as_language, default="eng")
    extract.add_argument("--invoice-template", choices=["synthetic-distributor-v1"])
    extract.add_argument("--delimiter", choices=[",", ";", "\t"], default=",")

    image = commands.add_parser("image")
    actions = image.add_subparsers(dest="action", required=True)
    inspect = actions.add_parser("inspect")
    inspect.add_argument("file", type=Path)
    ocr = actions.add_parser("ocr")
    ocr.add_argument("file", type=Path)
    ocr.add_argument("--language", type=as_language, default="eng")
    edit = actions.add_parser("edit")
    edit.add_argument("file", type=Path)
    edit.add_argument("--recipe", type=Path, required=True)
    edit.add_argument("--mask", type=Path)
    edit.add_argument("--output", type=Path, required=True)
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
    ready = all(item["status"] == "available" for item in packages.values())
    return (
        {
            "python": platform.python_version(),
            "packages": packages,
            "optional": {"tesseract": optional},
            "ready": ready,
        },
        0 if ready else 3,
    )


def document_action(args):
    extension = args.file.suffix.lower()
    if extension != ".pdf" and (args.ocr or args.invoice_template):
        raise InvalidInput("PDF OCR and invoice templates apply only to PDF inputs.")
    data = read_file(args.file)
    match extension:
        case ".pdf":
            extracted = extract_pdf(data, args.pages, args.ocr, args.language)
            if args.invoice_template:
                if extracted["truncated"] or any(
                    page["truncated"] for page in extracted["pages"]
                ):
                    extracted["invoice"] = {
                        "status": "incomplete",
                        "template": args.invoice_template,
                    }
                else:
                    extracted["invoice"] = synthetic_invoice(extracted["pages"])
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
        args.action in ("contact-sheet", "edit")
        and args.output.suffix.lower() != ".png"
    ):
        raise InvalidInput("Use a .png derivative output path.")
    if args.action == "contact-sheet":
        return contact_sheet(args.files, args.output)
    source = read_file(args.file)
    match args.action:
        case "inspect":
            return image_inspect(source)
        case "ocr":
            return {
                "source": receipt(source),
                **ocr_image(visible_background(load_image(source)), args.language),
            }
        case "edit":
            recipe = recipe_from(read_file(args.recipe, limit=16_384))
            mask = read_file(args.mask) if args.mask else None
            return image_edit(source, recipe, mask, args.output)


def set_limits():
    # Set the numeric backend configuration before importing any parser or decoder.
    os.environ.update(
        OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", OPENCV_FOR_THREADS_NUM="1"
    )
    resource.setrlimit(resource.RLIMIT_CPU, (45, 45))
    if sys.platform.startswith("linux"):
        resource.setrlimit(resource.RLIMIT_AS, (1536 * MIB, 1536 * MIB))
    logging.disable(logging.CRITICAL)


def main():
    try:
        set_limits()
        args = parse_args()
        status = 0
        match args.command:
            case "doctor":
                result, status = doctor()
            case "list":
                result = {
                    "tools": [{"id": key, **data} for key, data in REGISTRY.items()]
                }
            case "describe":
                result = {"id": args.operation, **REGISTRY[args.operation]}
            case "document":
                result = document_action(args)
            case "image":
                result = image_action(args)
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
