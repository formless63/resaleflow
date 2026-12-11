"""Read bounded local sources into evidence. Every operation leaves the source intact."""

import csv
import email
import io
import itertools
import re
import shutil
import string
import subprocess
import zipfile
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from email import policy
from importlib.metadata import version

from common import MAX_PIXELS, MIB, InvalidInput, MissingTool, receipt

MAX_ROWS = 500
MAX_COLUMNS = 48
MAX_CELL = 1024
MAX_TABLE_CHARS = 120_000
MAX_TEXT = 60_000
MAX_WORDS = 2000
OCR_TIMEOUT = 10


def table_rows(rows):
    records = []
    characters = 0
    clipped = False
    for row_number, row in enumerate(itertools.islice(rows, MAX_ROWS + 1), start=1):
        if row_number > MAX_ROWS:
            clipped = True
            break
        values = []
        clipped |= len(row) > MAX_COLUMNS
        for value in row[:MAX_COLUMNS]:
            if isinstance(value, (str, bool)) or value is None:
                projected = value
            elif isinstance(value, (int, float, date, datetime, time, timedelta)):
                projected = str(value)
            else:
                # Openpyxl exposes array formulas as objects. Their text remains inert.
                projected = getattr(value, "text", None)
                clipped = True
            if isinstance(projected, str):
                clipped |= len(projected) > MAX_CELL
                projected = projected[:MAX_CELL]
            values.append(projected)
        characters += sum(len(value) for value in values if isinstance(value, str))
        if characters > MAX_TABLE_CHARS:
            clipped = True
            break
        records.append({"row": row_number, "values": values})
    return {"rows": records, "truncated": clipped or None}


def extract_csv(data, delimiter):
    with io.StringIO(data.decode("utf-8-sig"), newline="") as stream:
        return {
            "tables": [
                {
                    "name": "CSV",
                    **table_rows(csv.reader(stream, delimiter=delimiter, strict=True)),
                }
            ],
            "reader": {"name": "python-csv"},
        }


def extract_xlsx(data):
    from openpyxl import DEFUSEDXML, load_workbook

    if not DEFUSEDXML:
        raise MissingTool("openpyxl must use defusedxml.")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 512 or sum(entry.file_size for entry in entries) > 64 * MIB:
            raise InvalidInput("Workbook exceeds the expanded archive limit.")
        if any(entry.flag_bits & 1 for entry in entries):
            raise InvalidInput("Encrypted workbook entries are unsupported.")

    workbook = load_workbook(io.BytesIO(data), read_only=True, keep_links=False)
    try:
        tables = []
        for sheet in workbook.worksheets[:8]:
            # Ignore declared dimensions. They can be stale or attacker-controlled.
            sheet.reset_dimensions()
            rows = sheet.iter_rows(min_col=1, values_only=True)
            table = table_rows(rows)
            tables.append({"name": sheet.title, **table})
        return {
            "tables": tables,
            "truncated": len(workbook.worksheets) > 8 or None,
            "reader": {"name": "openpyxl", "version": version("openpyxl")},
            "warnings": [
                "Formulas are displayed as data. Numeric cell values are decoder projections."
            ],
        }
    finally:
        workbook.close()


def extract_eml(data):
    message = email.message_from_bytes(data, policy=policy.default)
    plain = message.get_body(preferencelist=("plain",))
    body = plain.get_content(errors="replace") if plain else ""
    parts = list(itertools.islice(message.iter_attachments(), 101))
    warnings = []
    if plain is None:
        warnings.append("No plain-text body was available.")
    if message.defects:
        warnings.append("The MIME parser reported structural defects in the message.")
    return {
        "headers": {
            key: str(message.get(key, ""))[:2048] for key in ("Subject", "From", "Date")
        },
        "text": body[:MAX_TEXT],
        "attachments": [
            {
                "part": index,
                "name": (part.get_filename() or "")[:1024],
                "contentType": part.get_content_type(),
                **receipt(content),
            }
            for index, part in enumerate(parts[:100], start=1)
            if (content := part.get_payload(decode=True)) is not None
        ],
        "truncated": (len(body) > MAX_TEXT or len(parts) > 100) or None,
        "reader": {"name": "python-email"},
        "warnings": warnings,
    }


