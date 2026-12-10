#!/usr/bin/env python3
"""Opt-in CLI qualification against the pinned SAM 2.1 weight files."""

import argparse
import hashlib
import json
import runpy
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from image_recipe import recipe_digest

TOOLS = Path(__file__).resolve().parent


def cli(*args, status=0):
    result = subprocess.run(
        [sys.executable, "-E", "-s", str(TOOLS / "cli.py"), *map(str, args)],
        check=False,
        capture_output=True,
        text=True,
        timeout=45,
    )
    if result.returncode != status:
        raise RuntimeError(
            f"Expected CLI status {status}, received {result.returncode}: {result.stderr}"
        )
    return json.loads(result.stdout if status == 0 else result.stderr)


def write_json(path, value):
    path.write_text(json.dumps(value), encoding="utf-8")


def run(assets, directory):
    directory.mkdir()
    fixture = runpy.run_path(str(TOOLS / "segmentation-smoke.py"))["synthetic_scene"]
    source, truth = fixture("wrench")
    source_path = directory / "wrench.png"
    source_path.write_bytes(source)
    source_hash = hashlib.sha256(source).hexdigest()
    prompts = {
        "schemaVersion": 1,
        "sourceSha256": source_hash,
        "box": [60 / 480, 95 / 360, 436 / 480, 253 / 360],
        "points": [
            {"x": 240 / 480, "y": 176 / 360, "label": "foreground"},
            {"x": 397 / 480, "y": 145 / 360, "label": "background"},
        ],
    }
    prompt_path = directory / "prompts.json"
    write_json(prompt_path, prompts)
    output = directory / "mask.png"
    command = ("image", "sam2-mask", source_path, "--prompts", prompt_path)
    discovery = cli("describe", "image.sam2-mask")
    assert discovery["promptSchema"]["properties"]["points"]["maxItems"] == 16
    missing = cli(
        *command, "--assets", directory / "missing", "--output", output, status=3
    )
    assert missing["error"]["code"] == "unavailable" and not output.exists()
    stale_recipe = directory / "stale-recipe.json"
    write_json(
        stale_recipe, {"schemaVersion": 2, "sourceSha256": "0" * 64, "rotation": 90}
    )
    stale = cli(
        *command,
        "--assets",
        directory / "missing",
        "--output",
        output,
        "--recipe",
        stale_recipe,
        status=2,
    )
    assert "source image digest" in stale["error"]["message"] and not output.exists()

    result = cli(*command, "--assets", assets, "--output", output)
    assert result["source_sha256"] == source_hash
    assert result["prompts_sha256"] == recipe_digest(prompts)
    assert result["mask_sha256"] == hashlib.sha256(output.read_bytes()).hexdigest()
    with Image.open(output) as image:
        assert image.size == truth.size and image.mode == "L"
        predicted = np.asarray(image) == 255
    ground_truth = np.asarray(truth) == 255
    iou = float(
        np.count_nonzero(predicted & ground_truth)
        / np.count_nonzero(predicted | ground_truth)
    )
    hole = ~ground_truth[129:163, 383:412]
    assert int(np.count_nonzero(hole)) == 766
    assert not np.any(predicted[129:163, 383:412] & hole) and iou >= 0.97

    recipe = {"schemaVersion": 2, "sourceSha256": source_hash, "rotation": 90}
    recipe_path = directory / "recipe.json"
    write_json(recipe_path, recipe)
    rotated = dict(prompts)
    left, top, right, bottom = prompts["box"]
    rotated["box"] = [1 - bottom, left, 1 - top, right]
    rotated["points"] = [
        {"x": 1 - point["y"], "y": point["x"], "label": point["label"]}
        for point in prompts["points"]
    ]
    write_json(prompt_path, rotated)
    rotated_output = directory / "mask-rotated.png"
    geometry = cli(
        *command,
        "--assets",
        assets,
        "--output",
        rotated_output,
        "--recipe",
        recipe_path,
    )
    assert geometry["geometry_recipe_sha256"] == recipe_digest(recipe)
    assert (geometry["width"], geometry["height"]) == (360, 480)
    recipe["maskSha256"] = geometry["mask_sha256"]
    write_json(recipe_path, recipe)
    derivative_path = directory / "render.png"
    cli(
        "image",
        "edit",
        source_path,
        "--output",
        derivative_path,
        "--recipe",
        recipe_path,
        "--mask",
        rotated_output,
    )
    with Image.open(derivative_path) as rendered:
        assert rendered.mode == "RGBA" and rendered.size == (360, 480)
    return {
        "wrench_iou": round(iou, 4),
        "filled_hole_pixels": 0,
        "model": result,
        "rotated": geometry,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", required=True, type=Path)
    parser.add_argument("--output-directory", required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps(run(args.assets, args.output_directory), indent=2))
