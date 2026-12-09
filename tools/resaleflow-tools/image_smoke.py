"""Synthetic fixture checks for v2 photography and codec paths."""

import io
import json

from common import InvalidInput, receipt
from image_batch import edit_batch, group_images
from image_masks import grabcut_mask
from image_recipe import recipe_from
from imaging import image_edit, image_inspect, load_image, register_heif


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
    for _, test in tests:
        test(scratch)
    return [name for name, _ in tests]
