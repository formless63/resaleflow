"""Nondestructive local image diagnostics and recipe execution."""

import io
import json
from importlib.metadata import version

from common import MAX_PIXELS, MIB, InvalidInput, read_file, receipt, write_new

IMAGE_FORMATS = ("JPEG", "PNG", "WEBP", "TIFF")
COORDINATE = {"type": "number", "minimum": 0, "maximum": 1}
POINT = {"type": "array", "items": COORDINATE, "minItems": 2, "maxItems": 2}


def bounded_array(item, count):
    return {"type": "array", "items": item, "minItems": count, "maxItems": count}


RECIPE_SCHEMA = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "additionalProperties": False,
    "required": ["schemaVersion", "sourceSha256"],
    "properties": {
        "schemaVersion": {"const": 1},
        "sourceSha256": {"type": "string", "pattern": "^[a-f0-9]{64}$"},
        "crop": bounded_array(COORDINATE, 4),
        "perspective": bounded_array(POINT, 4),
        "rotation": {"enum": [0, 90, 180, 270]},
        "exposureFactor": {"type": "number", "minimum": 0.7, "maximum": 1.3},
        "maxDimension": {"type": "integer", "minimum": 64, "maximum": 4000},
        "maskSha256": {"type": "string", "pattern": "^[a-f0-9]{64}$"},
    },
}


def numbered_array(value, count):
    return (
        isinstance(value, list)
        and len(value) == count
        and all(type(number) in (int, float) and 0 <= number <= 1 for number in value)
    )


def hash_value(value):
    return (
        isinstance(value, str)
        and len(value) == 64
        and all(c in "0123456789abcdef" for c in value)
    )


def recipe_from(data):
    recipe = json.loads(data)
    if not isinstance(recipe, dict) or set(recipe) - RECIPE_SCHEMA["properties"].keys():
        raise InvalidInput("Recipe must be a JSON object with recognized fields.")
    if type(recipe.get("schemaVersion")) is not int or recipe["schemaVersion"] != 1:
        raise InvalidInput("Recipe schemaVersion must be 1.")
    if not hash_value(recipe.get("sourceSha256")):
        raise InvalidInput("Recipe requires a lowercase source SHA-256 digest.")
    if "maskSha256" in recipe and not hash_value(recipe["maskSha256"]):
        raise InvalidInput("Recipe maskSha256 is invalid.")

    crop = recipe.get("crop", [0, 0, 1, 1])
    if not numbered_array(crop, 4) or crop[0] >= crop[2] or crop[1] >= crop[3]:
        raise InvalidInput(
            "crop must contain normalized [left, top, right, bottom] bounds."
        )
    quad = recipe.get("perspective", [[0, 0], [1, 0], [1, 1], [0, 1]])
    if (
        not isinstance(quad, list)
        or len(quad) != 4
        or not all(numbered_array(p, 2) for p in quad)
    ):
        raise InvalidInput("perspective must contain four ordered normalized corners.")
    for index, a in enumerate(quad):
        b, c = quad[(index + 1) % 4], quad[(index + 2) % 4]
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if cross < 0.0001:
            raise InvalidInput(
                "Perspective corners must form a clockwise convex quadrilateral."
            )

    rotation = recipe.get("rotation", 0)
    if type(rotation) is not int or rotation not in (0, 90, 180, 270):
        raise InvalidInput("rotation must be 0, 90, 180 or 270 degrees clockwise.")
    factor = recipe.get("exposureFactor", 1)
    if type(factor) not in (int, float) or not 0.7 <= factor <= 1.3:
        raise InvalidInput("exposureFactor must be between 0.7 and 1.3.")
    maximum = recipe.get("maxDimension", 4000)
    if type(maximum) is not int or not 64 <= maximum <= 4000:
        raise InvalidInput("maxDimension must be an integer from 64 to 4000.")
    return recipe


def load_image(data, *, as_mask=False):
    from PIL import Image, ImageCms, ImageOps

    if as_mask:
        formats = ("PNG",)
    else:
        formats = IMAGE_FORMATS
    with Image.open(io.BytesIO(data), formats=formats) as image:
        if image.width * image.height > MAX_PIXELS or max(image.size) > 16_000:
            raise InvalidInput("Image exceeds the pixel or dimension limit.")
        if getattr(image, "n_frames", 1) != 1:
            raise InvalidInput("Only single-frame images are supported.")
        if as_mask:
            if image.mode not in ("L", "1"):
                raise InvalidInput("Use a grayscale PNG mask.")
            return image.convert("L")

        source = ImageOps.exif_transpose(image)
        alpha = source.convert("RGBA").getchannel("A")
        profile = source.info.get("icc_profile")
        if profile and source.mode != "CMYK":
            colors = source.convert("RGB")
        else:
            colors = source
        if profile:
            colors = ImageCms.profileToProfile(
                colors,
                io.BytesIO(profile),
                ImageCms.createProfile("sRGB"),
                outputMode="RGB",
            )
        colors = colors.convert("RGB")
        colors.putalpha(alpha)
        colors.info.clear()
        return colors


def visible_background(image):
    from PIL import Image

    flattened = Image.new("RGB", image.size, "white")
    flattened.paste(image, mask=image.getchannel("A"))
    return flattened


