"""Estimate soft opacity from a registered pair of neutral-background photos."""

from common import InvalidInput, receipt, write_new
from imaging import load_image, png_bytes


def pair_matte(dark_data, light_data, dark_level, light_level, output):
    import numpy as np
    from PIL import Image

    if not 0 <= dark_level <= 255 or not 0 <= light_level <= 255:
        raise InvalidInput("Background levels must be integers from 0 to 255.")
    encoded = np.arange(256, dtype=np.float32) / 255
    linear = np.where(
        encoded <= 0.04045, encoded / 12.92, ((encoded + 0.055) / 1.055) ** 2.4
    )
    black, white = linear[dark_level], linear[light_level]
    if white - black < 0.4:
        raise InvalidInput("Use well-separated dark and light neutral backgrounds.")
    dark = load_image(dark_data)
    light = load_image(light_data)
    if dark.size != light.size:
        raise InvalidInput("The two photos must have matching oriented dimensions.")

    matte = Image.new("RGBA", dark.size)
    suspect = 0
    partial = 0
    for top in range(0, dark.height, 128):
        box = (0, top, dark.width, min(top + 128, dark.height))
        low = np.asarray(dark.crop(box))
        high = np.asarray(light.crop(box))
        if np.any(low[:, :, 3] != 255) or np.any(high[:, :, 3] != 255):
            raise InvalidInput("Use two opaque photos of the same setup.")
        dark_rgb = linear[low[:, :, :3]]
        light_rgb = linear[high[:, :, :3]]
        difference = (light_rgb - dark_rgb) / (white - black)
        disagreement = np.ptp(difference, axis=2) > 0.12
        transmittance = np.mean(difference, axis=2)
        suspect += int(
            np.count_nonzero(
                disagreement | (transmittance < -0.06) | (transmittance > 1.06)
            )
        )
        alpha = np.clip(1 - transmittance, 0, 1)
        opacity = alpha[:, :, None]
        premultiplied = (dark_rgb + light_rgb - (1 - opacity) * (black + white)) / 2
        foreground = np.clip(premultiplied / np.maximum(opacity, 1 / 255), 0, 1)
        srgb = np.where(
            foreground <= 0.0031308,
            foreground * 12.92,
            1.055 * foreground ** (1 / 2.4) - 0.055,
        )
        tile = np.zeros(low.shape, dtype=np.uint8)
        tile[:, :, :3] = np.rint(srgb * 255).astype(np.uint8)
        tile[:, :, 3] = np.rint(alpha * 255).astype(np.uint8)
        tile[tile[:, :, 3] == 0] = 0
        partial += int(np.count_nonzero((alpha > 0.02) & (alpha < 0.98)))
        matte.paste(Image.fromarray(tile), box[:2])

    pixels = dark.width * dark.height
    if suspect > pixels * 0.05:
        raise InvalidInput(
            "The image pair disagrees with neutral-background matting. Check alignment, exposure and color differences."
        )
    encoded_matte = png_bytes(matte)
    write_new(output, encoded_matte)
    return {
        "method": "two-neutral-backgrounds-linear-srgb/1",
        "darkSource": receipt(dark_data),
        "lightSource": receipt(light_data),
        "output": receipt(encoded_matte),
        "width": matte.width,
        "height": matte.height,
        "backgroundLevels": {"dark": dark_level, "light": light_level},
        "partialAlphaFraction": round(partial / pixels, 6),
        "inconsistentFraction": round(suspect / pixels, 6),
        "warnings": [
            "Review the estimate against both originals. Alignment, reflections, refracted patterns and tinted transmission can make the matte inaccurate."
        ],
    }
