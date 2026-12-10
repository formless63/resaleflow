"""Synthetic fixture checks for v2 photography and codec paths."""

import io
import json

from common import InvalidInput, receipt
from image_batch import edit_batch, group_images
from image_masks import grabcut_mask
from image_recipe import recipe_from
from image_review import photo_review
from imaging import image_edit, image_inspect, load_image, register_heif
from pair_matte import pair_matte


def encode(image, image_format="PNG", **options):
    buffer = io.BytesIO()
    image.save(buffer, format=image_format, **options)
    return buffer.getvalue()


def editing_source():
    from PIL import Image, ImageDraw

    image = Image.new("RGBA", (180, 120), "#9f7862")
    ImageDraw.Draw(image).rectangle((40, 25, 115, 95), fill="#404b7b")
    # A transparent source corner must never be made opaque by a restore stroke.
    ImageDraw.Draw(image).rectangle((0, 0, 10, 10), fill=(0, 0, 0, 0))
    return image


def check_v2_corrections(scratch):
    from PIL import Image

    data = encode(editing_source())
    recipe = {
        "schemaVersion": 2,
        "sourceSha256": receipt(data)["sha256"],
        "whiteBalance": [1.1, 1, 0.9],
        "contrastFactor": 1.1,
        "saturationFactor": 1.2,
        "maskCorrections": [
            {"mode": "erase", "points": [[0.2, 0.2], [0.8, 0.2]], "radius": 0.045},
            {"mode": "restore", "points": [[0.5, 0.2], [0, 0]], "radius": 0.02},
        ],
    }
    parsed = recipe_from(json.dumps(recipe))
    output = scratch / "corrected.png"
    result = image_edit(data, parsed, None, output)
    assert result["geometry"] == {"width": 180, "height": 120}
    with Image.open(output) as image:
        assert image.getpixel((36, 24))[3] == 0
        assert image.getpixel((90, 24))[3] == 255
        assert image.getpixel((0, 0))[3] == 0
        assert image.getpixel((30, 40))[:3] != (159, 120, 98)
    rerun = image_edit(data, parsed, None, scratch / "correction-replay.png")
    assert rerun["output"] == result["output"]


def check_v2_mask_and_framing(scratch):
    from PIL import Image, ImageDraw

    data = encode(editing_source())
    mask = Image.new("L", (180, 120), 0)
    ImageDraw.Draw(mask).rectangle((40, 25, 115, 95), fill=180)
    mask_data = encode(mask)
    recipe = {
        "schemaVersion": 2,
        "sourceSha256": receipt(data)["sha256"],
        "maskSha256": receipt(mask_data)["sha256"],
        "maskRefinement": {"threshold": 140, "offset": 3, "feather": 1.5},
        "framing": {"width": 240, "height": 200, "padding": 15},
    }
    output = scratch / "framed.png"
    result = image_edit(data, recipe, mask_data, output)
    assert result["mask"] == receipt(mask_data)
    with Image.open(output) as image:
        assert image.size == (240, 200)
        assert image.getpixel((0, 0))[3] == 0
        assert image.getpixel((100, 90))[3] == 255
        assert 0 < image.getpixel((67, 90))[3] < 255
    recipe["framing"]["background"] = "#C4D5E6"
    flattened = scratch / "flattened.png"
    image_edit(data, recipe, mask_data, flattened)
    with Image.open(flattened) as image:
        assert image.getpixel((0, 0)) == (196, 213, 230, 255)
    for invalid in (
        {**recipe, "maskSha256": None},
        {**recipe, "framing": {"width": 90, "height": 90, "padding": 45}},
        {
            **recipe,
            "maskCorrections": [{"mode": "erase", "points": [[2, 0]], "radius": 0.1}],
        },
        {**recipe, "schemaVersion": 1},
    ):
        try:
            recipe_from(json.dumps(invalid))
        except InvalidInput:
            continue
        raise AssertionError("Invalid recipe was accepted.")


