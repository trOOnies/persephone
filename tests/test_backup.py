"""The backup of each day, written when Persephone closes."""

from __future__ import annotations

import dataclasses
import logging
import sqlite3
import zipfile
from contextlib import closing
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from persephone import backup, web
from persephone.config import sqlite_url
from persephone.web import create_app

LOCAL = "http://127.0.0.1"


@pytest.fixture
def folder(db_path):
    return db_path.parent / "backups"


def test_unzipping_the_backup_of_the_day_goes_back_to_it(settings, folder, tmp_path):
    with TestClient(create_app(settings), base_url=LOCAL) as client:
        client.post("/api/books", json={"title": "Circe", "authors": ["Madeline Miller"]})
        (settings.covers_dir / "circe.jpg").write_bytes(b"a cover")
        (settings.photos_dir / "miller.png").write_bytes(b"a photo")
        assert not folder.exists()  # only on closing

    [zipped] = folder.iterdir()
    assert zipped.name == f"persephone-{date.today()}.zip"
    restored = tmp_path / "another"
    with zipfile.ZipFile(zipped) as archive:
        assert archive.testzip() is None
        assert set(archive.namelist()) == {"library.db", "covers/circe.jpg", "photos/miller.png"}
        archive.extractall(restored)
    with closing(sqlite3.connect(restored / "library.db")) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    again = dataclasses.replace(settings, database_url=sqlite_url(restored / "library.db"))
    with TestClient(create_app(again), base_url=LOCAL) as client:
        [book] = client.get("/api/books").json()["items"]
        assert book["title"] == "Circe"
        assert client.get("/covers/circe.jpg").content == b"a cover"


def test_only_the_latest_days_are_kept(settings, folder):
    create_app(settings)
    folder.mkdir()
    (folder / "persephone-mine.zip").write_text("not one of its own")
    first = date(2026, 1, 30)
    for n in range(5):
        backup.daily_backup(settings, first + timedelta(days=n), keep=3)
    assert sorted(f.name for f in folder.iterdir()) == [
        "persephone-2026-02-01.zip",
        "persephone-2026-02-02.zip",
        "persephone-2026-02-03.zip",
        "persephone-mine.zip",
    ]


def test_a_backup_that_fails_only_logs_it(settings, folder, monkeypatch, caplog):
    def full(settings, day):
        raise OSError("No space left on device")

    monkeypatch.setattr(web, "daily_backup", full)
    with caplog.at_level(logging.ERROR), TestClient(create_app(settings), base_url=LOCAL):
        pass
    assert "couldn't write today's backup" in caplog.text


def test_a_database_that_is_not_a_file_has_none(settings, tmp_path):
    for url in ("sqlite://", sqlite_url(tmp_path / "nothing-yet.db")):
        elsewhere = dataclasses.replace(settings, database_url=url)
        assert backup.daily_backup(elsewhere, date.today()) is None
