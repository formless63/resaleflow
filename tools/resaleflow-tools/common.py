"""Bounds and receipts shared by the offline operators."""

import hashlib
import os
import stat
import tempfile
from pathlib import Path

MIB = 1024 * 1024
MAX_INPUT = 24 * MIB
MAX_PIXELS = 24_000_000


class InvalidInput(ValueError):
    pass


class MissingTool(RuntimeError):
    pass


def read_file(path, limit=MAX_INPUT):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK), "rb") as handle:
        properties = os.fstat(handle.fileno())
        if not stat.S_ISREG(properties.st_mode) or properties.st_size > limit:
            raise InvalidInput(
                f"Input must be a regular file of at most {limit} bytes."
            )
        data = handle.read(limit + 1)
    if len(data) > limit:
        raise InvalidInput(f"Input exceeds {limit} bytes.")
    return data


def receipt(data):
    return {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}


def write_new(path, data):
    path = Path(path)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".derivative-") as handle:
        handle.write(data)
        handle.flush()
        try:
            os.link(handle.name, path)
        except FileExistsError:
            raise InvalidInput(
                "Output already exists. Choose a new derivative path."
            ) from None
