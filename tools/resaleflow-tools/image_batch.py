"""Bounded offline batch editing and similarity candidates for private scratch work."""

import json
import re
from collections import defaultdict
from itertools import combinations
from pathlib import Path

from common import InvalidInput, read_file, receipt
from image_recipe import reject_duplicate_keys, validate_recipe
from imaging import image_edit, load_image, visible_background

MAX_BATCH_BYTES = 512 * 1024
LOCAL_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,159}")


def local_input(root, name):
    candidate = (root / name).resolve()
    if candidate.parent != root:
        raise InvalidInput("Batch input resolves outside the input directory.")
    return read_file(candidate)


def edit_batch(manifest, input_dir, output_dir):
    plan = json.loads(manifest, object_pairs_hook=reject_duplicate_keys)
    if (
        not isinstance(plan, dict)
        or set(plan) != {"schemaVersion", "entries"}
        or type(plan["schemaVersion"]) is not int
        or plan["schemaVersion"] != 1
        or not isinstance(plan["entries"], list)
        or not 1 <= len(plan["entries"]) <= 12
    ):
        raise InvalidInput("Provide a version 1 batch manifest with one to 12 entries.")
    entries = plan["entries"]
    seen = set()
    for entry in entries:
        if (
            not isinstance(entry, dict)
            or not {"id", "source", "recipe"} <= entry.keys()
            or set(entry) - {"id", "source", "recipe", "mask"}
        ):
            raise InvalidInput(
                "Each batch entry requires id, source and recipe and accepts a mask."
            )
        for field in entry.keys() - {"recipe"}:
            if (
                not isinstance(entry[field], str)
                or LOCAL_NAME.fullmatch(entry[field]) is None
            ):
                raise InvalidInput(
                    "Batch IDs and filenames must use portable basenames."
                )
        if entry["id"].lower() in seen:
            raise InvalidInput("Batch IDs must be unique regardless of case.")
        seen.add(entry["id"].lower())
        validate_recipe(entry["recipe"])

    input_root, output_root = Path(input_dir).resolve(), Path(output_dir).resolve()
    if not input_root.is_dir() or not output_root.is_dir():
        raise InvalidInput(
            "Provide existing directories for the batch input and output."
        )
    results = []
    for entry in entries:
        name = f"{entry['id']}.png"
        try:
            data = local_input(input_root, entry["source"])
            mask = local_input(input_root, entry["mask"]) if "mask" in entry else None
            result = image_edit(data, entry["recipe"], mask, output_root / name)
            results.append(
                {"id": entry["id"], "status": "complete", "filename": name, **result}
            )
        except InvalidInput as error:
            results.append(
                {"id": entry["id"], "status": "failed", "message": str(error)}
            )
        except OSError:
            results.append(
                {
                    "id": entry["id"],
                    "status": "failed",
                    "message": "Unable to read or write the image.",
                }
            )
    return {
        "entries": results,
        "complete": all(result["status"] == "complete" for result in results),
    }


def group_images(paths, distance):
    import imagehash

    if not 2 <= len(paths) <= 24 or not 0 <= distance <= 16:
        raise InvalidInput(
            "Choose two to 24 images and a Hamming distance limit from 0 to 16."
        )
    inputs = []
    exact = defaultdict(list)
    for index, path in enumerate(paths, start=1):
        data = read_file(path)
        sample = visible_background(load_image(data))
        sample.thumbnail((1024, 1024))
        source = receipt(data)
        inputs.append(
            {
                "index": index,
                "source": source,
                "perceptualHash": str(imagehash.phash(sample)),
            }
        )
        exact[source["sha256"]].append(index)
    return {
        "inputs": inputs,
        "exactGroups": [indices for indices in exact.values() if len(indices) > 1],
        "nearDuplicateCandidates": similarity_candidates(inputs, distance),
        "maxHammingDistance": distance,
        "warnings": [
            "Compare candidates visually before grouping items. Similarity cannot establish identity."
        ],
    }


def similarity_candidates(inputs, distance):
    candidates = []
    for left, right in combinations(inputs, 2):
        if left["source"]["sha256"] == right["source"]["sha256"]:
            continue
        bits = (
            int(left["perceptualHash"], 16) ^ int(right["perceptualHash"], 16)
        ).bit_count()
        if bits <= distance:
            candidates.append(
                {"left": left["index"], "right": right["index"], "distance": bits}
            )
    return candidates
