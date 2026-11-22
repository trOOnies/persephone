import datetime as dt
import struct
import zlib

import pytest

from persephone import photos
from persephone.models import Author


def png(width: int, height: int) -> bytes:
    """A tiny valid PNG header (enough for the size check) of the given size."""
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    chunk = b"IHDR" + ihdr
    return (
        b"\x89PNG\r\n\x1a\n"
        + struct.pack(">I", len(ihdr))
        + chunk
        + struct.pack(">I", zlib.crc32(chunk))
        + b"\0" * 64
    )


def jpeg(width: int, height: int) -> bytes:
    app0 = b"\xff\xe0" + struct.pack(">H", 16) + b"JFIF\0" + b"\0" * 9
    sof = b"\xff\xc0" + struct.pack(">HBHHB", 11, 8, height, width, 1) + b"\x01\x11\x00"
    return b"\xff\xd8" + app0 + sof + b"\0" * 64


def author_id(client, name: str) -> int:
    return next(a["id"] for a in client.get("/api/authors").json() if a["name"] == name)


def test_get_and_update_author(client, add_book):
    add_book("Ficciones", authors=["Jorge Luis Borges"], tags=["short stories", "fantasy"])
    add_book("El Aleph", authors=["Jorge Luis Borges"], tags=["short stories"])
    aid = author_id(client, "Jorge Luis Borges")

    response = client.patch(
        f"/api/authors/{aid}",
        json={
            "gender": "male",
            "origin": "Argentina",
            "languages": ["Spanish", "English", "spanish"],
            "year_born": 1899,
            "year_deceased": 1986,
            "description": "  Labyrinths, mirrors and tigers. ",
        },
    )
    assert response.status_code == 200, response.text
    author = response.json()
    assert author["languages"] == ["Spanish", "English"]
    assert author["description"] == "Labyrinths, mirrors and tigers."
    assert author["age"] == 87  # at death
    assert author["count"] == 2
    assert author["genres"] == ["short stories", "fantasy"]  # most used first
    assert client.get(f"/api/authors/{aid}").json() == author

    assert client.patch(f"/api/authors/{aid}", json={"year_deceased": 1800}).status_code == 422
    assert client.patch(f"/api/authors/{aid}", json={"name": None}).status_code == 422
    assert client.get("/api/authors/999").status_code == 404


def test_rename_author(client, add_book):
    add_book("Ficciones", authors=["J. L. Borges"])
    add_book("Circe", authors=["Madeline Miller"])
    aid = author_id(client, "J. L. Borges")

    renamed = client.patch(f"/api/authors/{aid}", json={"name": "Jorge Luis Borges"})
    assert renamed.json()["name"] == "Jorge Luis Borges"
    books = client.get("/api/books", params={"author": "Jorge Luis Borges"}).json()["items"]
    assert [b["title"] for b in books] == ["Ficciones"]

    taken = client.patch(f"/api/authors/{aid}", json={"name": "madeline miller"})
    assert taken.status_code == 409


def test_age_of_living_and_ancient_authors():
    this_year = dt.date.today().year
    assert Author(name="A", year_born=this_year - 40).age == 40
    assert Author(name="Ovid", year_born=-43, year_deceased=17).age == 59  # no year 0
    assert Author(name="Homer", year_born=-750).age is None  # surely not alive
    assert Author(name="Nobody").age is None


def test_square_photo_upload(client, add_book, settings):
    add_book("Circe", authors=["Madeline Miller"])
    aid = author_id(client, "Madeline Miller")

    first = client.put(
        f"/api/authors/{aid}/photo", content=png(400, 400), headers={"Content-Type": "image/png"}
    )
    assert first.status_code == 200, first.text
    url = first.json()["photo"]
    assert url.startswith("/photos/") and url.endswith(".png")
    served = client.get(url)
    assert served.status_code == 200
    assert "immutable" in served.headers["cache-control"]

    second = client.put(
        f"/api/authors/{aid}/photo", content=jpeg(300, 300), headers={"Content-Type": "image/jpeg"}
    )
    assert second.json()["photo"].endswith(".jpg")
    assert [p.name for p in settings.photos_dir.iterdir()] == [second.json()["photo"][8:]]

    gone = client.delete(f"/api/authors/{aid}/photo")
    assert gone.json()["photo"] is None
    assert not any(settings.photos_dir.iterdir())


@pytest.mark.parametrize(
    ("data", "message"),
    [
        (png(400, 300), "must be square, and this one is 400 x 300"),
        (jpeg(200, 201), "must be square"),
        (png(16, 16), "too small"),
        (b"<html>not an image</html>" * 10, "Not an image"),
    ],
)
def test_photo_must_be_a_square_image(client, add_book, data, message):
    add_book("Circe", authors=["Madeline Miller"])
    aid = author_id(client, "Madeline Miller")
    response = client.put(f"/api/authors/{aid}/photo", content=data)
    assert response.status_code == 422
    assert message in response.json()["detail"]
    assert client.get(f"/api/authors/{aid}").json()["photo"] is None


def test_image_size_reads_headers():
    assert photos.image_size(png(10, 20)) == (10, 20)
    assert photos.image_size(jpeg(640, 480)) == (640, 480)
    assert photos.image_size(b"GIF89a" + struct.pack("<HH", 7, 9)) == (7, 9)
    vp8x = b"RIFF\0\0\0\0WEBPVP8X" + b"\0" * 8 + (99).to_bytes(3, "little") * 2
    assert photos.image_size(vp8x) == (100, 100)
    assert photos.image_size(b"nothing") is None


def test_unused_photos_are_removed_on_start(settings, add_book, client):
    from persephone.web import create_app

    add_book("Circe", authors=["Madeline Miller"])
    aid = author_id(client, "Madeline Miller")
    client.put(f"/api/authors/{aid}/photo", content=png(64, 64))
    stray = settings.photos_dir / "99-old.png"
    stray.write_bytes(b"x")
    create_app(settings)
    assert not stray.exists()
    assert len(list(settings.photos_dir.iterdir())) == 1


def test_author_details_import_languages_as_text(add_book, session):
    from persephone import services
    from persephone.schemas import AuthorDetails

    add_book("Circe", authors=["Madeline Miller"])
    session.expire_all()
    assert services.merge_author_details(
        session, AuthorDetails(name="Madeline Miller", languages="English, Ancient Greek")
    )
    author = session.query(Author).one()
    assert author.languages == ["English", "Ancient Greek"]
    assert author.languages_text == "English; Ancient Greek"
