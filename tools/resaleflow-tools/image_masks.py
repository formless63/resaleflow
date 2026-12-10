"""Rectangle-guided, local OpenCV background separation."""

from importlib.metadata import version

from common import InvalidInput, receipt, write_new
from image_recipe import numbered_array, validate_recipe
from imaging import edit_geometry, load_image, png_bytes, visible_background

GRABCUT_DIMENSION = 800


def grabcut_mask(source_bytes, *, output, rectangle, recipe=None):
    import cv2
    import numpy as np
    from PIL import Image

    if (
        not numbered_array(rectangle, 4)
        or rectangle[0] >= rectangle[2]
        or rectangle[1] >= rectangle[3]
    ):
        raise InvalidInput(
            "Rectangle must contain normalized [left, top, right, bottom] bounds."
        )
    source = receipt(source_bytes)
    if recipe is not None:
        validate_recipe(recipe)
        if recipe["sourceSha256"] != source["sha256"]:
            raise InvalidInput(
                "The geometry recipe does not match the source image digest."
            )

    image = load_image(source_bytes)
    if recipe is not None:
        image = edit_geometry(image, recipe)
    sample = image.copy()
    sample.thumbnail((GRABCUT_DIMENSION, GRABCUT_DIMENSION))
    width, height = sample.size
    left, top = round(rectangle[0] * width), round(rectangle[1] * height)
    right, bottom = round(rectangle[2] * width), round(rectangle[3] * height)
    if (
        min(right - left, bottom - top) < 8
        or min(left, top, width - right, height - bottom) < 2
    ):
        raise InvalidInput(
            "Leave at least two working pixels of background on every side of the rectangle."
        )

    flags = np.full((height, width), cv2.GC_BGD, dtype=np.uint8)
    flags[top:bottom, left:right] = cv2.GC_PR_FGD
    flags[np.asarray(sample.getchannel("A")) == 0] = cv2.GC_BGD
    if not np.any(flags == cv2.GC_PR_FGD):
        raise InvalidInput("The rectangle contains no visible source pixels.")

    pixels = np.array(visible_background(sample))
    background = np.zeros((1, 65), dtype=np.float64)
    foreground = np.zeros((1, 65), dtype=np.float64)
    cv2.setNumThreads(1)
    cv2.setRNGSeed(479)
    try:
        cv2.grabCut(
            pixels,
            flags,
            None,
            background,
            foreground,
            3,
            cv2.GC_INIT_WITH_MASK,
        )
    except cv2.error:
        raise InvalidInput(
            "GrabCut could not separate the supplied foreground and background samples."
        ) from None

    selected = (flags == cv2.GC_FGD) | (flags == cv2.GC_PR_FGD)
    if not selected.any():
        raise InvalidInput(
            "No foreground was found. Draw a tighter rectangle or use manual corrections."
        )
    mask = Image.fromarray(selected.astype(np.uint8) * 255)
    mask = mask.resize(image.size, Image.Resampling.NEAREST)
    data = png_bytes(mask)
    write_new(output, data)
    return {
        "method": "grabcut",
        "source_sha256": source["sha256"],
        "mask_sha256": receipt(data)["sha256"],
        "mask_bytes": len(data),
        "width": image.width,
        "height": image.height,
        "geometry_applied": recipe is not None,
        "rectangle": rectangle,
        "workingSize": {"width": width, "height": height},
        "opencv": version("opencv-python-headless"),
        "foreground_fraction": round(float(selected.mean()), 6),
        "warnings": [
            "Review the mask against the source and restore any removed merchandise details."
        ],
    }
