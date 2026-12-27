"""Backups of what isn't in the books: shelves, carts and author photos."""

from __future__ import annotations

import base64
import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from persephone import userdata
from persephone.config import Settings, sqlite_url
from persephone.db import open_database, session_scope
from persephone.models import Author, Book, Cart
from persephone.web import create_app
from test_api_authors import png


@pytest.fixture
def other(tmp_path):
    """Another, empty library, as on a new computer."""
    folder = tmp_path / "other"
    folder.mkdir()
    settings = Settings(sqlite_url(folder / "library.db"), "Me", openlibrary=False)
    with TestClient(create_app(settings), base_url="http://127.0.0.1") as client:
        yield client


def shelve(client, shelf: dict, *copies: int) -> None:
    response = client.post(f"/api/shelves/{shelf['id']}/copies", json={"copy_ids": list(copies)})
    assert response.status_code == 200, response.text


def arrangement(client) -> list:
    return [
        (case["name"], [[b["title"] for b in shelf["books"]] for shelf in case["shelves"]])
        for case in client.get("/api/bookcases").json()
    ]


def restore(client, payload) -> dict:
    response = client.post("/api/import", json=payload)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def shelved(client, add_book) -> dict[str, int]:
    """Two libraries with three books on their shelves, and one off them: the copies' ids."""
    ids = {
        title: add_book(title, copies=[{"format": "ebook"}, {}])["copies"][1]["id"]
        for title in ("Iliad", "Odyssey", "Aeneid", "Loose")
    }
    client.post("/api/bookcases", json={"name": "Hall", "shelves": 2})
    [hall, study] = client.post("/api/bookcases", json={"name": "Study", "shelves": 1}).json()
    shelve(client, hall["shelves"][1], ids["Odyssey"], ids["Iliad"])
    shelve(client, study["shelves"][0], ids["Aeneid"])
    return ids


ARRANGED = [("Hall", [[], ["Odyssey", "Iliad"]]), ("Study", [["Aeneid"]])]


def test_shelves_come_back(client, other, shelved):
    payload = client.get("/api/export").json()
    summary = restore(other, payload)
    assert (summary["created"], summary["errors"]) == (4 + 2, [])
    assert arrangement(other) == arrangement(client) == ARRANGED
    assert other.get("/api/export").json()["bookcases"] == payload["bookcases"]
    again = restore(other, payload)
    assert (again["created"], again["updated"], again["unchanged"]) == (0, 0, 6)
    assert arrangement(other) == ARRANGED


def test_restoring_puts_the_copies_back_where_they_were(client, add_book, shelved):
    payload = client.get("/api/export").json()
    hall = client.get("/api/bookcases").json()[0]
    new = add_book("Theogony", copies=[{}])["copies"][0]["id"]
    # Everything ends up on the lower shelf of a renamed library, with a book the file lacks
    client.patch(f"/api/bookcases/{hall['id']}", json={"name": "Attic"})
    shelve(client, hall["shelves"][1], new, shelved["Loose"], shelved["Aeneid"])
    summary = restore(client, payload)
    assert (summary["created"], summary["updated"], summary["errors"]) == (0, 2, [])
    assert arrangement(client) == [
        ("Hall", [[], ["Odyssey", "Iliad", "Theogony", "Loose"]]),
        ("Study", [["Aeneid"]]),
    ]
    assert restore(client, payload)["updated"] == 0


def test_shelves_only_fill_gaps_unless_overwriting(client, session, shelved):
    payload = client.get("/api/export").json()
    study = client.get("/api/bookcases").json()[1]
    shelve(client, study["shelves"][0], shelved["Iliad"])
    assert client.delete(f"/api/copies/{shelved['Odyssey']}/shelf").status_code == 200
    assert arrangement(client) == [("Hall", [[], []]), ("Study", [["Aeneid", "Iliad"]])]
    userdata.import_data(session, payload, default_owner="Me", overwrite_personal=False)
    session.commit()
    assert arrangement(client) == [("Hall", [[], ["Odyssey"]]), ("Study", [["Aeneid", "Iliad"]])]


def test_too_many_libraries_are_reported(client, other, shelved):
    payload = client.get("/api/export").json()
    for number in range(9):
        other.post("/api/bookcases", json={"name": f"Mine {number}"})
    summary = restore(other, payload)
    assert len(summary["errors"]) == 1 and "Study" in summary["errors"][0]
    assert ("Hall", ARRANGED[0][1]) in arrangement(other)