def tesseract_info(executable):
    return subprocess.run(
        [executable, "--version"],
        capture_output=True,
        timeout=3,
        check=True,
        text=True,
    ).stdout.splitlines()[0]


def ocr_image(image, language):
    executable = shutil.which("tesseract")
    if not executable:
        raise MissingTool(
            "Tesseract is unavailable. Install it with the requested traineddata or omit OCR."
        )
    png = io.BytesIO()
    image.save(png, format="PNG")
    response = subprocess.run(
        [executable, "stdin", "stdout", "-l", language, "tsv"],
        input=png.getvalue(),
        capture_output=True,
        timeout=OCR_TIMEOUT,
        check=False,
    )
    if response.returncode != 0:
        raise InvalidInput(
            "Tesseract failed. Verify the requested traineddata and image."
        )
    rows = csv.DictReader(io.StringIO(response.stdout.decode("utf-8")), delimiter="\t")
    tokens = []
    truncated = False
    for word in rows:
        if word.get("level") != "5" or not word.get("text", "").strip():
            continue
        if len(tokens) == MAX_WORDS:
            truncated = True
            break
        left, top, width, height = (
            int(word[key]) for key in ("left", "top", "width", "height")
        )
        tokens.append(
            {
                "text": word["text"],
                "bbox": [left, top, left + width, top + height],
                "confidence": max(0.0, float(word["conf"])) / 100,
            }
        )
    return {
        "text": " ".join(token["text"] for token in tokens),
        "words": tokens,
        "coordinateSpace": "top-left pixels",
        "width": image.width,
        "height": image.height,
        "truncated": truncated or None,
        "reader": {"name": "tesseract", "version": tesseract_info(executable)},
    }


def raster_page(page, language):
    width, height = page.width * 200 / 72, page.height * 200 / 72
    if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
        raise InvalidInput("PDF raster exceeds the image limit.")
    rendered = page.to_image(resolution=200).original
    return {"page": page.page_number, **ocr_image(rendered, language)}


def pdf_table(table):
    data = table_rows(table.extract())
    for record, detected in zip(data["rows"], table.rows):
        record["cellBboxes"] = detected.cells[: len(record["values"])]
    return {"bbox": table.bbox, **data}


def pdf_page(page, run_ocr, language, compare_ocr=False):
    text = page.extract_text() or ""
    if not text.strip() and run_ocr and not compare_ocr:
        return raster_page(page, language)

    tokens = page.extract_words()
    table_warning = None
    tables = []
    if text.strip():
        if len(page.edges) <= 150:
            tables = [pdf_table(table) for table in page.find_tables()[:16]]
        else:
            table_warning = "The page exceeds the edge limit for ruled-table detection."
    native = {
        "page": page.page_number,
        "width": page.width,
        "height": page.height,
        "text": text[:MAX_TEXT],
        "words": [
            {
                "text": word["text"],
                "bbox": [word[key] for key in ("x0", "top", "x1", "bottom")],
            }
            for word in tokens[:MAX_WORDS]
        ],
        "coordinateSpace": "top-left PDF points",
        "tables": tables,
        "truncated": (len(text) > MAX_TEXT or len(tokens) > MAX_WORDS) or None,
        "reader": {"name": "pdfplumber", "version": version("pdfplumber")},
        "warning": "No native text found. OCR can be requested explicitly."
        if not text.strip()
        else table_warning,
    }
    if compare_ocr:
        try:
            raster = raster_page(page, language)
        except (MissingTool, InvalidInput, subprocess.SubprocessError) as error:
            native["ocrComparison"] = {
                "status": "unavailable" if isinstance(error, MissingTool) else "failed",
            }
        else:
            native_words = set(re.findall(r"\w+", native["text"].casefold()))
            scanned_words = set(re.findall(r"\w+", raster["text"].casefold()))
            native["ocrComparison"] = {
                "status": "available",
                "candidate": raster,
                "commonDistinctTokens": len(native_words & scanned_words),
                "ocrOnlyDistinctTokens": len(scanned_words - native_words),
                "nativeOnlyDistinctTokens": len(native_words - scanned_words),
            }
        if not text.strip():
            native["warning"] = "No native text found. Check the OCR candidate."
    return native