def check_straightening_and_subject(scratch):
    from PIL import Image

    image = editing_source()
    data = encode(image)
    recipe = {
        "schemaVersion": 2,
        "sourceSha256": receipt(data)["sha256"],
        "straightenDegrees": 10,
    }
    output = scratch / "straightened.png"
    result = image_edit(data, recipe, None, output)
    assert result["geometry"]["width"] > image.width
    assert result["geometry"]["height"] > image.height
    with Image.open(output) as turned:
        assert turned.getpixel((0, 0))[3] == 0

    subject = Image.new("RGBA", (120, 96), (0, 0, 0, 0))
    subject.paste("#5f7096", (4, 52, 44, 72))
    data = encode(subject)
    framed = scratch / "subject.png"
    image_edit(
        data,
        {
            "schemaVersion": 2,
            "sourceSha256": receipt(data)["sha256"],
            "framing": {"width": 160, "height": 160, "subject": True},
        },
        None,
        framed,
    )
    with Image.open(framed) as centered:
        assert centered.getchannel("A").getbbox() == (60, 70, 100, 90)


def check_codecs(scratch):
    from PIL import Image, ImageCms

    register_heif()
    image = editing_source().convert("RGB")
    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    for format_name in ("JPEG", "AVIF", "HEIF"):
        exif = Image.Exif()
        exif[270] = "Private synthetic capture label"
        exif[274] = 6
        data = encode(image, format_name, icc_profile=profile, exif=exif)
        info = {}
        decoded = load_image(data, metadata=info)
        assert info["format"] == format_name
        assert info["exifOrientation"] == 6
        assert info["embeddedICC"]
        if format_name != "HEIF":
            assert decoded.size == (120, 180)
        destination = scratch / f"safe-{format_name}.png"
        image_edit(
            data,
            {"schemaVersion": 2, "sourceSha256": receipt(data)["sha256"]},
            None,
            destination,
        )
        with Image.open(destination) as derivative:
            assert not derivative.info
            assert not derivative.getexif()
            assert destination.read_bytes().find(b"Private synthetic capture label") < 0

    data = encode(image, "HEIF", save_nclx_profile=True)
    info = image_inspect(data)
    assert info["image"]["colorPrimaries"] == 1
    assert info["quality"]["meanLuminance"] > 25
    p3_data = encode(image, "HEIF", color_primaries=12, transfer_characteristics=13)
    p3_info = image_inspect(p3_data)
    assert p3_info["image"]["colorPrimaries"] == 12
    assert (
        p3_info["quality"]["sampledRgbMean"][0] > info["quality"]["sampledRgbMean"][0]
    )


def check_batch_and_group(scratch):
    input_dir = scratch / "sources"
    input_dir.mkdir()
    output_dir = scratch / "derivatives"
    output_dir.mkdir()

    image = editing_source()
    data = encode(image)
    first = input_dir / "first.png"
    first.write_bytes(data)
    duplicate = input_dir / "duplicate.png"
    duplicate.write_bytes(data)
    different_encoding = input_dir / "alternate.png"
    different_encoding.write_bytes(encode(image, compress_level=9))
    info = group_images([first, duplicate, different_encoding], 6)
    assert info["exactGroups"] == [[1, 2]]
    assert [pair["distance"] for pair in info["nearDuplicateCandidates"]] == [0, 0]

    good_recipe = {"schemaVersion": 2, "sourceSha256": receipt(data)["sha256"]}
    plan = {
        "schemaVersion": 1,
        "entries": [
            {"id": "missing", "source": "missing.png", "recipe": good_recipe},
            {"id": "retained", "source": first.name, "recipe": good_recipe},
        ],
    }
    result = edit_batch(json.dumps(plan), input_dir, output_dir)
    assert not result["complete"]
    assert [entry["status"] for entry in result["entries"]] == ["failed", "complete"]
    retained = output_dir / "retained.png"
    first_bytes = retained.read_bytes()
    assert receipt(first_bytes) == result["entries"][1]["output"]
    replay = edit_batch(json.dumps(plan), input_dir, output_dir)
    assert [entry["status"] for entry in replay["entries"]] == ["failed", "failed"]
    assert retained.read_bytes() == first_bytes
    assert first.read_bytes() == data


