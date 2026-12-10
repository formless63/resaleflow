"""Conservative, read-only photo-set inspection and review-order suggestions."""

import json
from collections import defaultdict
from pathlib import Path

from common import InvalidInput, read_file, receipt
from image_batch import LOCAL_NAME, local_input, similarity_candidates
from image_recipe import reject_duplicate_keys
from imaging import image_inspect

MAX_REVIEW_ENTRIES = 24
MAX_REVIEW_MANIFEST_BYTES = 24 * 1024
DUPLICATE_DISTANCE = 6

FLAG_ORDER = (
    "no_visible_sample",
    "visible_alpha_at_edge",
    "orientation_needs_review",
    "low_resolution",
    "low_detail_or_blur",
    "large_dark_area",
    "large_bright_area",
    "unusual_aspect_ratio",
    "barcode_detected",
)


def analyze(report):
    width, height = report["width"], report["height"]
    ratio = width / height
    evidence = report["sampleEvidence"]
    quality = report["quality"]
    orientation = (
        "square"
        if 0.95 <= ratio <= 1.05
        else ("landscape" if ratio > 1 else "portrait")
    )
    flags = []
    if evidence["method"] == "alpha":
        if evidence["visibleFraction"] == 0:
            flags.append("no_visible_sample")
        if evidence["visibleEdges"]:
            flags.append("visible_alpha_at_edge")
    if report["image"]["format"] == "HEIF" and report["image"]["exifOrientation"] != 1:
        flags.append("orientation_needs_review")
    if max(width, height) < 1200 or min(width, height) < 600:
        flags.append("low_resolution")
    if quality["laplacianVariance"] < 30:
        flags.append("low_detail_or_blur")
    # Composited transparent pixels are white and do not measure source exposure.
    if evidence["method"] != "alpha":
        if quality["nearBlackFraction"] >= 0.20:
            flags.append("large_dark_area")
        if quality["nearWhiteFraction"] >= 0.20:
            flags.append("large_bright_area")
    if not 0.55 <= ratio <= 1.85:
        flags.append("unusual_aspect_ratio")
    if report["barcodes"]:
        flags.append("barcode_detected")
    return {"orientation": orientation, "flags": flags}


def manifest_sources(manifest, input_dir):
    document = json.loads(manifest, object_pairs_hook=reject_duplicate_keys)
    if (
        not isinstance(document, dict)
        or set(document) != {"schemaVersion", "entries"}
        or type(document["schemaVersion"]) is not int
        or document["schemaVersion"] != 1
        or not isinstance(document["entries"], list)
        or not 1 <= len(document["entries"]) <= MAX_REVIEW_ENTRIES
    ):
        raise InvalidInput(
            "Photo review accepts a version 1 manifest with 1 to 24 entries."
        )
    root = Path(input_dir).resolve()
    if not root.is_dir():
        raise InvalidInput("Choose an existing photo review input directory.")

    entries = []
    ids = set()
    for index, entry in enumerate(document["entries"], start=1):
        if (
            not isinstance(entry, dict)
            or "source" not in entry
            or set(entry) - {"source", "group", "id"}
            or not isinstance(entry["source"], str)
            or LOCAL_NAME.fullmatch(entry["source"]) is None
        ):
            raise InvalidInput("Each review entry requires a portable source basename.")
        identity = entry.get("id", str(index))
        group = entry.get("group")
        if (
            not isinstance(identity, str)
            or LOCAL_NAME.fullmatch(identity) is None
            or identity in ids
        ):
            raise InvalidInput("Photo review IDs must be unique portable names.")
        if group is not None and (
            not isinstance(group, str)
            or not 1 <= len(group) <= 100
            or not all(character.isprintable() for character in group)
        ):
            raise InvalidInput(
                "Photo review group labels must be 1 to 100 printable characters."
            )
        ids.add(identity)
        entries.append((identity, group, entry["source"]))
    return entries, lambda source: local_input(root, source)