def fill_cart(client, *items: tuple[dict, float, float]) -> dict:
    for book, price, discount in items:
        body = {"book_id": book["id"], "price": price, "discount": discount}
        cart = client.post("/api/carts/active/items", json=body)
        assert cart.status_code == 201, cart.text
    return cart.json()


def carts(client) -> list[tuple]:
    active = client.get("/api/carts/active").json()
    return [
        (c["id"], c["status"], [i["title"] for i in c["items"]], c["total"], c["updated_at"])
        for c in [*([active] if active else []), *client.get("/api/carts").json()]
    ]


@pytest.fixture
def shopped(client, add_book) -> list[dict]:
    """A bought cart, a saved one and the active one."""
    books = [add_book(title) for title in ("Circe", "Emma", "Dune")]
    bought = fill_cart(client, (books[0], 20, 5))
    client.patch(f"/api/carts/{bought['id']}", json={"shipping": 4.5})
    assert client.post(f"/api/carts/{bought['id']}/buy").status_code == 200
    saved = fill_cart(client, (books[1], 12.99, 0), (books[2], 9, 1))
    assert client.post(f"/api/carts/{saved['id']}/save").status_code == 200
    fill_cart(client, (books[2], 10, 0))
    return books


def test_carts_come_back(client, other, shopped):
    payload = client.get("/api/export").json()
    summary = restore(other, payload)
    assert (summary["created"], summary["errors"]) == (3 + 3, [])
    assert carts(other) == carts(client)
    assert [c[1] for c in carts(other)] == ["open", "saved", "bought"]
    assert other.get("/api/export").json()["carts"] == payload["carts"]
    owned = {b["title"]: bool(b["copies"]) for b in other.get("/api/export").json()["books"]}
    assert owned == {"Circe": True, "Emma": False, "Dune": False}
    assert restore(other, payload)["unchanged"] == 6
    assert carts(other) == carts(client)


def test_only_a_newer_cart_replaces_one(client, other, shopped):
    old = client.get("/api/export").json()
    restore(other, old)
    active = client.get("/api/carts/active").json()
    client.patch(f"/api/carts/{active['id']}", json={"shipping": 3})
    client.post("/api/carts/active/items", json={"book_id": shopped[0]["id"], "price": 1})
    now = carts(client)
    restore(client, old)  # an older backup takes nothing away
    assert carts(client) == now
    summary = restore(other, client.get("/api/export").json())
    assert (summary["updated"], summary["errors"]) == (1, [])
    assert carts(other) == now


def test_your_active_cart_is_kept(client, other, shopped):
    payload = client.get("/api/export").json()
    mine = other.post("/api/books", json={"title": "Mine"}).json()
    cart = fill_cart(other, (mine, 5, 0))
    summary = restore(other, payload)
    assert len(summary["errors"]) == 1 and "active cart" in summary["errors"][0]
    [active, *history] = carts(other)
    assert active[2] == ["Mine"]
    # Number 1 is taken by yours, so the file's carts get others, in the same order
    assert [c[:3] for c in history] == [(3, "saved", ["Emma", "Dune"]), (2, "bought", ["Circe"])]
    assert other.delete(f"/api/carts/{cart['id']}").status_code == 204
    assert restore(other, payload)["created"] == 1
    assert carts(other)[0][1:3] == ("open", ["Dune"])


def test_an_empty_active_cart_makes_room(client, other, shopped):
    payload = client.get("/api/export").json()
    mine = other.post("/api/books", json={"title": "Mine"}).json()
    cart = fill_cart(other, (mine, 5, 0))
    assert other.delete(f"/api/cart-items/{cart['items'][0]['id']}").json()["items"] == []
    assert restore(other, payload)["errors"] == []
    assert carts(other)[0][1:3] == ("open", ["Dune"])


def test_photos_come_back(client, other, add_book):
    book = add_book("Circe", authors=["Émile Zola", "Nobody"])
    author = book["author_ids"][0]
    assert client.put(f"/api/authors/{author}/photo", content=png(64, 64)).status_code == 200
    payload = client.get("/api/export").json()
    [record] = payload["authors"]  # the one without photo or details is left out
    assert base64.b64decode(record["photo"]) == png(64, 64)

    assert restore(other, payload)["errors"] == []
    url = next(a["photo"] for a in other.get("/api/authors").json() if a["photo"])
    assert other.get(url).content == png(64, 64)
    assert other.get("/api/export").json()["authors"] == payload["authors"]


