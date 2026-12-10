"""Nondestructive local image diagnostics and recipe execution."""

import io
from functools import cache
from importlib.metadata import version
from math import ceil, cos, hypot, radians, sin

from common import MAX_PIXELS, MIB, InvalidInput, read_file, receipt, write_new
from image_recipe import recipe_digest, validate_recipe

IMAGE_FORMATS = ("JPEG", "PNG", "WEBP", "TIFF", "AVIF", "HEIF")


@cache
def register_heif():
    from pillow_heif import register_heif_opener

    register_heif_opener(
        decode_threads=1, aux_images=False, depth_images=False, thumbnails=False
    )


def load_image(data, *, as_mask=False, metadata=None):
    from PIL import Image, ImageCms, ImageOps

    if as_mask:
        formats = ("PNG",)
    else:
        register_heif()
        formats = IMAGE_FORMATS
    with Image.open(io.BytesIO(data), formats=formats) as image:
        if image.width * image.height > MAX_PIXELS or max(image.size) > 16_000:
            raise InvalidInput("Image exceeds the pixel or dimension limit.")
        if metadata is not None:
            orientation = image.info.get("original_orientation") or image.getexif().get(
                274
            )
            metadata.update(
                {
                    "format": image.format,
                    "sourceWidth": image.width,
                    "sourceHeight": image.height,
                    "embeddedICC": bool(image.info.get("icc_profile")),
                    "exifOrientation": orientation
                    if type(orientation) is int and 1 <= orientation <= 8
                    else 1,
                    "bitDepth": image.info.get("bit_depth", 8),
                }
            )
        if getattr(image, "n_frames", 1) != 1:
            raise InvalidInput("Only single-frame images are supported.")
        if as_mask:
            if image.mode not in ("L", "1"):
                raise InvalidInput("Use a grayscale PNG mask.")
            return image.convert("L")

        source = ImageOps.exif_transpose(image)
        if source.width * source.height > MAX_PIXELS or max(source.size) > 16_000:
            raise InvalidInput("Decoded image exceeds the pixel or dimension limit.")
        alpha = source.convert("RGBA").getchannel("A")
        profile = source.info.get("icc_profile")
        colors = source
        if profile:
            if colors.mode == "LA":
                colors = colors.convert("L")
            elif colors.mode not in ("RGB", "L", "CMYK", "LAB"):
                colors = colors.convert("RGB")
            colors = ImageCms.profileToProfile(
                colors,
                io.BytesIO(profile),
                ImageCms.createProfile("sRGB"),
                outputMode="RGB",
            )
        colors = colors.convert("RGB")
        nclx = source.info.get("nclx_profile")
        if not profile and nclx:
            primaries, transfer = (
                nclx["color_primaries"],
                nclx["transfer_characteristics"],
            )
            if metadata is not None:
                metadata["colorPrimaries"] = primaries
                metadata["transferCharacteristics"] = transfer
            if (primaries, transfer) == (12, 13):
                colors = display_p3_to_srgb(colors)
        colors.putalpha(alpha)
        colors.info.clear()
        return colors


def display_p3_to_srgb(image):
    import numpy as np
    from PIL import Image

    # Standard Display P3 and sRGB share D65 and the sRGB transfer curve.
    matrix = np.array(
        [
            [1.224940, -0.224940, 0.0],
            [-0.042057, 1.042057, 0.0],
            [-0.019638, -0.078636, 1.098274],
        ],
        dtype=np.float32,
    )
    # Chunk the float working sets so phone-resolution originals fit the CLI's memory cap.
    converted = Image.new("RGB", image.size)
    encoded = np.arange(256, dtype=np.float32) / 255
    transfer = np.where(
        encoded <= 0.04045, encoded / 12.92, ((encoded + 0.055) / 1.055) ** 2.4
    )
    for top in range(0, image.height, 128):
        strip = image.crop((0, top, image.width, min(image.height, top + 128)))
        linear = (transfer[np.array(strip)] @ matrix.T).clip(0, 1)
        output = np.where(
            linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055
        )
        converted.paste(
            Image.fromarray(np.rint(output * 255).astype(np.uint8)), (0, top)
        )
    return converted


