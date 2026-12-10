"""Versioned recipe contract shared by deterministic image operations."""

import json
import re

from common import InvalidInput, receipt

MAX_RECIPE_BYTES = 128 * 1024
HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}")
DIGEST_PATTERN = r"^[a-f0-9]{64}$"
DIGEST = {"type": "string", "pattern": DIGEST_PATTERN}


def interval(low, high, *, integer=False):
    return {"type": "integer" if integer else "number", "minimum": low, "maximum": high}


COORDINATE = interval(0, 1)


def array(item, count, maximum=None):
    return {
        "type": "array",
        "items": item,
        "minItems": count,
        "maxItems": maximum or count,
    }


def object_with(properties, *required):
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": properties,
        "required": list(required),
    }


POINT = array(COORDINATE, 2)
V1_FIELDS = {
    "sourceSha256": DIGEST,
    "crop": array(COORDINATE, 4),
    "perspective": array(POINT, 4),
    "rotation": {"enum": [0, 90, 180, 270]},
    "exposureFactor": interval(0.7, 1.3),
    "maxDimension": interval(64, 4000, integer=True),
    "maskSha256": DIGEST,
}
V2_FIELDS = {
    "lensK1": interval(-0.18, 0.18),
    "highlightSoftening": interval(0, 0.5),
    "straightenDegrees": interval(-15, 15),
    "whiteBalance": array(interval(0.75, 1.25), 3),
    "contrastFactor": interval(0.75, 1.25),
    "saturationFactor": interval(0.5, 1.5),
    "framing": object_with(
        {
            "width": interval(64, 4000, integer=True),
            "height": interval(64, 4000, integer=True),
            "padding": interval(0, 1000, integer=True),
            "subject": {"type": "boolean"},
            "background": {
                "type": "string",
                "pattern": r"^(transparent|#[0-9a-fA-F]{6})$",
            },
        },
        "width",
        "height",
    ),
    "maskRefinement": object_with(
        {
            "threshold": interval(0, 255, integer=True),
            "feather": interval(0, 12),
            "offset": interval(-12, 12, integer=True),
        }
    ),
    "maskCorrections": array(
        object_with(
            {
                "mode": {"enum": ["erase", "restore"]},
                "points": array(POINT, 1, 64),
                "radius": interval(0.001, 0.2),
            },
            "mode",
            "points",
            "radius",
        ),
        1,
        32,
    ),
}

RECIPE_SCHEMA = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "oneOf": [
        object_with(
            {"schemaVersion": {"const": number}, **fields},
            "schemaVersion",
            "sourceSha256",
        )
        for number, fields in ((1, V1_FIELDS), (2, {**V1_FIELDS, **V2_FIELDS}))
    ],
}


def between(value, low, high, *, integer=False):
    number_types = (int,) if integer else (int, float)
    return type(value) in number_types and low <= value <= high


def numbered_array(value, count, low=0, high=1):
    return (
        isinstance(value, list)
        and len(value) == count
        and all(between(number, low, high) for number in value)
    )


def hash_value(value):
    return isinstance(value, str) and re.fullmatch(DIGEST_PATTERN, value) is not None


def reject_duplicate_keys(entries):
    obj = {}
    for key, value in entries:
        if key in obj:
            raise InvalidInput("A JSON object contains a repeated key.")
        obj[key] = value
    return obj


def recipe_from(data):
    return validate_recipe(json.loads(data, object_pairs_hook=reject_duplicate_keys))


def validate_fields(record, fields, required=()):
    return (
        isinstance(record, dict)
        and not (set(record) - fields.keys())
        and all(field in record for field in required)
    )


def validate_recipe(recipe):
    if not isinstance(recipe, dict):
        raise InvalidInput("Recipe must be a JSON object with recognized fields.")
    version = recipe.get("schemaVersion")
    if type(version) is not int or version not in (1, 2):
        raise InvalidInput("Recipe schemaVersion must be 1 or 2.")
    fields = RECIPE_SCHEMA["oneOf"][version - 1]["properties"]
    if not validate_fields(recipe, fields):
        raise InvalidInput("Recipe contains an unrecognized field for its version.")
    if not hash_value(recipe.get("sourceSha256")):
        raise InvalidInput("Recipe requires a lowercase source SHA-256 digest.")
    if "maskSha256" in recipe and not hash_value(recipe["maskSha256"]):
        raise InvalidInput("Recipe maskSha256 is invalid.")

    crop = recipe.get("crop", [0, 0, 1, 1])
    if not numbered_array(crop, 4) or crop[0] >= crop[2] or crop[1] >= crop[3]:
        raise InvalidInput(
            "crop must contain normalized [left, top, right, bottom] bounds."
        )
    quad = recipe.get("perspective", [[0, 0], [1, 0], [1, 1], [0, 1]])
    if (
        not isinstance(quad, list)
        or len(quad) != 4
        or not all(numbered_array(p, 2) for p in quad)
    ):
        raise InvalidInput("perspective must contain four ordered normalized corners.")
    for index, a in enumerate(quad):
        b, c = quad[(index + 1) % 4], quad[(index + 2) % 4]
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if cross < 0.0001:
            raise InvalidInput(
                "Perspective corners must form a clockwise convex quadrilateral."
            )

    rotation = recipe.get("rotation", 0)
    if type(rotation) is not int or rotation not in (0, 90, 180, 270):
        raise InvalidInput("rotation must be 0, 90, 180 or 270 degrees clockwise.")
    if not between(recipe.get("exposureFactor", 1), 0.7, 1.3):
        raise InvalidInput("exposureFactor must be between 0.7 and 1.3.")
    if not between(recipe.get("maxDimension", 4000), 64, 4000, integer=True):
        raise InvalidInput("maxDimension must be an integer from 64 to 4000.")

    if version == 2:
        validate_v2(recipe)
    return recipe