def test_photos_replace_the_ones_there_only_when_overwriting(client, session, settings, add_book):
    author = add_book("Circe", authors=["Madeline Miller"])["author_ids"][0]
    client.put(f"/api/authors/{author}/photo", content=png(64, 64))
    payload = client.get("/api/export").json()
    client.put(f"/api/authors/{author}/photo", content=png(80, 80))
    folder = settings.photos_dir

    def stored(overwrite: bool) -> bytes:
        userdata.import_data(
            session,
            payload,
            default_owner="Me",
            overwrite_personal=overwrite,
            photos_dir=folder,
        )
        return (folder / session.scalar(select(Author.photo_file))).read_bytes()

    assert stored(overwrite=False) == png(80, 80)
    assert stored(overwrite=True) == png(64, 64)
    # The other file stays until the next start, in case the import is undone
    assert len(list(folder.iterdir())) == 2


@pytest.mark.parametrize("photo", ["not base64!", 7, base64.b64encode(b"text").decode(), "é"])
def test_a_bad_photo_is_reported_and_the_rest_restored(client, photo):
    payload = {
        "format": userdata.FORMAT_NAME,
        "version": 1,
        "books": [{"title": "Circe", "authors": ["Madeline Miller"]}],
        "authors": [{"name": "Madeline Miller", "gender": "female", "photo": photo}],
    }
    summary = restore(client, payload)
    assert summary["created"] == 1
    assert len(summary["errors"]) == 1 and "Madeline Miller" in summary["errors"][0]
    assert client.get("/api/authors").json()[0]["photo"] is None


def test_a_missing_photo_file_is_left_out(client, settings, add_book):
    author = add_book("Circe", authors=["Madeline Miller"])["author_ids"][0]
    client.put(f"/api/authors/{author}/photo", content=png(64, 64))
    for path in settings.photos_dir.iterdir():
        path.unlink()
    assert client.get("/api/export").json()["authors"] == []


def test_one_persons_copies_come_without_shelves_or_carts(client, shelved, shopped):
    payload = client.get("/api/export", params={"owner": "Me"}).json()
    assert not {"bookcases", "carts", "stories"} & payload.keys()


def test_backups_from_before_and_damaged_ones(client, shelved, shopped):
    payload = client.get("/api/export").json()
    before = arrangement(client), carts(client)
    old = {k: v for k, v in payload.items() if k not in ("bookcases", "carts")}
    assert restore(client, old)["errors"] == []
    assert (arrangement(client), carts(client)) == before

    payload["bookcases"][0]["shelves"][0] = [[99, 0], [0, 0]]  # no such book; an e-book
    payload["bookcases"][1]["shelves"] = []
    payload["carts"][0]["items"][0]["discount_cents"] = 999_999
    errors = restore(client, payload)["errors"]
    assert [e.split(":")[0] for e in errors] == ["library #2", "cart #1"]
    assert (arrangement(client), carts(client)) == before


def test_a_book_that_fails_is_missing_from_its_cart(other, client, shopped):
    payload = client.get("/api/export").json()
    payload["books"][1]["rating"] = 99  # Emma
    errors = restore(other, payload)["errors"]
    assert len(errors) == 2 and "1 of its books" in errors[1]
    assert [c[2] for c in carts(other)] == [["Dune"], ["Dune"], ["Circe"]]


def test_the_command_line_backs_them_up_too(client, shelved, shopped, db_path, tmp_path, capsys):
    author = client.post("/api/books", json={"title": "X", "authors": ["Hesiod"]}).json()
    client.put(f"/api/authors/{author['author_ids'][0]}/photo", content=png(64, 64))
    file, new = tmp_path / "backup.json", tmp_path / "new" / "library.db"
    new.parent.mkdir()
    assert userdata.main(["--db", str(db_path), "export", "-o", str(file)]) == 0
    assert "photo" in json.loads(file.read_text("utf-8"))["authors"][0]
    assert userdata.main(["--db", str(new), "import", str(file)]) == 0
    assert "0 errors" in capsys.readouterr().out
    assert [p.read_bytes() for p in (new.parent / "photos").iterdir()] == [png(64, 64)]
    with session_scope(open_database(sqlite_url(new))) as fresh:
        assert len(fresh.scalars(select(Cart)).all()) == 3
        shelf_labels = {
            book.title: [copy.shelf_label for copy in book.copies]
            for book in fresh.scalars(select(Book)).unique()
        }
    assert shelf_labels["Iliad"] == [None, "Hall, shelf 2"]