def rank_reasons(item, first_by_digest):
    same_as = first_by_digest[item["source"]["sha256"]]
    reasons = list(item["flags"])
    if same_as != item["index"]:
        reasons.insert(0, "exact_duplicate_of_earlier_in_group")
    return {
        "index": item["index"],
        "reasons": reasons or ["no_sampled_review_flags"],
    }


def suggest_group(group, items):
    first_by_digest = {}
    for item in items:
        first_by_digest.setdefault(item["source"]["sha256"], item["index"])

    def priority(item):
        # Compare review flags in published order. Keep user order on ties.
        duplicate = item["index"] != first_by_digest[item["source"]["sha256"]]
        return (
            duplicate,
            *(flag in item["flags"] for flag in FLAG_ORDER),
            item["index"],
        )

    ordered = sorted(items, key=priority)
    hero = next(
        (item for item in ordered if "no_visible_sample" not in item["flags"]), None
    )
    return {
        "group": group,
        "inputOrder": [item["index"] for item in items],
        "hero": rank_reasons(hero, first_by_digest) if hero else None,
        "suggestedOrder": [rank_reasons(item, first_by_digest) for item in ordered],
        "unreadableInputs": [],
    }


def photo_review(paths, *, manifest=None, input_dir=None):
    from PIL.Image import DecompressionBombError
    from PIL.ImageCms import PyCMSError

    if manifest is None:
        if input_dir is not None or not 1 <= len(paths) <= MAX_REVIEW_ENTRIES:
            raise InvalidInput(
                "Provide 1 to 24 photos, or use --manifest with --input-dir."
            )
        entries = [
            (str(index), None, path) for index, path in enumerate(paths, start=1)
        ]
        read = read_file
    else:
        if paths or input_dir is None:
            raise InvalidInput(
                "Manifest review requires --input-dir and no positional files."
            )
        entries, read = manifest_sources(manifest, input_dir)

    photos = []
    valid = defaultdict(list)
    groups = defaultdict(list)
    exact = defaultdict(list)
    cache = {}
    for index, (identity, group, path) in enumerate(entries, start=1):
        record = {
            "index": index,
            "id": identity,
            "group": group,
            "filename": Path(path).name,
        }
        groups[group].append(index)
        try:
            data = read(path)
            digest = receipt(data)["sha256"]
            if digest not in cache:
                cache[digest] = image_inspect(data, review_sample=True)
            report = cache[digest]
        except InvalidInput as error:
            photos.append({**record, "status": "unreadable", "message": str(error)})
            continue
        except (OSError, ValueError, OverflowError, DecompressionBombError, PyCMSError):
            photos.append(
                {
                    **record,
                    "status": "unreadable",
                    "message": "Could not inspect this input.",
                }
            )
            continue
        item = {**record, "status": "reviewed", **report, **analyze(report)}
        exact[digest].append(index)
        valid[group].append(item)
        photos.append(item)

    suggestions = []
    for group, indices in groups.items():
        suggestion = suggest_group(group, valid[group])
        suggestion["inputOrder"] = indices
        suggestion["unreadableInputs"] = [
            index for index in indices if photos[index - 1]["status"] == "unreadable"
        ]
        suggestions.append(suggestion)

    return {
        "photos": photos,
        "exactDuplicateGroups": [
            indices for indices in exact.values() if len(indices) > 1
        ],
        "nearDuplicateCandidates": similarity_candidates(
            [photo for photo in photos if photo["status"] == "reviewed"],
            DUPLICATE_DISTANCE,
        ),
        "maxHammingDistance": DUPLICATE_DISTANCE,
        "recommendations": suggestions,
        "ranking": {
            "order": "Within the supplied group, prefer first occurrences over exact duplicates, then avoid flags in the listed order and break ties by input order.",
            "flagPriority": list(FLAG_ORDER),
        },
        "complete": all(photo["status"] == "reviewed" for photo in photos),
        "warnings": [
            "Group labels come from the operator. Unlabelled photos share a review set only.",
            "Suggested order is for review. It cannot establish product identity or confirm an obstruction.",
            "The limited-resolution sample may miss small barcodes, miss details or misclassify deliberately soft, bright or dark photos.",
        ],
    }