def source_warnings(metadata):
    messages = []
    if metadata.get("format") == "HEIF" and metadata.get("exifOrientation", 1) != 1:
        messages.append(
            "HEIF display follows container transforms. Compare orientation with the original photo."
        )
    primaries = metadata.get("colorPrimaries")
    transfer = metadata.get("transferCharacteristics")
    if primaries is not None and (primaries, transfer) not in ((1, 13), (12, 13)):
        messages.append(
            "Source color encoding is not calibrated by this tool. Review derivative color against the original."
        )
    return messages


def visible_background(image):
    from PIL import Image

    flattened = Image.new("RGB", image.size, "white")
    flattened.paste(image, mask=image.getchannel("A"))
    return flattened


def image_inspect(data, *, review_sample=False):
    import cv2
    import imagehash
    import numpy as np
    import zxingcpp

    metadata = {}
    image = load_image(data, metadata=metadata)
    width, height = image.size
    if review_sample:
        image.thumbnail((1024, 1024))
        sample = visible_background(image)
        barcode_image = sample
    else:
        barcode_image = visible_background(image)
        sample = barcode_image.copy()
        sample.thumbnail((1024, 1024))
    gray = np.array(sample.convert("L"))
    results = zxingcpp.read_barcodes(barcode_image, return_errors=False)
    barcodes = []
    for barcode in results[: 8 if review_sample else 100]:
        if not barcode.valid:
            continue
        points = [
            getattr(barcode.position, key)
            for key in ("top_left", "top_right", "bottom_right", "bottom_left")
        ]
        barcodes.append(
            {
                "format": str(barcode.format),
                "text": barcode.text[: 256 if review_sample else 2048],
                "corners": [[point.x, point.y] for point in points],
                "coordinateSpace": (
                    "top-left pixels in the oriented sample"
                    if review_sample
                    else "top-left pixels after EXIF orientation"
                ),
            }
        )

    report = {
        "source": receipt(data),
        "width": width,
        "height": height,
        "perceptualHash": str(imagehash.phash(sample)),
        "image": metadata,
        "barcodes": barcodes,
        "quality": {
            "laplacianVariance": round(float(cv2.Laplacian(gray, cv2.CV_64F).var()), 3),
            "nearBlackFraction": round(float(np.mean(gray <= 4)), 5),
            "nearWhiteFraction": round(float(np.mean(gray >= 251)), 5),
            "meanLuminance": round(float(gray.mean()), 3),
            "sampledRgbMean": [
                round(float(value), 3) for value in np.array(sample).mean((0, 1))
            ],
            "sampledResolution": {"width": sample.width, "height": sample.height},
        },
        "tools": {
            name: version(name)
            for name in ("opencv-python-headless", "ImageHash", "zxing-cpp", "Pillow")
        },
        "warnings": [
            "Quality and similarity scores indicate candidates for human review.",
            *source_warnings(metadata),
        ],
    }
    if review_sample:
        report["sampleEvidence"] = sampled_edges(image, sample)
    return report