def validate_framing(frame, maximum):
    definition = V2_FIELDS["framing"]
    if not validate_fields(frame, definition["properties"], definition["required"]):
        raise InvalidInput(
            "framing requires width and height and accepts padding, background and subject."
        )
    width, height = frame["width"], frame["height"]
    if not all(
        between(dimension, 64, maximum, integer=True) for dimension in (width, height)
    ):
        raise InvalidInput(
            "framing dimensions must be integers between 64 and maxDimension."
        )
    padding = frame.get("padding", 0)
    if not between(padding, 0, 1000, integer=True) or padding * 2 >= min(width, height):
        raise InvalidInput("framing padding must leave positive space for the image.")
    if type(frame.get("subject", False)) is not bool:
        raise InvalidInput("framing subject must be boolean.")
    background = frame.get("background", "transparent")
    if background != "transparent" and (
        not isinstance(background, str) or HEX_COLOR.fullmatch(background) is None
    ):
        raise InvalidInput("framing background must be transparent or a #RRGGBB color.")


def validate_corrections(corrections):
    if not isinstance(corrections, list) or not 1 <= len(corrections) <= 32:
        raise InvalidInput("maskCorrections requires between one and 32 strokes.")
    definition = V2_FIELDS["maskCorrections"]["items"]
    for stroke in corrections:
        if not validate_fields(
            stroke, definition["properties"], definition["required"]
        ):
            raise InvalidInput("A correction stroke requires mode, points and radius.")
        if stroke["mode"] not in ("restore", "erase") or not between(
            stroke["radius"], 0.001, 0.2
        ):
            raise InvalidInput("A correction stroke has an invalid mode or radius.")
        points = stroke["points"]
        if (
            not isinstance(points, list)
            or not 1 <= len(points) <= 64
            or not all(numbered_array(point, 2) for point in points)
        ):
            raise InvalidInput(
                "Each correction stroke requires one to 64 normalized points."
            )


def validate_v2(recipe):
    if not between(recipe.get("lensK1", 0), -0.18, 0.18):
        raise InvalidInput("lensK1 must be between -0.18 and 0.18.")
    if not between(recipe.get("highlightSoftening", 0), 0, 0.5):
        raise InvalidInput("highlightSoftening must be between 0 and 0.5.")
    if not between(recipe.get("straightenDegrees", 0), -15, 15):
        raise InvalidInput("straightenDegrees must be between -15 and 15.")
    if not numbered_array(recipe.get("whiteBalance", [1, 1, 1]), 3, 0.75, 1.25):
        raise InvalidInput("whiteBalance requires three gains from 0.75 to 1.25.")
    if not between(recipe.get("contrastFactor", 1), 0.75, 1.25):
        raise InvalidInput("contrastFactor must be between 0.75 and 1.25.")
    if not between(recipe.get("saturationFactor", 1), 0.5, 1.5):
        raise InvalidInput("saturationFactor must be between 0.5 and 1.5.")
    if "framing" in recipe:
        validate_framing(recipe["framing"], recipe.get("maxDimension", 4000))
    if "maskRefinement" in recipe:
        definition = V2_FIELDS["maskRefinement"]
        refinement = recipe["maskRefinement"]
        if "maskSha256" not in recipe:
            raise InvalidInput("maskRefinement requires a digest-bound external mask.")
        if not validate_fields(refinement, definition["properties"]):
            raise InvalidInput("maskRefinement accepts threshold, offset and feather.")
        for field, value in refinement.items():
            limits = definition["properties"][field]
            if not between(
                value,
                limits["minimum"],
                limits["maximum"],
                integer=limits["type"] == "integer",
            ):
                raise InvalidInput(
                    f"maskRefinement {field} lies outside the accepted range."
                )
    if "maskCorrections" in recipe:
        validate_corrections(recipe["maskCorrections"])


def recipe_digest(recipe):
    """Hash the validated JSON object with sorted keys and no insignificant whitespace."""
    encoded = json.dumps(
        recipe,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
        allow_nan=False,
    ).encode("ascii")
    return receipt(encoded)["sha256"]
