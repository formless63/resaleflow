"""Offline, pinned BiRefNet mask inference. Merchandise pixels stay local."""

from __future__ import annotations

import hashlib
import sys
from pathlib import Path
from time import perf_counter
from typing import Any

from PIL import Image

from common import InvalidInput, MissingTool, read_file, write_new
from image_recipe import recipe_digest, validate_recipe
from imaging import load_image, png_bytes

MODEL_NAME = "birefnet-lite-fp32"
MODEL_BASENAME = f"{MODEL_NAME}.onnx"
MODEL_REVISION = "f82954f197e4671c1934c01d7dd85b9687c011b9"
MODEL_SHA256 = "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333"
MODEL_BYTES = 224_005_088
INPUT_SIZE = 1024


def _verified_weights(path: Path) -> bytes:
    try:
        contents = read_file(path, limit=MODEL_BYTES)
    except FileNotFoundError:
        raise MissingTool(
            f"Install the pinned {MODEL_NAME} weights in the supplied model directory."
        ) from None
    if (
        len(contents) != MODEL_BYTES
        or hashlib.sha256(contents).hexdigest() != MODEL_SHA256
    ):
        raise InvalidInput(
            "The segmentation model does not match the pinned byte size and SHA-256."
        )
    # Passing bytes to the runtime keeps the checked content and loaded graph identical.
    return contents


def process_peak_rss_bytes() -> int | None:
    if not sys.platform.startswith("linux"):
        return None
    import resource

    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024


def prepare_image_tensor(image, size):
    import numpy as np

    sample = image.resize((size, size), Image.Resampling.BILINEAR)
    rgb = Image.new("RGB", sample.size, "white")
    rgb.paste(sample, mask=sample.getchannel("A"))
    pixels = np.asarray(rgb, dtype=np.float32) / np.float32(255)
    mean = np.asarray([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.asarray([0.229, 0.224, 0.225], dtype=np.float32)
    return np.ascontiguousarray(((pixels - mean) / std).transpose(2, 0, 1)[None, ...])


def cpu_runtime_options(provider, threads):
    if provider != "cpu":
        raise MissingTool("Only the CPU execution provider is enabled for this model.")
    if type(threads) is not int or not 1 <= threads <= 4:
        raise InvalidInput("Mask inference needs between 1 and 4 CPU threads.")
    try:
        import onnxruntime as runtime
    except ImportError:
        raise MissingTool("Install the optional ONNX Runtime CPU tool extra.") from None
    if "CPUExecutionProvider" not in runtime.get_available_providers():
        raise MissingTool("ONNX Runtime has no CPU execution provider.")
    options = runtime.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    options.execution_mode = runtime.ExecutionMode.ORT_SEQUENTIAL
    options.enable_cpu_mem_arena = False
    return runtime, options


def generate_mask(
    source_bytes: bytes,
    *,
    output: Path,
    assets: Path,
    provider: str = "cpu",
    threads: int = 2,
    recipe: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Write a fresh grayscale mask, aligned with source or explicitly edited geometry."""
    import numpy as np

    runtime, options = cpu_runtime_options(provider, threads)

    start = perf_counter()
    source_sha256 = hashlib.sha256(source_bytes).hexdigest()
    image = load_image(source_bytes)
    if recipe is not None:
        from imaging import edit_geometry

        recipe = validate_recipe(recipe)
        if recipe["sourceSha256"] != source_sha256:
            raise InvalidInput(
                "The geometry recipe does not match the source image digest."
            )
        image = edit_geometry(image, recipe)
    values = prepare_image_tensor(image, INPUT_SIZE)
    session = runtime.InferenceSession(
        _verified_weights(assets / MODEL_BASENAME),
        sess_options=options,
        providers=["CPUExecutionProvider"],
    )
    inputs = session.get_inputs()
    outputs = session.get_outputs()
    if [(node.name, node.shape, node.type) for node in inputs] != [
        ("input_image", [1, 3, INPUT_SIZE, INPUT_SIZE], "tensor(float)")
    ] or [(node.name, node.shape, node.type) for node in outputs] != [
        ("output_image", [1, 1, INPUT_SIZE, INPUT_SIZE], "tensor(float)")
    ]:
        raise InvalidInput("The loaded model has an unexpected tensor signature.")
    loaded = perf_counter()
    values_out = session.run(["output_image"], {"input_image": values})[0]
    inferred = perf_counter()

    if (
        values_out.shape != (1, 1, INPUT_SIZE, INPUT_SIZE)
        or not np.isfinite(values_out).all()
    ):
        raise InvalidInput("The loaded model did not return a finite grayscale mask.")
    logits = np.clip(values_out[0, 0], -40, 40)
    probabilities = 1 / (1 + np.exp(-logits))
    mask = Image.fromarray(np.rint(probabilities * 255).astype(np.uint8))
    mask = mask.resize(image.size, Image.Resampling.BILINEAR)
    contents = png_bytes(mask)
    write_new(output, contents)
    return {
        "model": MODEL_NAME,
        "model_revision": MODEL_REVISION,
        "model_sha256": MODEL_SHA256,
        "license": "MIT",
        "provider": "CPUExecutionProvider",
        "onnxruntime": runtime.__version__,
        "threads": threads,
        "source_sha256": source_sha256,
        "mask_sha256": hashlib.sha256(contents).hexdigest(),
        "mask_bytes": len(contents),
        "width": mask.width,
        "height": mask.height,
        "geometry_applied": recipe is not None,
        "geometry_recipe_sha256": recipe_digest(recipe) if recipe is not None else None,
        "foreground_fraction": round(
            np.count_nonzero(np.asarray(mask) >= 128) / (mask.width * mask.height), 6
        ),
        "initialization_ms": round((loaded - start) * 1000),
        "inference_ms": round((inferred - loaded) * 1000),
        "elapsed_ms": round((perf_counter() - start) * 1000),
        "process_peak_rss_bytes": process_peak_rss_bytes(),
    }
