"""Author photos: square images uploaded from the app, shown as circles.

Photos live in the photos folder (next to the database, e.g. ``local/photos/``)
as ``<author id>-<content hash>.<ext>``; ``Author.photo_file`` names the file.
Only square images are accepted, so the circle never crops a face. The size is
read from the image header, without decoding the image.
"""

from __future__ import annotations

import hashlib
import os
import struct
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from persephone.covers import image_type
from persephone.models import Author

MAX_BYTES = 8 * 1024 * 1024
MIN_SIDE = 32
URL_PREFIX = "/photos/"


class PhotoError(ValueError):
    """The upload is not a usable photo (not an image, not square, too big...)."""


def image_size(data: bytes) -> tuple[int, int] | None:
    """``(width, height)`` from a JPEG, PNG, GIF, WebP or AVIF header, if it can be read."""
    try:
        if data.startswith(b"\x89PNG\r\n\x1a\n"):
            return struct.unpack(">II", data[16:24])
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", data[6:10])
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            return _webp_size(data)
        if data.startswith(b"\xff\xd8"):
            return _jpeg_size(data)
        if data[4:12] in (b"ftypavif", b"ftypavis"):
            at = data.find(b"ispe")
            return struct.unpack(">II", data[at + 8 : at + 16]) if at > 0 else None
    except struct.error:
        return None
    return None


def _webp_size(data: bytes) -> tuple[int, int] | None:
    chunk = data[12:16]
    if chunk == b"VP8 ":
        width, height = struct.unpack("<HH", data[26:30])
        return width & 0x3FFF, height & 0x3FFF
    if chunk == b"VP8L":
        bits = int.from_bytes(data[21:25], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if chunk == b"VP8X":
        return int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
    return None


def _jpeg_size(data: bytes) -> tuple[int, int] | None:
    # Walk the segments to the first start-of-frame marker (SOF0-SOF15, not DHT/JPG/DAC).
    at = 2
    while at + 9 < len(data):
        if data[at] != 0xFF:
            return None
        marker = data[at + 1]
        if marker == 0xFF:  # fill byte
            at += 1
            continue
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            height, width = struct.unpack(">HH", data[at + 5 : at + 9])
            return width, height
        (length,) = struct.unpack(">H", data[at + 2 : at + 4])
        at += 2 + length
    return None


def check(data: bytes, content_type: str = "") -> str:
    """Validate an uploaded photo; return its file extension or raise :class:`PhotoError`."""
    if len(data) > MAX_BYTES:
        raise PhotoError(f"The photo is larger than {MAX_BYTES // (1024 * 1024)} MB")
    extension = image_type(content_type, data)
    size = image_size(data) if extension else None
    if size is None:
        raise PhotoError("Not an image Persephone can read: use a JPEG, PNG, WebP, GIF or AVIF")
    width, height = size
    if width != height:
        raise PhotoError(f"The photo must be square, and this one is {width} x {height} pixels")
    if width < MIN_SIDE:
        raise PhotoError(f"The photo is too small: at least {MIN_SIDE} x {MIN_SIDE} pixels")
    return extension


def store(author: Author, data: bytes, folder: Path, content_type: str = "") -> None:
    """Make ``data`` the author's photo, leaving the file of the old one until the next start
    (see ``remove_unused``): the change may still be undone, e.g. if an import fails."""
    extension = check(data, content_type)
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{author.id}-{hashlib.sha256(data).hexdigest()[:16]}{extension}"
    partial = folder / f".{name}.part"
    partial.write_bytes(data)
    os.replace(partial, folder / name)
    author.photo_file = name


def save(author: Author, data: bytes, folder: Path, content_type: str = "") -> None:
    """Store ``data`` as the author's photo, replacing the old one."""
    old = author.photo_file
    store(author, data, folder, content_type)
    if old and old != author.photo_file:
        (folder / old).unlink(missing_ok=True)


def remove(author: Author, folder: Path) -> None:
    if author.photo_file:
        (folder / author.photo_file).unlink(missing_ok=True)
    author.photo_file = None


def remove_unused(session: Session, folder: Path) -> None:
    """Delete photos no author uses any more (e.g. authors left without books)."""
    if not folder.is_dir():
        return
    used = set(session.scalars(select(Author.photo_file).where(Author.photo_file.is_not(None))))
    for path in folder.iterdir():
        if path.is_file() and path.name not in used:
            path.unlink()
