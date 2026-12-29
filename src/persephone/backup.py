"""Full backups: a zip of the whole library, covers and photos included. The Backup page downloads
one, and one a day is saved on closing.

Its files are at their place in the library's folder (``local/``), so unzipping one there, with
Persephone closed, goes back to it. The JSON export of the Backup page (``userdata``) is the one to
give away, or to bring into a library that already has books.
"""

from __future__ import annotations

import sqlite3
import tempfile
import zipfile
from contextlib import closing
from datetime import date
from pathlib import Path

from persephone.config import Settings

BACKUPS_FOLDER = "backups"
BACKUPS_KEPT = 14


def file_name(day: date) -> str:
    return f"persephone-{day.isoformat()}.zip"


def write_backup(settings: Settings, database: Path, target: Path) -> None:
    """Zip the database, the covers and the author photos into ``target``.

    SQLite's backup API takes a consistent copy of the database even while the app is writing.
    """
    with tempfile.TemporaryDirectory(prefix="persephone-backup-") as folder:
        snapshot = Path(folder) / database.name
        with (
            closing(sqlite3.connect(database)) as source,
            closing(sqlite3.connect(snapshot)) as copy,
        ):
            source.backup(copy)
        # Not strict: a zip can't hold dates before 1980, which some files have.
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, strict_timestamps=False) as archive:
            archive.write(snapshot, database.name)
            for images in (settings.covers_dir, settings.photos_dir):
                for path in sorted(images.rglob("*")):
                    if path.is_file():  # stored as it is: images are compressed already
                        name = (Path(images.name) / path.relative_to(images)).as_posix()
                        archive.write(path, name, zipfile.ZIP_STORED)


def daily_backup(settings: Settings, day: date, keep: int = BACKUPS_KEPT) -> Path | None:
    """Write the backup of ``day`` in ``backups/``, next to the database, and return its path;
    ``None`` when the database isn't a file.

    A later one of the same day replaces it, and only the ``keep`` latest stay. It is written
    under another name first, so a backup cut short never replaces a good one.
    """
    database = settings.database_file
    if database is None or not database.is_file():
        return None
    folder = database.parent / BACKUPS_FOLDER
    folder.mkdir(exist_ok=True)
    final = folder / file_name(day)
    partial = final.with_suffix(".partial")
    write_backup(settings, database, partial)
    partial.replace(final)
    for old in sorted(folder.glob("persephone-????-??-??.zip"))[:-keep]:
        old.unlink()
    return final
