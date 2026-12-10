#!/usr/bin/env python3
"""Evaluate the pinned offline model on original, synthetic product scenes."""

import argparse
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from segmentation import generate_mask

SCENES = ("meter", "lamp", "bottle", "wrench", "box", "pcb")


def synthetic_scene(kind: str) -> tuple[bytes, Image.Image]:
    size = (480, 360)
    truth = Image.new("L", size)
    truth_draw = ImageDraw.Draw(truth)
    foreground = Image.new("RGB", size)
    draw = ImageDraw.Draw(foreground)
    if kind == "meter":
        truth_draw.rounded_rectangle((160, 53, 310, 299), 22, fill=255)
        draw.rounded_rectangle((160, 53, 310, 299), 22, fill=(210, 54, 24))
        truth_draw.line(
            [(294, 252), (342, 254), (365, 276), (361, 312), (403, 326)],
            fill=255,
            width=9,
        )
        draw.line(
            [(294, 252), (342, 254), (365, 276), (361, 312), (403, 326)],
            fill=(43, 43, 40),
            width=9,
        )
        draw.rounded_rectangle((180, 73, 289, 131), 5, fill=(87, 112, 102))
        draw.ellipse(
            (192, 151, 277, 236), fill=(35, 35, 35), outline=(11, 11, 11), width=3
        )
        draw.line((237, 194, 251, 166), fill=(247, 245, 237), width=5)
        draw.rectangle((214, 253, 256, 272), fill=(50, 43, 41))
        scene_color = (226, 220, 206)
    elif kind == "lamp":
        truth_draw.polygon([(158, 75), (300, 75), (347, 198), (111, 198)], fill=255)
        draw.polygon(
            [(158, 75), (300, 75), (347, 198), (111, 198)], fill=(242, 242, 235)
        )
        truth_draw.rectangle((221, 193, 238, 286), fill=255)
        draw.rectangle((221, 193, 238, 286), fill=(157, 151, 141))
        truth_draw.ellipse((159, 271, 301, 310), fill=255)
        draw.ellipse((159, 271, 301, 310), fill=(218, 216, 208))
        draw.line((115, 194, 344, 194), width=3, fill=(202, 196, 185))
        scene_color = (225, 224, 216)
    elif kind == "bottle":
        outline = [
            (210, 61),
            (269, 61),
            (269, 108),
            (287, 127),
            (302, 144),
            (305, 279),
            (291, 305),
            (189, 305),
            (175, 278),
            (179, 143),
            (191, 126),
            (210, 106),
        ]
        truth_draw.polygon(outline, fill=255)
        draw.polygon(outline, fill=(84, 140, 151), outline=(48, 95, 108), width=4)
        draw.line([(181, 169), (185, 265), (193, 284)], fill=(239, 248, 247), width=12)
        draw.line([(289, 153), (294, 198), (296, 273)], fill=(46, 86, 93), width=7)
        draw.rounded_rectangle((210, 60, 268, 90), 5, fill=(85, 101, 106))
        scene_color = (224, 227, 229)
    elif kind == "wrench":
        head = [
            (70, 147),
            (92, 115),
            (134, 112),
            (146, 127),
            (116, 151),
            (122, 170),
            (157, 171),
            (182, 149),
            (377, 105),
            (411, 115),
            (425, 143),
            (410, 176),
            (383, 187),
            (190, 220),
            (157, 244),
            (122, 243),
            (91, 214),
            (75, 188),
        ]
        truth_draw.polygon(head, fill=255)
        truth_draw.ellipse((383, 129, 411, 162), fill=0)
        for y in range(size[1]):
            shade = (48, 86, 161, 212, 235, 242, 136, 82)[(y // 9) % 8]
            draw.line((0, y, size[0], y), fill=(shade, shade, min(255, shade + 3)))
        scene_color = (185, 177, 163)
    elif kind == "box":
        front = [(96, 124), (290, 133), (290, 298), (96, 286)]
        side = [(290, 133), (377, 93), (375, 256), (290, 298)]
        top = [(96, 124), (183, 83), (377, 93), (290, 133)]
        for panel, color in (
            (front, (193, 152, 99)),
            (side, (153, 118, 81)),
            (top, (213, 173, 122)),
        ):
            truth_draw.polygon(panel, fill=255)
            draw.polygon(panel, fill=color)
        draw.rounded_rectangle((129, 167, 234, 224), 5, fill=(236, 232, 217))
        draw.text((140, 178), "RF-205", fill=(40, 38, 38))
        for x in range(141, 217, 4):
            draw.rectangle((x, 195, x + x % 3, 211), fill=(34, 34, 34))
        scene_color = (191, 173, 149)
    elif kind == "pcb":
        board = (79, 107, 396, 251)
        truth_draw.rounded_rectangle(board, 8, fill=255)
        draw.rounded_rectangle(
            board, 8, fill=(39, 104, 75), outline=(25, 76, 54), width=4
        )
        for x, y in ((104, 130), (365, 130), (104, 226), (365, 226)):
            draw.ellipse((x - 11, y - 11, x + 11, y + 11), fill=(194, 160, 85))
            truth_draw.ellipse((x - 5, y - 5, x + 5, y + 5), fill=0)
        for y in range(144, 224, 11):
            draw.line(
                [(119, y), (167, y), (209, y - 6), (332, y - 6)],
                fill=(96, 152, 95),
                width=2,
            )
        draw.rectangle((174, 144, 257, 213), fill=(38, 42, 45))
        for x in range(180, 251, 9):
            draw.rectangle((x, 139, x + 4, 145), fill=(186, 185, 167))
            draw.rectangle((x, 211, x + 4, 217), fill=(186, 185, 167))
        truth_draw.rectangle((385, 160, 417, 195), fill=255)
        draw.rectangle((385, 160, 417, 195), fill=(220, 220, 209))
        scene_color = (167, 168, 159)
    else:
        raise ValueError("Unsupported synthetic product scene.")

    image = Image.new("RGB", size, scene_color)
    if kind == "bottle":
        backdrop = ImageDraw.Draw(image)
        for x in range(0, size[0], 50):
            backdrop.rectangle((x, 0, x + 24, size[1]), fill=(205, 219, 224))
    shadow = Image.new("L", size)
    shadow.paste(truth, (14, 11))
    shadow = shadow.filter(ImageFilter.GaussianBlur(12)).point(lambda level: level // 4)
    image.paste((42, 40, 37), mask=shadow)
    opacity = (
        truth.point(lambda level: 112 if level else 0) if kind == "bottle" else truth
    )
    image.paste(foreground, mask=opacity)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue(), truth


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--output-directory", type=Path, required=True)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--scene", choices=SCENES, action="append")
    args = parser.parse_args()
    args.output_directory.mkdir()
    results = []
    for kind in args.scene or SCENES:
        source, truth = synthetic_scene(kind)
        (args.output_directory / f"{kind}-input.png").write_bytes(source)
        truth.save(args.output_directory / f"{kind}-truth.png")
        output = args.output_directory / f"{kind}-mask.png"
        result = generate_mask(
            source, output=output, assets=args.assets, threads=args.threads
        )
        with Image.open(output) as mask:
            if mask.mode != "L" or mask.size != truth.size:
                raise RuntimeError(
                    "The output mask must be grayscale and aligned to the scene."
                )
            predicted = np.asarray(mask) >= 128
            expected = np.asarray(truth) >= 128
            union = np.count_nonzero(predicted | expected)
            intersection = np.count_nonzero(predicted & expected)
            false_negatives = np.count_nonzero(expected & ~predicted)
            false_positives = np.count_nonzero(predicted & ~expected)
        results.append(
            {
                "scene": kind,
                "intersection_over_union": round(intersection / union, 4),
                "foreground_missed_fraction": round(
                    false_negatives / np.count_nonzero(expected), 4
                ),
                "wrong_foreground_pixels": int(false_positives),
                **result,
            }
        )
    print(json.dumps({"results": results}, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