def check_grabcut(scratch):
    import numpy as np
    from PIL import Image, ImageDraw

    size = (960, 720)
    scene = Image.new("RGB", size, "#e3b665")
    truth = Image.new("L", size)
    for image, fill in ((scene, "#29397c"), (truth, 255)):
        draw = ImageDraw.Draw(image)
        draw.rectangle((330, 240, 610, 515), fill=fill)
        draw.line([(430, 467), (345, 530), (265, 495)], fill=fill, width=14)
    data = encode(scene)
    recipe = {
        "schemaVersion": 2,
        "sourceSha256": receipt(data)["sha256"],
        "rotation": 90,
    }
    rectangle = [0.24, 0.24, 0.72, 0.70]
    result_path = scratch / "grabcut.png"
    result = grabcut_mask(data, output=result_path, rectangle=rectangle, recipe=recipe)
    assert result["geometry_applied"]
    assert (result["width"], result["height"]) == (720, 960)
    assert max(result["workingSize"].values()) == 800
    with Image.open(result_path) as image:
        selected = np.array(image) > 127
    expected = np.array(truth.rotate(-90, expand=True)) > 127
    assert (selected & expected).sum() / (selected | expected).sum() > 0.95
    second = grabcut_mask(
        data, output=scratch / "grabcut-replay.png", rectangle=rectangle, recipe=recipe
    )
    assert result["mask_sha256"] == second["mask_sha256"]

    try:
        grabcut_mask(
            data, output=scratch / "grabcut-invalid.png", rectangle=[0, 0, 1, 1]
        )
    except InvalidInput:
        assert not (scratch / "grabcut-invalid.png").exists()
    else:
        raise AssertionError(
            "GrabCut accepted a rectangle without any background samples."
        )


def check_photo_review(scratch):
    import zxingcpp
    from PIL import Image, ImageDraw

    root = scratch / "reviews"
    root.mkdir()
    scene = Image.new("RGB", (1440, 1000), "#b9a57f")
    marks = ImageDraw.Draw(scene)
    marks.rectangle((250, 200, 1190, 770), fill="#716a54")
    for x in range(300, 1180, 20):
        marks.line((x, 215, x, 750), width=5, fill="#f6f6e9")
    scene_bytes = encode(scene)
    (root / "hero.png").write_bytes(scene_bytes)
    (root / "duplicate.png").write_bytes(scene_bytes)
    (root / "near.png").write_bytes(encode(scene, compress_level=9))
    (root / "bright.png").write_bytes(encode(Image.new("RGB", (400, 350), "white")))
    clipped = Image.new("RGBA", (650, 600))
    ImageDraw.Draw(clipped).rectangle((0, 150, 270, 450), fill="#7100be")
    (root / "edge.png").write_bytes(encode(clipped))
    barcode = zxingcpp.create_barcode("4006381333931", zxingcpp.BarcodeFormat.EAN13)
    label = Image.fromarray(zxingcpp.write_barcode_to_image(barcode, scale=3))
    (root / "label.png").write_bytes(encode(label))
    names = (
        "bright.png",
        "hero.png",
        "duplicate.png",
        "near.png",
        "label.png",
        "missing.png",
        "edge.png",
    )
    plan = {
        "schemaVersion": 1,
        "entries": [
            {
                "source": source,
                "id": f"photo-{index}",
                "group": "primary" if index < 7 else "separate",
            }
            for index, source in enumerate(names, start=1)
        ],
    }
    manifest = json.dumps(plan)
    report = photo_review([], manifest=manifest, input_dir=root)
    photos = report["photos"]
    assert [entry["filename"] for entry in photos] == list(names)
    assert report["exactDuplicateGroups"] == [[2, 3]]
    assert {"left": 2, "right": 4, "distance": 0} in report["nearDuplicateCandidates"]
    assert set(photos[0]["flags"]) >= {
        "low_resolution",
        "low_detail_or_blur",
        "large_bright_area",
    }
    assert photos[1]["sampleEvidence"] == {
        "method": "opaque-border-sample",
        "uniformBorder": True,
    }
    assert "barcode_detected" in photos[4]["flags"], photos[4]["flags"]
    assert "visible_alpha_at_edge" in photos[6]["flags"]
    assert photos[6]["sampleEvidence"]["visibleEdges"] == ["left"]
    assert not report["complete"]
    primary, separate = report["recommendations"]
    assert primary["inputOrder"] == [1, 2, 3, 4, 5, 6] and primary["hero"]["index"] == 2
    assert primary["unreadableInputs"] == [6]
    assert primary["suggestedOrder"][-1] == {
        "index": 3,
        "reasons": ["exact_duplicate_of_earlier_in_group"],
    }
    assert separate["group"] == "separate" and separate["inputOrder"] == [7]
    assert photo_review([], manifest=manifest, input_dir=root) == report
    try:
        photo_review([root / "hero.png"] * 25)
    except InvalidInput:
        pass
    else:
        raise AssertionError("Photo review accepted an over-limit set.")


