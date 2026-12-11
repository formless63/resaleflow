"""Synthetic acceptance fixtures for the installed toolbox."""

import io
import json
import shutil
import tempfile
from pathlib import Path

from common import InvalidInput, receipt
from documents import (
    SYNTHETIC_PROFILE,
    extract_csv,
    extract_eml,
    extract_invoice_candidate,
    extract_pdf,
    extract_xlsx,
    ocr_image,
    validate_invoice_profile,
)
from image_recipe import recipe_from
from image_smoke import run as run_image_smoke
from imaging import contact_sheet, image_edit, image_inspect

INVOICE_LINES = (
    "ResaleFlow Fixture Supply",
    "Invoice: FIXTURE-2026-12",
    "Currency: USD",
    "BEGIN ITEMS",
    "WID-01 | WIDGET-X | 3 | 20.00 | 60.00",
    "CAB-02 | CABLE-R | 2 | 10.00 | 20.00",
    "MNT-03 | MOUNT-A | 1 | 7.50 | 7.50",
    "END ITEMS",
    "Subtotal: 87.50",
    "Discount: 7.50",
    "Freight: 8.00",
    "Tax: 4.40",
    "Total: 92.40",
)


def invoice_pdf(lines, shapes=()):
    drawing = ["BT /F1 13 Tf 40 750 Td"]
    for index, text in enumerate(lines):
        if index:
            drawing.append("0 -22 Td")
        drawing.append(f"({text}) Tj")
    content = ("\n".join([*drawing, "ET", *shapes]) + "\n").encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
            b"/Resources << /Font << /F1 5 0 R >> >> >>"
        ),
        f"<< /Length {len(content)} >>\nstream\n".encode() + content + b"endstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    buffer = io.BytesIO()
    buffer.write(b"%PDF-1.4\n")
    offsets = []
    for index, body in enumerate(objects, start=1):
        offsets.append(buffer.tell())
        buffer.write(f"{index} 0 obj\n".encode() + body + b"\nendobj\n")
    crossref = buffer.tell()
    buffer.write(f"xref\n0 {len(offsets) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        buffer.write(f"{offset:010d} 00000 n \n".encode())
    buffer.write(
        f"trailer\n<< /Size {len(offsets) + 1} /Root 1 0 R >>\nstartxref\n{crossref}\n%%EOF\n".encode()
    )
    return buffer.getvalue()


def check_invoice():
    document = extract_pdf(invoice_pdf(INVOICE_LINES), 5, False, "eng")
    page = document["pages"][0]
    assert page["page"] == 1 and page["words"][0]["bbox"][0] == 40
    ruled = invoice_pdf(
        ("Part", "Price"),
        ("30 718 145 50 re S", "30 739 m 175 739 l S"),
    )
    table = extract_pdf(ruled, 5, False, "eng")["pages"][0]["tables"][0]
    assert [row["values"] for row in table["rows"]] == [["Part"], ["Price"]], table
    assert table["rows"][0]["cellBboxes"] == [(30, 24, 175, 53)]
    invoice = extract_invoice_candidate(document["pages"])
    assert invoice["status"] == "candidate", invoice
    assert invoice["fields"]["amount"] == "92.40", invoice
    assert invoice["fields"]["currency"] == "USD", invoice
    assert invoice["merchandiseState"] == "ordered"
    assert len(invoice["items"]) == 3, invoice
    assert invoice["items"][0]["source"]["line"] == 5
    assert all(item["extensionMatches"] for item in invoice["items"])
    assert invoice["reconciliation"] == {
        "expectedTotal": "92.40",
        "totalMatches": True,
        "lineSum": "87.50",
        "subtotalMatches": True,
    }
    incomplete = extract_pdf(
        invoice_pdf(
            [
                line
                for line in INVOICE_LINES
                if not line.startswith(("Tax:", "Currency:"))
            ]
        ),
        5,
        False,
        "eng",
    )
    missing = extract_invoice_candidate(incomplete["pages"])
    assert missing["fields"]["tax"] is None
    assert missing["fields"]["currency"] is None
    assert missing["reconciliation"] is None
    profile = validate_invoice_profile(
        {
            **SYNTHETIC_PROFILE,
            "template": "north-catalog-v2",
            "issuer": "North Catalog",
            "aliases": ["North+ Supply", "North Catalog"],
            "delimiter": ";",
            "labels": {**SYNTHETIC_PROFILE["labels"], "amount": "Grand total"},
        }
    )
    alternate_lines = [
        line.replace("ResaleFlow Fixture Supply", "North+ Supply")
        .replace(" | ", " ; ")
        .replace("Total:", "Grand total:")
        for line in INVOICE_LINES
    ]
    alternate = extract_pdf(invoice_pdf(alternate_lines), 5, False, "eng")
    candidate = extract_invoice_candidate(alternate["pages"], profile)
    assert candidate["template"] == "north-catalog-v2"
    assert candidate["fields"]["amount"] == "92.40"
    assert candidate["reconciliation"]["totalMatches"]
    assert candidate["items"][2]["source"]["text"].startswith("MNT-03 ;")
    assert extract_invoice_candidate(document["pages"], profile)["status"] == "no_match"
    alternate_lines.insert(5, "Unmapped wrapped note")
    with_note = extract_pdf(invoice_pdf(alternate_lines), 5, False, "eng")
    candidate = extract_invoice_candidate(with_note["pages"], profile)
    assert candidate["unmatchedItemLines"] == [
        {"page": 1, "line": 6, "text": "Unmapped wrapped note"}
    ]


def check_tables():
    from openpyxl import Workbook

    csv_result = extract_csv(b'mpn,cost\r\n"Z,1",12.50\r\n', ",")
    assert csv_result["tables"][0]["rows"][1]["values"] == ["Z,1", "12.50"]
    workbook = Workbook()
    workbook.active.append(["MPN", "Cost", "Formula"])
    workbook.active.append(["X-9", "2.50", "=1+1"])
    stream = io.BytesIO()
    workbook.save(stream)
    result = extract_xlsx(stream.getvalue())
    assert result["tables"][0]["rows"][1]["values"][:3] == ["X-9", "2.50", "=1+1"]


def check_email():
    message = (
        b"From: fixture@example.test\r\nSubject: Synthetic receipt\r\nMIME-Version: 1.0\r\n"
        b'Content-Type: multipart/mixed; boundary="example"\r\n\r\n'
        b"--example\r\nContent-Type: text/plain\r\n\r\nReceipt text\r\n"
        b"--example\r\nContent-Type: text/plain\r\n"
        b'Content-Disposition: attachment; filename="../sample.csv"\r\n'
        b"Content-Transfer-Encoding: base64\r\n\r\nZmFrZQ==\r\n--example--\r\n"
    )
    result = extract_eml(message)
    assert result["text"] == "Receipt text"
    assert result["attachments"][0]["sha256"] == receipt(b"fake")["sha256"]
    assert result["attachments"][0]["bytes"] == 4


def check_images(directory):
    import zxingcpp
    from PIL import Image, ImageDraw

    barcode = zxingcpp.create_barcode("4006381333931", zxingcpp.BarcodeFormat.EAN13)
    rendered = Image.fromarray(zxingcpp.write_barcode_to_image(barcode, scale=4))
    image = Image.new("RGB", (700, 500), "#ffffff")
    image.paste(rendered, (130, 110))
    ImageDraw.Draw(image).rectangle((75, 70, 95, 200), fill="#202426")
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    data = stream.getvalue()
    original = directory / "original.png"
    original.write_bytes(data)
    report = image_inspect(data)
    assert report["perceptualHash"] == image_inspect(data)["perceptualHash"]
    assert report["barcodes"][0]["text"] == "4006381333931"
    assert report["quality"]["laplacianVariance"] > 0
    assert len(report["barcodes"][0]["corners"]) == 4

    recipe = recipe_from(
        json.dumps(
            {
                "schemaVersion": 1,
                "sourceSha256": receipt(data)["sha256"],
                "rotation": 90,
                "exposureFactor": 1.06,
                "perspective": [[0, 0], [1, 0], [1, 1], [0, 1]],
                "crop": [0.1, 0.1, 0.9, 0.9],
                "maxDimension": 200,
            }
        )
    )
    derivative = directory / "derivative.png"
    result = image_edit(data, recipe, None, derivative)
    assert (result["width"], result["height"]) == (143, 200), result
    assert result["output"] == receipt(derivative.read_bytes())
    replay = directory / "replay.png"
    assert image_edit(data, recipe, None, replay)["output"] == result["output"]
    try:
        image_edit(data, recipe, None, original)
    except InvalidInput:
        assert original.read_bytes() == data
    else:
        raise AssertionError("Derivative overwrite was allowed.")
    try:
        image_edit(data + b"modified", recipe, None, directory / "unexpected.png")
    except InvalidInput:
        pass
    else:
        raise AssertionError("Input digest mismatch was accepted.")

    mask = Image.new("L", image.size, 255)
    ImageDraw.Draw(mask).rectangle((0, 0, 20, 20), fill=0)
    mask_stream = io.BytesIO()
    mask.save(mask_stream, format="PNG")
    mask_bytes = mask_stream.getvalue()
    masked = directory / "masked.png"
    image_edit(
        data,
        {
            "schemaVersion": 1,
            "sourceSha256": report["source"]["sha256"],
            "maskSha256": receipt(mask_bytes)["sha256"],
        },
        mask_bytes,
        masked,
    )
    with Image.open(masked) as result_image:
        assert result_image.getpixel((3, 3))[3] == 0
        assert result_image.getpixel((300, 300))[3] == 255
    contact = contact_sheet([original, derivative], directory / "contact.png")
    assert contact["width"] == 512
    assert [entry["sha256"] for entry in contact["inputs"]] == [
        report["source"]["sha256"],
        result["output"]["sha256"],
    ]


def check_ocr():
    from PIL import Image, ImageDraw, ImageFont

    image = Image.new("RGB", (1400, 250), "white")
    ImageDraw.Draw(image).text(
        (65, 60), "FIXTURE SKU 12345", fill="black", font=ImageFont.load_default(96)
    )
    result = ocr_image(image, "eng")
    assert "12345" in result["text"], result
    assert result["words"][0]["confidence"] > 0
    scanned = io.BytesIO()
    image.save(scanned, format="PDF", resolution=200)
    assert not extract_pdf(scanned.getvalue(), 1, False, "eng")["pages"][0]["text"]
    page = extract_pdf(scanned.getvalue(), 1, True, "eng")["pages"][0]
    assert page["page"] == 1 and "12345" in page["text"]
    assert page["coordinateSpace"] == "top-left pixels"
    assert page["reader"]["name"] == "tesseract"
    grayscale = image.convert("L")
    mixed = invoice_pdf(
        ("NATIVE HEADER",),
        (
            "q 504 0 0 90 36 490 cm",
            (
                f"BI /W {image.width} /H {image.height} /CS /DeviceGray /BPC 8 "
                f"/F /ASCIIHexDecode ID {grayscale.tobytes().hex()}> EI Q"
            ),
        ),
    )
    page = extract_pdf(mixed, 1, False, "eng", [1])["pages"][0]
    assert page["text"].strip() == "NATIVE HEADER"
    comparison = page["ocrComparison"]
    assert comparison["status"] == "available"
    assert "12345" in comparison["candidate"]["text"], comparison["candidate"]["text"]
    assert comparison["ocrOnlyDistinctTokens"] >= 1


def run():
    passed = []
    for case, verify in (
        ("native PDF invoice, exact totals, and unknown tax", check_invoice),
        ("CSV and XLSX with formula held as text", check_tables),
        ("EML with hashed attachment", check_email),
    ):
        verify()
        passed.append(case)

    with tempfile.TemporaryDirectory(prefix="resaleflow-tool-smoke-") as scratch:
        check_images(Path(scratch))
        passed.extend(run_image_smoke(Path(scratch)))
        passed.extend(
            [
                "EAN-13 and image analysis",
                "digest-bound geometry and alpha mask",
                "ordered contact sheet",
            ]
        )

    skipped = []
    if shutil.which("tesseract"):
        check_ocr()
        passed.append("Tesseract label and raster PDF OCR")
    else:
        skipped.append("Tesseract executable unavailable")
    return {"passed": passed, "skipped": skipped}
