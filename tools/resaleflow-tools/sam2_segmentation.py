"""Pinned, offline SAM 2.1 Hiera Tiny masks from explicit operator prompts."""

import hashlib
import json
import os
import re
import stat
import tempfile
from pathlib import Path
from time import perf_counter

from common import MAX_INPUT, InvalidInput, MissingTool, write_new
from image_recipe import recipe_digest, reject_duplicate_keys, validate_recipe

SAM2_MODEL = "sam2.1-hiera-tiny-fp32"
SAM2_REVISION = "814a066640debee5a91e70aa401fb8e17e030503"
SAM2_LICENSE_REVISION = "b9034919d2d898944252ac8984061e0efa48ed21"
SAM2_MAX_PROMPT_BYTES = 16 * 1024
SAM2_MAX_POINTS = 16
INPUT_SIZE = 1024
ARTIFACTS = {
    "vision_encoder.onnx": (
        354_238,
        "4f30aacd3aaefbca81a0b7fe4c1fc96345570ea0a6f80ced599493d1b3be2e8c",
    ),
    "vision_encoder.onnx_data": (
        134_084_864,
        "e83df9866a5afe68ea7f0f721f18f65137fc3acbf0da1c74e946d363e09c69cc",
    ),
    "prompt_encoder_mask_decoder.onnx": (
        213_114,
        "874414704c5d686db7d206a35f6e15d26563d50c8c4468fccc6739bd7e491dcf",
    ),
    "prompt_encoder_mask_decoder.onnx_data": (
        20_958_208,
        "e9874d900dd4134ed60eab1e97910327c2419e0b2954485d8fd6e7f1a1470f47",
    ),
}
NORMALIZED = {"type": "number", "minimum": 0, "maximum": 1}
SAM2_PROMPT_SCHEMA = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "ResaleFlow SAM 2.1 prompts",
    "description": "Coordinates in the EXIF-oriented image after optional recipe geometry.",
    "type": "object",
    "additionalProperties": False,
    "required": ["schemaVersion", "sourceSha256"],
    "properties": {
        "schemaVersion": {"const": 1},
        "sourceSha256": {"type": "string", "pattern": "^[a-f0-9]{64}$"},
        "box": {
            "type": "array",
            "minItems": 4,
            "maxItems": 4,
            "items": NORMALIZED,
            "description": "Ordered left, top, right, bottom bounds.",
        },
        "points": {
            "type": "array",
            "minItems": 1,
            "maxItems": SAM2_MAX_POINTS,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["x", "y", "label"],
                "properties": {
                    "x": NORMALIZED,
                    "y": NORMALIZED,
                    "label": {"enum": ["foreground", "background"]},
                },
            },
        },
    },
    "anyOf": [
        {"required": ["box"]},
        {
            "required": ["points"],
            "properties": {
                "points": {
                    "contains": {"properties": {"label": {"const": "foreground"}}}
                }
            },
        },
    ],
}


def _is_normalized(value):
    return type(value) in (int, float) and 0 <= value <= 1


def validate_sam2_prompts(prompts):
    if (
        not isinstance(prompts, dict)
        or set(prompts) - SAM2_PROMPT_SCHEMA["properties"].keys()
    ):
        raise InvalidInput("SAM prompts must be an object with recognized fields.")
    version = prompts.get("schemaVersion")
    source_hash = prompts.get("sourceSha256")
    if type(version) is not int or version != 1:
        raise InvalidInput("SAM prompts require schemaVersion 1.")
    if not isinstance(source_hash, str) or not re.fullmatch(
        "[a-f0-9]{64}", source_hash
    ):
        raise InvalidInput("SAM prompts require a lowercase source SHA-256.")
    if "box" in prompts:
        box = prompts["box"]
        if (
            not isinstance(box, list)
            or len(box) != 4
            or not all(_is_normalized(value) for value in box)
            or box[0] >= box[2]
            or box[1] >= box[3]
        ):
            raise InvalidInput("The SAM box needs ordered normalized bounds.")
    points = prompts.get("points", [])
    if (
        not isinstance(points, list)
        or len(points) > SAM2_MAX_POINTS
        or ("points" in prompts and not points)
    ):
        raise InvalidInput("Supply between 1 and 16 points, or omit points.")
    for point in points:
        if (
            not isinstance(point, dict)
            or set(point) != {"x", "y", "label"}
            or not _is_normalized(point["x"])
            or not _is_normalized(point["y"])
            or point["label"] not in ("foreground", "background")
        ):
            raise InvalidInput(
                "Each SAM point needs normalized x/y and a foreground or background label."
            )
    if "box" not in prompts and not any(
        point["label"] == "foreground" for point in points
    ):
        raise InvalidInput("Supply a SAM box, a foreground point, or both.")
    return prompts