def sampled_edges(image, sample):
    import numpy as np

    alpha = np.asarray(image.getchannel("A"))
    visible = alpha >= 24
    transparent_fraction = float((alpha < 24).mean())
    rows, columns = alpha.shape
    if 0.01 <= transparent_fraction < 1:
        edges = {
            "top": visible[0],
            "right": visible[:, -1],
            "bottom": visible[-1],
            "left": visible[:, 0],
        }
        return {
            "method": "alpha",
            "visibleFraction": round(float(visible.mean()), 4),
            "visibleEdges": [
                name for name, edge in edges.items() if float(edge.mean()) >= 0.03
            ],
        }
    if transparent_fraction >= 1:
        return {"method": "alpha", "visibleFraction": 0, "visibleEdges": []}
    rgb = np.asarray(sample)
    thickness = max(1, min(rows, columns) // 30)
    border = np.concatenate(
        (
            rgb[:thickness].reshape(-1, 3),
            rgb[-thickness:].reshape(-1, 3),
            rgb[:, :thickness].reshape(-1, 3),
            rgb[:, -thickness:].reshape(-1, 3),
        )
    )
    return {
        "method": "opaque-border-sample",
        "uniformBorder": max(rows, columns) >= 128
        and bool(max(border.std(axis=0)) <= 12),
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


def radial_lens(image, coefficient):
    import cv2
    import numpy as np
    from PIL import Image

    width, height = image.size
    center_x, center_y = (width - 1) / 2, (height - 1) / 2
    radius = max(hypot(center_x, center_y), 1)
    horizontal = (np.arange(width, dtype=np.float32)[None, :] - center_x) / radius
    premultiplied = np.asarray(image.convert("RGBa"))
    output = Image.new("RGBa", image.size)
    for top in range(0, height, 128):
        vertical = (
            np.arange(top, min(top + 128, height), dtype=np.float32)[:, None] - center_y
        ) / radius
        scale = 1 + coefficient * (horizontal**2 + vertical**2)
        tile = cv2.remap(
            premultiplied,
            horizontal * scale * radius + center_x,
            vertical * scale * radius + center_y,
            cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
        )
        output.paste(Image.fromarray(tile, mode="RGBa"), (0, top))
    return output.convert("RGBA")


def edit_geometry(image, recipe):
    from PIL import Image

    if recipe.get("lensK1"):
        image = radial_lens(image, recipe["lensK1"])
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
    straighten = recipe.get("straightenDegrees", 0)
    if straighten:
        angle = abs(radians(straighten))
        width = ceil(image.width * cos(angle) + image.height * sin(angle)) + 1
        height = ceil(image.width * sin(angle) + image.height * cos(angle)) + 1
        if width * height > MAX_PIXELS or max(width, height) > 16_000:
            raise InvalidInput(
                "Straightening this image exceeds the pixel or dimension limit."
            )
        image = image.rotate(
            -straighten, resample=Image.Resampling.BICUBIC, expand=True
        )
    return image


def edit_tone(image, recipe):
    from PIL import Image, ImageEnhance

    if (
        not {
            "whiteBalance",
            "exposureFactor",
            "contrastFactor",
            "saturationFactor",
            "highlightSoftening",
        }
        & recipe.keys()
    ):
        return image
    alpha = image.getchannel("A")
    colors = image.convert("RGB")
    if "whiteBalance" in recipe:
        bands = [
            channel.point([min(255, round(value * gain)) for value in range(256)])
            for channel, gain in zip(
                colors.split(), recipe["whiteBalance"], strict=True
            )
        ]
        colors = Image.merge("RGB", bands)
    if "exposureFactor" in recipe:
        colors = ImageEnhance.Brightness(colors).enhance(recipe["exposureFactor"])
    if "contrastFactor" in recipe:
        colors = ImageEnhance.Contrast(colors).enhance(recipe["contrastFactor"])
    if "saturationFactor" in recipe:
        colors = ImageEnhance.Color(colors).enhance(recipe["saturationFactor"])
    softening = recipe.get("highlightSoftening", 0)
    if softening:
        # Follow the brightest channel to compress highlights without changing channel ratios.
        import numpy as np

        for top in range(0, colors.height, 128):
            box = (0, top, colors.width, min(top + 128, colors.height))
            tile = np.asarray(colors.crop(box), dtype=np.float32)
            peak = np.max(tile, axis=2, keepdims=True)
            softened = np.clip((peak - 192) / 63, 0, 1) ** 2 * (softening * 63)
            factor = 1 - softened / np.maximum(peak, 1)
            colors.paste(
                Image.fromarray(np.rint(tile * factor).astype(np.uint8)), box[:2]
            )
    colors.putalpha(alpha)
    return colors


def refine_mask(mask, controls):
    from PIL import Image, ImageFilter

    if "threshold" in controls:
        threshold = controls["threshold"]
        mask = mask.point([255 if pixel >= threshold else 0 for pixel in range(256)])
    offset = controls.get("offset", 0)
    if offset:
        import cv2
        import numpy as np

        diameter = abs(offset) * 2 + 1
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (diameter, diameter))
        morph = cv2.dilate if offset > 0 else cv2.erode
        mask = Image.fromarray(morph(np.array(mask), kernel))
    if controls.get("feather"):
        mask = mask.filter(ImageFilter.GaussianBlur(controls["feather"]))
    return mask


def correct_mask(mask, corrections):
    from PIL import ImageDraw

    draw = ImageDraw.Draw(mask)
    for stroke in corrections:
        radius = max(1, round(stroke["radius"] * min(mask.size)))
        fill = 255 if stroke["mode"] == "restore" else 0
        points = [
            (round(x * (mask.width - 1)), round(y * (mask.height - 1)))
            for x, y in stroke["points"]
        ]
        if len(points) > 1:
            draw.line(points, fill=fill, width=2 * radius + 1)
        for x, y in points:
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=fill)
    return mask