def extract_pdf(data, page_limit, run_ocr, language, compare_ocr_pages=()):
    import pdfplumber

    with pdfplumber.open(io.BytesIO(data)) as pdf:
        selected = set(compare_ocr_pages)
        if len(selected) > 4 or any(
            page < 1 or page > min(page_limit, len(pdf.pages)) for page in selected
        ):
            raise InvalidInput(
                "Select up to four OCR comparison pages within the extracted page range."
            )
        pages = []
        for page in pdf.pages[:page_limit]:
            pages.append(
                pdf_page(page, run_ocr, language, page.page_number in selected)
            )
            page.close()
        return {
            "pages": pages,
            "pageCount": len(pdf.pages),
            "truncated": len(pdf.pages) > page_limit or None,
        }


SYNTHETIC_PROFILE = {
    "schemaVersion": 1,
    "template": "synthetic-distributor-v1",
    "issuer": "ResaleFlow Fixture Supply",
    "aliases": ["ResaleFlow Fixture Supply"],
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
        "amount": "Total",
    },
}


def validate_invoice_profile(profile):
    def literal(value, limit):
        return (
            isinstance(value, str)
            and 1 <= len(value) <= limit
            and value.strip() == value
            and all(char.isprintable() for char in value)
        )

    keys = set(SYNTHETIC_PROFILE)
    if (
        not isinstance(profile, dict)
        or set(profile) != keys
        or type(profile["schemaVersion"]) is not int
        or profile["schemaVersion"] != 1
    ):
        raise InvalidInput(
            "Use an invoice profile object with the documented version 1 fields."
        )
    if (
        not isinstance(profile["template"], str)
        or not re.fullmatch(
            r"[a-z][a-z0-9-]{0,65}-v[1-9][0-9]{0,3}", profile["template"]
        )
        or not literal(profile["issuer"], 100)
        or not isinstance(profile["aliases"], list)
        or not 1 <= len(profile["aliases"]) <= 8
        or not all(literal(alias, 100) for alias in profile["aliases"])
        or not literal(profile["itemStart"], 80)
        or not literal(profile["itemEnd"], 80)
        or profile["itemStart"] == profile["itemEnd"]
        or not literal(profile["delimiter"], 1)
        or profile["delimiter"] not in string.punctuation
        or not isinstance(profile["labels"], dict)
        or set(profile["labels"]) != set(SYNTHETIC_PROFILE["labels"])
        or not all(literal(label, 80) for label in profile["labels"].values())
        or len(set(profile["labels"].values())) != len(profile["labels"])
    ):
        raise InvalidInput(
            "Use a versioned template name, literal markers and labels, and one punctuation delimiter."
        )
    return profile


