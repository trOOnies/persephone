from __future__ import annotations


def add(client, book, **data):
    return client.post(f"/api/books/{book['id']}/characters", json=data)


def names(client, book):
    return [c["name"] for c in client.get(f"/api/books/{book['id']}").json()["characters"]]


def test_a_character_in_several_books(client, add_book):
    first, second = add_book("A Study in Scarlet"), add_book("The Sign of the Four")
    response = add(client, first, name="  Sherlock   Holmes ", description="Consulting detective")
    assert response.status_code == 201
    holmes = response.json()
    assert holmes["name"] == "Sherlock Holmes"
    assert holmes["books"] == [{"id": first["id"], "title": "A Study in Scarlet"}]

    holmes = add(client, second, character_id=holmes["id"]).json()
    assert [b["title"] for b in holmes["books"]] == ["A Study in Scarlet", "The Sign of the Four"]
    assert names(client, first) == names(client, second) == ["Sherlock Holmes"]
    assert len(client.get("/api/characters").json()) == 1

    # One character: changed everywhere at once.
    url = f"/api/characters/{holmes['id']}"
    assert client.patch(url, json={"name": "Holmes"}).json()["name"] == "Holmes"
    assert names(client, second) == ["Holmes"]
    assert client.get(url).json()["description"] == "Consulting detective"


def test_characters_are_listed_by_name(client, add_book):
    book = add_book()
    for name in ("Watson", "adler", "Moriarty"):
        add(client, book, name=name)
    assert names(client, book) == ["adler", "Moriarty", "Watson"]


def test_different_characters_can_share_a_name(client, add_book):
    one, other = add_book("One"), add_book("Other")
    assert (
        add(client, one, name="John").json()["id"] != add(client, other, name="John").json()["id"]
    )
    # But not in the same book.
    assert add(client, one, name="john").status_code == 409
    johns = [c for c in client.get("/api/characters").json() if c["books"][0]["title"] == "Other"]
    assert add(client, one, character_id=johns[0]["id"]).status_code == 409
    ann = add(client, one, name="Ann").json()
    assert client.patch(f"/api/characters/{ann['id']}", json={"name": "John"}).status_code == 409
    assert client.patch(f"/api/characters/{ann['id']}", json={"name": "ANN"}).status_code == 200


def test_characters_go_with_their_last_book(client, add_book):
    first, second = add_book("One"), add_book("Two")
    character = add(client, first, name="Ann").json()
    add(client, second, character_id=character["id"])
    url = f"/api/books/{first['id']}/characters/{character['id']}"
    assert client.delete(url).status_code == 204
    assert client.delete(url).status_code == 404
    assert names(client, first) == []
    assert names(client, second) == ["Ann"]
    client.delete(f"/api/books/{second['id']}")
    assert client.get(f"/api/characters/{character['id']}").status_code == 404


def test_character_errors(client, add_book):
    book = add_book()
    assert add(client, book).status_code == 422
    assert add(client, book, name="  ").status_code == 422
    assert add(client, book, character_id=99).status_code == 404
    assert add(client, {"id": 99}, name="Ann").status_code == 404
    ann = add(client, book, name="Ann").json()
    for name in (None, ""):
        assert client.patch(f"/api/characters/{ann['id']}", json={"name": name}).status_code == 422