def check_optics(scratch):
    from PIL import Image, ImageDraw

    fixture = Image.new("RGBA", (121, 121), (100, 80, 60, 255))
    ImageDraw.Draw(fixture).rectangle((40, 40, 80, 80), fill=(250, 225, 200, 255))
    source = encode(fixture)
    recipe = {
        "schemaVersion": 2,
        "sourceSha256": receipt(source)["sha256"],
        "lensK1": 0.15,
        "highlightSoftening": 0.4,
    }
    first = scratch / "optics.png"
    report = image_edit(source, recipe, None, first)
    assert (
        report["output"]
        == image_edit(source, recipe, None, scratch / "optics-replay.png")["output"]
    )
    with Image.open(first) as result:
        assert result.getpixel((20, 60)) == (100, 80, 60, 255)
        assert result.getpixel((0, 0))[3] == 0
        assert result.getpixel((60, 60)) == (229, 206, 183, 255)


def check_pair_matte(scratch):
    from PIL import Image

    def encode_srgb(value):
        return round(255 * (1.055 * value ** (1 / 2.4) - 0.055)) if value else 0

    dark = Image.new("RGB", (100, 100), "black")
    light = Image.new("RGB", dark.size, "white")
    for image, background in ((dark, 0), (light, 1)):
        for opacity, box in ((0.35, (20, 30, 60, 70)), (1, (60, 30, 80, 70))):
            color = tuple(
                encode_srgb(opacity * value + (1 - opacity) * background)
                for value in (0.6, 0.3, 0.1)
            )
            image.paste(color, box)
    dark_data, light_data = encode(dark), encode(light)
    target = scratch / "pair-matte.png"
    result = pair_matte(dark_data, light_data, 0, 255, target)
    with Image.open(target) as actual:
        assert actual.getpixel((0, 0)) == (0, 0, 0, 0)
        assert abs(actual.getpixel((40, 50))[3] - 0.35 * 255) <= 2
        assert actual.getpixel((70, 50))[3] == 255
        assert all(
            abs(actual_value - encode_srgb(expected)) <= 2
            for actual_value, expected in zip(
                actual.getpixel((40, 50))[:3], (0.6, 0.3, 0.1), strict=True
            )
        )
    assert result["partialAlphaFraction"] == 0.16
    assert result["output"] == receipt(target.read_bytes())
    rejected = scratch / "pair-rejected.png"
    try:
        pair_matte(light_data, dark_data, 0, 255, rejected)
    except InvalidInput:
        assert not rejected.exists()
    else:
        raise AssertionError("Reversed exposures were accepted.")


def run(scratch):
    tests = [
        (
            "v2 white balance, contrast, saturation and ordered correction replay",
            check_v2_corrections,
        ),
        (
            "v2 mask refinement, exact framing and invalid recipe rejection",
            check_v2_mask_and_framing,
        ),
        (
            "HEIF, AVIF and JPEG decoding, EXIF orientation, ICC and metadata stripping",
            check_codecs,
        ),
        (
            "batch continuation, immutable output and duplicate suggestions",
            check_batch_and_group,
        ),
    ]
    tests.append(
        (
            "deterministic OpenCV GrabCut rectangle, source scale and geometry",
            check_grabcut,
        )
    )
    tests.append(
        (
            "center straightening and alpha-subject framing",
            check_straightening_and_subject,
        )
    )
    tests.append(
        (
            "photo review preserves order, duplicates and diagnostic evidence",
            check_photo_review,
        )
    )
    tests.extend(
        [
            ("radial optics, highlight softening and exact replay", check_optics),
            (
                "paired backgrounds recover soft opacity and reject reversed exposures",
                check_pair_matte,
            ),
        ]
    )
    for _, test in tests:
        test(scratch)
    return [name for name, _ in tests]