def parse_sam2_prompts(raw_bytes):
    if len(raw_bytes) > SAM2_MAX_PROMPT_BYTES:
        raise InvalidInput("SAM prompt JSON exceeds 16 KiB.")
    try:
        value = json.loads(
            raw_bytes.decode("utf-8"), object_pairs_hook=reject_duplicate_keys
        )
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError):
        raise InvalidInput("Provide valid UTF-8 SAM prompt JSON.") from None
    return validate_sam2_prompts(value)


def _copy_verified_artifacts(assets, destination):
    # The checked files and relative ONNX sidecars stay together in a private
    # directory while loading and inference run.
    for name, (size, expected) in ARTIFACTS.items():
        try:
            descriptor = os.open(assets / name, os.O_RDONLY | os.O_NONBLOCK)
        except FileNotFoundError:
            raise MissingTool(
                f"Install the pinned SAM 2.1 file {name} in the model directory."
            ) from None
        digest = hashlib.sha256()
        with os.fdopen(descriptor, "rb") as source:
            properties = os.fstat(source.fileno())
            if not stat.S_ISREG(properties.st_mode) or properties.st_size != size:
                raise InvalidInput(
                    f"SAM model file {name} does not match its pinned byte size."
                )
            remaining = size
            with (destination / name).open("xb") as output:
                while remaining:
                    block = source.read(min(1024 * 1024, remaining))
                    if not block:
                        break
                    digest.update(block)
                    output.write(block)
                    remaining -= len(block)
            if remaining or source.read(1) or digest.hexdigest() != expected:
                raise InvalidInput(
                    f"SAM model file {name} does not match its pinned SHA-256."
                )


