import pytest


@pytest.fixture
def copy_of(client, add_book):
    """Create a book with one copy of ``fmt`` and return the copy's id."""

    def _copy(title: str, fmt: str = "paperback") -> int:
        book = add_book(title)
        response = client.post(f"/api/books/{book['id']}/copies", json={"format": fmt})
        assert response.status_code == 201, response.text
        return response.json()["id"]

    return _copy


def spines(bookcase, shelf_index):
    return [b["title"] for b in bookcase["shelves"][shelf_index]["books"]]


def test_create_rename_and_delete_libraries(client):
    assert client.get("/api/bookcases").json() == []
    response = client.post("/api/bookcases", json={})
    assert response.status_code == 201, response.text
    [first] = response.json()
    assert first["name"] == "Library 1"
    assert [s["position"] for s in first["shelves"]] == [0, 1, 2]

    second = client.post("/api/bookcases", json={"name": "Hall", "shelves": 1}).json()[1]
    assert (second["name"], len(second["shelves"])) == ("Hall", 1)
    assert client.post("/api/bookcases", json={}).json()[2]["name"] == "Library 2"

    renamed = client.patch(f"/api/bookcases/{second['id']}", json={"name": "Study"}).json()
    assert [b["name"] for b in renamed] == ["Library 1", "Study", "Library 2"]

    response = client.delete(f"/api/bookcases/{first['id']}")
    assert [b["name"] for b in response.json()] == ["Study", "Library 2"]
    assert client.delete(f"/api/bookcases/{first['id']}").status_code == 404


def test_library_limits(client):
    assert client.post("/api/bookcases", json={"shelves": 0}).status_code == 422
    assert client.post("/api/bookcases", json={"shelves": 6}).status_code == 422
    for _ in range(10):
        assert client.post("/api/bookcases", json={"shelves": 5}).status_code == 201
    response = client.post("/api/bookcases", json={})
    assert response.status_code == 409
    assert "10" in response.json()["detail"]
    first = client.get("/api/bookcases").json()[0]["id"]
    assert client.patch(f"/api/bookcases/{first}", json={"shelves": 6}).status_code == 422


def test_place_move_and_unshelve(client, copy_of):
    iliad, odyssey, aeneid = copy_of("Iliad"), copy_of("Odyssey"), copy_of("Aeneid", "hardcover")
    ebook = copy_of("Theogony", "ebook")
    available = client.get("/api/shelves/available").json()
    assert [c["title"] for c in available] == ["Aeneid", "Iliad", "Odyssey"]  # no e-books

    [case] = client.post("/api/bookcases", json={"shelves": 2}).json()
    top, bottom = (s["id"] for s in case["shelves"])

    [case] = client.post(f"/api/shelves/{top}/copies", json={"copy_ids": [iliad, odyssey]}).json()
    assert spines(case, 0) == ["Iliad", "Odyssey"]
    [case] = client.post(
        f"/api/shelves/{top}/copies", json={"copy_ids": [aeneid], "position": 1}
    ).json()
    assert spines(case, 0) == ["Iliad", "Aeneid", "Odyssey"]
    assert client.get("/api/shelves/available").json() == []

    # Reorder on the same shelf, then move to another one.
    [case] = client.post(
        f"/api/shelves/{top}/copies", json={"copy_ids": [iliad], "position": 9}
    ).json()
    assert spines(case, 0) == ["Aeneid", "Odyssey", "Iliad"]
    [case] = client.post(f"/api/shelves/{bottom}/copies", json={"copy_ids": [odyssey]}).json()
    assert (spines(case, 0), spines(case, 1)) == (["Aeneid", "Iliad"], ["Odyssey"])

    book = client.get(f"/api/books/{case['shelves'][1]['books'][0]['book_id']}").json()
    assert book["copies"][0]["shelf_label"] == "Library 1, shelf 2"

    response = client.post(f"/api/shelves/{top}/copies", json={"copy_ids": [ebook]})
    assert response.status_code == 422
    assert client.post(f"/api/shelves/{top}/copies", json={"copy_ids": [999]}).status_code == 404
    assert client.post("/api/shelves/999/copies", json={"copy_ids": [iliad]}).status_code == 404

    [case] = client.delete(f"/api/copies/{iliad}/shelf").json()
    assert spines(case, 0) == ["Aeneid"]
    assert [c["title"] for c in client.get("/api/shelves/available").json()] == ["Iliad"]


def test_fewer_shelves_move_books_down_and_deleting_frees_them(client, copy_of):
    a, b, c = copy_of("A"), copy_of("B"), copy_of("C")
    [case] = client.post("/api/bookcases", json={"shelves": 3}).json()
    shelf_ids = [s["id"] for s in case["shelves"]]
    for shelf_id, copy_id in zip(shelf_ids, (a, b, c), strict=True):
        client.post(f"/api/shelves/{shelf_id}/copies", json={"copy_ids": [copy_id]})

    [case] = client.patch(f"/api/bookcases/{case['id']}", json={"shelves": 1}).json()
    assert len(case["shelves"]) == 1
    assert spines(case, 0) == ["A", "B", "C"]
    [case] = client.patch(f"/api/bookcases/{case['id']}", json={"shelves": 2}).json()
    assert (spines(case, 0), spines(case, 1)) == (["A", "B", "C"], [])

    assert client.delete(f"/api/bookcases/{case['id']}").json() == []
    assert len(client.get("/api/shelves/available").json()) == 3


def test_copies_leave_the_shelf_when_they_stop_being_physical(client, copy_of, add_book):
    copy_id = copy_of("Iliad")
    [case] = client.post("/api/bookcases", json={"shelves": 1}).json()
    shelf = case["shelves"][0]["id"]
    client.post(f"/api/shelves/{shelf}/copies", json={"copy_ids": [copy_id]})

    client.patch(f"/api/copies/{copy_id}", json={"format": "audiobook"})
    assert spines(client.get("/api/bookcases").json()[0], 0) == []

    client.patch(f"/api/copies/{copy_id}", json={"format": "hardcover"})
    client.post(f"/api/shelves/{shelf}/copies", json={"copy_ids": [copy_id]})
    assert client.delete(f"/api/copies/{copy_id}").status_code == 204
    assert spines(client.get("/api/bookcases").json()[0], 0) == []