def apply_alpha(image, mask_data, recipe):
    from PIL import Image, ImageChops

    corrections = recipe.get("maskCorrections", [])
    if mask_data is None and not corrections:
        return image
    mask = (
        Image.new("L", image.size, 255)
        if mask_data is None
        else load_image(mask_data, as_mask=True)
    )
    if mask.size != image.size:
        raise InvalidInput(
            "Mask must match the image dimensions after geometry and before resizing."
        )

    mask = refine_mask(mask, recipe.get("maskRefinement", {}))
    mask = correct_mask(mask, corrections)
    image.putalpha(ImageChops.multiply(image.getchannel("A"), mask))
    return image


def apply_framing(image, recipe):
    from PIL import Image

    frame = recipe.get("framing")
    if frame is None:
        size = recipe.get("maxDimension", 4000)
        image.thumbnail((size, size))
        return image

    if frame.get("subject"):
        subject = image.getchannel("A").getbbox()
        if subject is None:
            raise InvalidInput("Subject framing requires visible pixels.")
        image = image.crop(subject)
    width, height = frame["width"], frame["height"]
    padding = frame.get("padding", 0)
    image.thumbnail((width - 2 * padding, height - 2 * padding))
    background = frame.get("background", "transparent")
    canvas = Image.new(
        "RGBA",
        (width, height),
        (0, 0, 0, 0) if background == "transparent" else background,
    )
    canvas.alpha_composite(
        image, ((width - image.width) // 2, (height - image.height) // 2)
    )
    return canvas


def image_edit(data, recipe, mask_data, output):
    validate_recipe(recipe)
    source = receipt(data)
    if recipe["sourceSha256"] != source["sha256"]:
        raise InvalidInput("Source bytes do not match the recipe digest.")
    mask = receipt(mask_data) if mask_data is not None else None
    if recipe.get("maskSha256") != (mask["sha256"] if mask else None):
        raise InvalidInput("Mask bytes and recipe digest must match.")

    metadata = {}
    image = edit_geometry(load_image(data, metadata=metadata), recipe)
    geometry = {"width": image.width, "height": image.height}
    image = apply_framing(
        apply_alpha(edit_tone(image, recipe), mask_data, recipe), recipe
    )
    encoded = png_bytes(image)
    write_new(output, encoded)

    tools = {name: version(name) for name in ("Pillow", "opencv-python-headless")}
    if metadata["format"] == "HEIF":
        from pillow_heif import libheif_info

        tools.update(
            {
                "pillow-heif": version("pillow-heif"),
                "libheif": libheif_info()["libheif"],
            }
        )
    result = {
        "source": source,
        "output": receipt(encoded),
        "mask": mask,
        "recipe": recipe,
        "recipeSha256": recipe_digest(recipe),
        "width": image.width,
        "height": image.height,
        "tools": tools,
        "warnings": [
            "Compare the derivative with the original and verify all merchandise defects remain visible.",
            *source_warnings(metadata),
        ],
    }
    if recipe["schemaVersion"] == 2:
        result["geometry"] = geometry
    return result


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