def generate_sam2_mask(
    source_bytes,
    *,
    output,
    assets,
    prompts,
    provider="cpu",
    threads=2,
    recipe=None,
):
    """Write a fresh binary grayscale mask in the renderer's geometry space."""
    import numpy as np
    from PIL import Image
    from imaging import edit_geometry, load_image, png_bytes
    from segmentation import (
        cpu_runtime_options,
        prepare_image_tensor,
        process_peak_rss_bytes,
    )

    prompts = validate_sam2_prompts(prompts)
    if len(source_bytes) > MAX_INPUT:
        raise InvalidInput("The SAM source exceeds the tool's input byte limit.")
    source_hash = hashlib.sha256(source_bytes).hexdigest()
    if source_hash != prompts["sourceSha256"]:
        raise InvalidInput("SAM prompts do not match the selected source image digest.")
    if recipe is not None:
        recipe = validate_recipe(recipe)
        if recipe["sourceSha256"] != source_hash:
            raise InvalidInput(
                "The geometry recipe does not match the source image digest."
            )
    runtime, options = cpu_runtime_options(provider, threads)

    start = perf_counter()
    image = load_image(source_bytes)
    if recipe is not None:
        image = edit_geometry(image, recipe)
    values = prepare_image_tensor(image, INPUT_SIZE)
    points = prompts.get("points", [])
    point_values = np.asarray(
        [(point["x"], point["y"]) for point in points], dtype=np.float32
    )
    label_values = np.asarray(
        [1 if point["label"] == "foreground" else 0 for point in points], dtype=np.int64
    )
    boxes = [prompts["box"]] if "box" in prompts else []
    prompt_values = {
        "input_points": point_values.reshape(1, 1, -1, 2) * INPUT_SIZE,
        "input_labels": label_values.reshape(1, 1, -1),
        "input_boxes": np.asarray(boxes, dtype=np.float32).reshape(1, -1, 4)
        * INPUT_SIZE,
    }
    with tempfile.TemporaryDirectory(prefix="resaleflow-sam2-") as model_path:
        private = Path(model_path)
        _copy_verified_artifacts(assets, private)
        try:
            encoder = runtime.InferenceSession(
                str(private / "vision_encoder.onnx"),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
            decoder = runtime.InferenceSession(
                str(private / "prompt_encoder_mask_decoder.onnx"),
                sess_options=options,
                providers=["CPUExecutionProvider"],
            )
        except Exception:
            raise MissingTool(
                "ONNX Runtime could not initialize the pinned SAM 2.1 graphs."
            ) from None
        loaded = perf_counter()
        feature_names = [f"image_embeddings.{index}" for index in range(3)]
        try:
            features = dict(
                zip(
                    feature_names,
                    encoder.run(feature_names, {"pixel_values": values}),
                    strict=True,
                )
            )
            encoded = perf_counter()
            scores, logits, object_scores = decoder.run(
                ["iou_scores", "pred_masks", "object_score_logits"],
                {**features, **prompt_values},
            )
        except Exception:
            raise InvalidInput(
                "The pinned SAM 2.1 graphs could not complete inference with these prompts."
            ) from None
        inferred = perf_counter()
    if (
        scores.shape != (1, 1, 3)
        or logits.shape != (1, 1, 3, 256, 256)
        or object_scores.shape != (1, 1, 1)
        or not np.isfinite(scores).all()
        or not np.isfinite(logits).all()
        or not np.isfinite(object_scores).all()
    ):
        raise InvalidInput("SAM 2.1 returned an unexpected or non-finite mask.")
    chosen = int(np.argmax(scores[0, 0]))
    scaled = Image.fromarray(logits[0, 0, chosen]).resize(
        image.size, Image.Resampling.BILINEAR
    )
    foreground = np.asarray(scaled) > 0
    mask = Image.fromarray(np.where(foreground, 255, 0).astype(np.uint8))
    contents = png_bytes(mask)
    write_new(output, contents)
    return {
        "model": SAM2_MODEL,
        "model_revision": SAM2_REVISION,
        "license": "Apache-2.0",
        "license_revision": SAM2_LICENSE_REVISION,
        "model_files": {
            name: {"bytes": size, "sha256": digest}
            for name, (size, digest) in ARTIFACTS.items()
        },
        "provider": "CPUExecutionProvider",
        "onnxruntime": runtime.__version__,
        "threads": threads,
        "source_sha256": source_hash,
        "prompts": prompts,
        "prompts_sha256": recipe_digest(prompts),
        "mask_sha256": hashlib.sha256(contents).hexdigest(),
        "mask_bytes": len(contents),
        "width": mask.width,
        "height": mask.height,
        "geometry_applied": recipe is not None,
        "geometry_recipe_sha256": recipe_digest(recipe) if recipe is not None else None,
        "encoding": "binary",
        "predicted_iou": round(float(scores[0, 0, chosen]), 6),
        "object_score_logit": round(float(object_scores[0, 0, 0]), 6),
        "foreground_fraction": round(float(np.mean(foreground)), 6),
        "initialization_ms": round((loaded - start) * 1000),
        "encoder_ms": round((encoded - loaded) * 1000),
        "decoder_ms": round((inferred - encoded) * 1000),
        "elapsed_ms": round((perf_counter() - start) * 1000),
        "process_peak_rss_bytes": process_peak_rss_bytes(),
    }