def image_inspect(data):
    import cv2
    import imagehash
    import numpy as np
    import zxingcpp

    image = load_image(data)
    visible = visible_background(image)
    sample = visible.copy()
    sample.thumbnail((1024, 1024))
    gray = np.array(sample.convert("L"))
    results = zxingcpp.read_barcodes(visible, return_errors=False)
    barcodes = []
    for barcode in results[:100]:
        if not barcode.valid:
            continue
        points = [
            getattr(barcode.position, key)
            for key in ("top_left", "top_right", "bottom_right", "bottom_left")
        ]
        barcodes.append(
            {
                "format": str(barcode.format),
                "text": barcode.text[:2048],
                "corners": [[point.x, point.y] for point in points],
                "coordinateSpace": "top-left pixels after EXIF orientation",
            }
        )

    return {
        "source": receipt(data),
        "width": image.width,
        "height": image.height,
        "perceptualHash": str(imagehash.phash(sample)),
        "barcodes": barcodes,
        "quality": {
            "laplacianVariance": round(float(cv2.Laplacian(gray, cv2.CV_64F).var()), 3),
            "nearBlackFraction": round(float(np.mean(gray <= 4)), 5),
            "nearWhiteFraction": round(float(np.mean(gray >= 251)), 5),
        },
        "tools": {
            name: version(name)
            for name in ("opencv-python-headless", "ImageHash", "zxing-cpp", "Pillow")
        },
        "warnings": [
            "Quality and similarity scores indicate candidates for human review."
        ],
    }


def apply_perspective(image, corners):
    import cv2
    import numpy as np
    from PIL import Image

    source = np.float32(
        [[x * (image.width - 1), y * (image.height - 1)] for x, y in corners]
    )
    top_left, top_right, bottom_right, bottom_left = source
    width = (
        round(
            max(
                np.linalg.norm(top_right - top_left),
                np.linalg.norm(bottom_right - bottom_left),
            )
        )
        + 1
    )
    height = (
        round(
            max(
                np.linalg.norm(bottom_left - top_left),
                np.linalg.norm(bottom_right - top_right),
            )
        )
        + 1
    )
    if min(width, height) < 2 or width * height > MAX_PIXELS:
        raise InvalidInput(
            "Perspective result exceeds the pixel limit or is too small."
        )
    destination = np.float32(
        [[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]]
    )
    matrix = cv2.getPerspectiveTransform(source, destination)
    return Image.fromarray(
        cv2.warpPerspective(np.array(image), matrix, (width, height))
    )


def png_bytes(image):
    output = io.BytesIO()
    image.info.clear()
    image.save(output, format="PNG")
    if output.tell() > 72 * MIB:
        raise InvalidInput("Derivative exceeds the 72 MiB output limit.")
    return output.getvalue()


def image_edit(data, recipe, mask_data, output):
    from PIL import ImageChops, ImageEnhance

    source = receipt(data)
    if recipe["sourceSha256"] != source["sha256"]:
        raise InvalidInput("Source bytes do not match the recipe digest.")
    mask = receipt(mask_data) if mask_data is not None else None
    if recipe.get("maskSha256") != (mask["sha256"] if mask else None):
        raise InvalidInput("Mask bytes and recipe digest must match.")

    image = load_image(data)
    if "perspective" in recipe:
        image = apply_perspective(image, recipe["perspective"])
    if "crop" in recipe:
        left, top, right, bottom = recipe["crop"]
        box = (
            round(left * image.width),
            round(top * image.height),
            round(right * image.width),
            round(bottom * image.height),
        )
        if box[0] == box[2] or box[1] == box[3]:
            raise InvalidInput("Crop must cover at least one pixel.")
        image = image.crop(box)
    rotation = recipe.get("rotation", 0)
    if rotation:
        image = image.rotate(-rotation, expand=True)
    if "exposureFactor" in recipe:
        alpha = image.getchannel("A")
        image = ImageEnhance.Brightness(image.convert("RGB")).enhance(
            recipe["exposureFactor"]
        )
        image.putalpha(alpha)
    if mask_data is not None:
        transparency = load_image(mask_data, as_mask=True)
        if transparency.size != image.size:
            raise InvalidInput(
                "Mask must match the image dimensions after geometry and before resizing."
            )
        image.putalpha(ImageChops.multiply(image.getchannel("A"), transparency))
    size = recipe.get("maxDimension", 4000)
    image.thumbnail((size, size))
    encoded = png_bytes(image)
    write_new(output, encoded)
    return {
        "source": source,
        "output": receipt(encoded),
        "mask": mask,
        "recipe": recipe,
        "width": image.width,
        "height": image.height,
        "tools": {name: version(name) for name in ("Pillow", "opencv-python-headless")},
        "warnings": [
            "Compare the derivative with the original and verify all merchandise defects remain visible."
        ],
    }


def contact_sheet(paths, output):
    from PIL import Image, ImageDraw, ImageOps

    if not 1 <= len(paths) <= 24:
        raise InvalidInput("A contact sheet requires one to 24 images.")
    columns = min(4, len(paths))
    rows = (len(paths) + columns - 1) // columns
    sheet = Image.new("RGB", (columns * 256, rows * 220), "#ebedef")
    label = ImageDraw.Draw(sheet)
    inputs = []
    for index, path in enumerate(paths):
        data = read_file(path)
        image = load_image(data)
        preview = ImageOps.contain(visible_background(image), (240, 185))
        x = (index % columns) * 256
        y = (index // columns) * 220
        sheet.paste(
            preview,
            (x + (256 - preview.width) // 2, y + (185 - preview.height) // 2 + 8),
        )
        label.text((x + 12, y + 195), f"{index + 1:02d}", fill="#202426")
        inputs.append({"index": index + 1, **receipt(data)})

    encoded = png_bytes(sheet)
    write_new(output, encoded)
    return {
        "inputs": inputs,
        "output": receipt(encoded),
        "width": sheet.width,
        "height": sheet.height,
        "tools": {"Pillow": version("Pillow")},
    }