def extract_invoice_candidate(pages, profile=SYNTHETIC_PROFILE):
    """Extract candidate fields for an explicitly selected delimited native-text layout."""
    from invoice2data.exceptions import RequiredFieldsMissingError
    from invoice2data.extract.invoice_template import InvoiceTemplate

    money = r"([0-9]{1,12}\.[0-9]{2})"
    groups = {
        "invoice_number": r"([A-Za-z0-9-]{1,64})",
        "currency": r"([A-Z]{3})",
    }
    patterns = {
        field: rf"(?m)^{re.escape(label)}: {groups.get(field, money)}$"
        for field, label in profile["labels"].items()
    }
    template_name = profile["template"]
    separator = f" {profile['delimiter']} "
    separator_pattern = re.escape(separator)
    item_pattern = (
        rf"^(?P<supplier_id>[\w-]{{1,64}}){separator_pattern}(?P<mpn>[\w-]{{1,64}}){separator_pattern}"
        rf"(?P<quantity>[1-9][0-9]{{0,5}}){separator_pattern}(?P<unit_cost>[0-9]{{1,12}}\.[0-9]{{2}}){separator_pattern}"
        r"(?P<line_total>[0-9]{1,12}\.[0-9]{2})$"
    )
    template = InvoiceTemplate(
        {
            "template_name": template_name,
            "issuer": profile["issuer"],
            "keywords": [
                r"(?m)^(?:" + "|".join(map(re.escape, profile["aliases"])) + ")$"
            ],
            "exclude_keywords": [],
            "fields": {
                **{
                    field: {"parser": "regex", "regex": pattern}
                    for field, pattern in patterns.items()
                },
                "items": {
                    "parser": "lines",
                    "start": rf"(?m)^{re.escape(profile['itemStart'])}$",
                    "end": rf"(?m)^{re.escape(profile['itemEnd'])}$",
                    "line": item_pattern,
                },
            },
            # Missing monetary values remain unknown rather than receiving a fallback currency or zero.
            "required_fields": ["invoice_number", "issuer"],
        }
    )
    native_pages = [page for page in pages if page["reader"]["name"] == "pdfplumber"]
    raw = "\n".join(page["text"] for page in native_pages)
    if not template.matches_input(raw):
        return {"template": template_name, "status": "no_match"}
    try:
        parsed = template.extract(raw, "", None)
    except RequiredFieldsMissingError:
        return {"template": template_name, "status": "incomplete"}

    fields = {
        field: parsed.get(field) if isinstance(parsed.get(field), str) else None
        for field in patterns
    }
    # The library supplies a default template currency. Require explicit source evidence.
    references = {}
    for field, pattern in patterns.items():
        reference = [
            {"page": page["page"], "line": index, "text": line}
            for page in native_pages
            for index, line in enumerate(page["text"].splitlines(), start=1)
            if re.fullmatch(pattern, line)
        ]
        fields[field] = fields[field] if len(reference) == 1 else None
        references[field] = reference

    items = []
    source_items = {}
    unmatched_lines = []
    inside = False
    for page in native_pages:
        for index, line in enumerate(page["text"].splitlines(), start=1):
            if line == profile["itemStart"]:
                inside = True
            elif line == profile["itemEnd"]:
                inside = False
            elif inside and line.strip():
                location = {"page": page["page"], "line": index, "text": line}
                if re.fullmatch(item_pattern, line):
                    source_items.setdefault(line, []).append(location)
                elif len(unmatched_lines) < MAX_WORDS:
                    unmatched_lines.append(location)
    for item in parsed.get("items", []):
        projection = {
            key: item[key]
            for key in ("supplier_id", "mpn", "quantity", "unit_cost", "line_total")
        }
        source_line = separator.join(projection.values())
        candidates = source_items.get(source_line, [])
        items.append(
            {
                **projection,
                "source": candidates.pop(0) if candidates else None,
                "extensionMatches": Decimal(item["quantity"])
                * Decimal(item["unit_cost"])
                == Decimal(item["line_total"]),
            }
        )

    charges = ("subtotal", "discount", "freight", "tax", "amount")
    warnings = []
    if unmatched_lines or inside or any(source_items.values()):
        warnings.append("Some item lines or boundaries need manual review.")
    reconciliation = None
    if all(fields[key] is not None for key in charges) and items:
        subtotal, discount, freight, tax, amount = (
            Decimal(fields[key]) for key in charges
        )
        expected = subtotal - discount + freight + tax
        lines_total = sum((Decimal(item["line_total"]) for item in items), Decimal(0))
        reconciliation = {
            "expectedTotal": str(expected),
            "totalMatches": expected == amount,
            "lineSum": str(lines_total),
            "subtotalMatches": lines_total == subtotal,
        }
        if not (
            expected == amount
            and lines_total == subtotal
            and all(item["extensionMatches"] for item in items)
        ):
            warnings.append("Invoice totals or extensions do not reconcile.")
    else:
        warnings.append(
            "Some values or lines are missing. Reconciliation remains unknown."
        )
    return {
        "template": template_name,
        "status": "candidate",
        "engineVersion": version("invoice2data"),
        "issuer": parsed["issuer"],
        "fields": fields,
        "sources": references,
        "items": items,
        "unmatchedItemLines": unmatched_lines,
        "reconciliation": reconciliation,
        "warnings": warnings,
        "merchandiseState": "ordered",
    }
