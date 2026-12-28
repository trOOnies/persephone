from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from persephone import __version__, api
from persephone.config import Settings
from persephone.openlibrary import OpenLibraryError
from persephone.web import create_app


def test_health_and_config(client):
    assert client.get("/api/health").json() == {"status": "ok"}
    assert client.get("/api/config").json() == {
        "version": __version__,
        "default_owner": "Me",
        "openlibrary": True,
        "currency": "$",
    }


def test_frontend_is_served(client):
    index = client.get("/")
    assert index.status_code == 200
    assert "text/html" in index.headers["content-type"]
    assert "Persephone" in index.text
    for asset in ("/static/app.js", "/static/app.css", "/static/favicon.svg", "/favicon.ico"):
        assert client.get(asset).status_code == 200, asset


def test_frontend_is_revalidated_on_every_load(client):
    for path in ("/", "/static/app.js", "/static/app.css"):
        assert client.get(path).headers["cache-control"] == "no-cache", path
    assert "cache-control" not in client.get("/api/health").headers


def test_openapi_schema(client):
    paths = client.get("/openapi.json").json()["paths"]
    assert "/api/books" in paths
    assert "/api/books/{book_id}/copies" in paths


def test_facets(client, add_book):
    add_book("A", authors=["Ovid", "Homer"], tags=["poetry", "myth"])
    add_book("B", authors=["Homer"], tags=["myth"])
    no_details = {
        "gender": None,
        "origin": None,
        "languages": [],
        "year_born": None,
        "year_deceased": None,
        "description": None,
        "photo": None,
        "age": None,
    }
    authors = client.get("/api/authors").json()
    for author in authors:
        del author["id"]
    assert authors == [
        {"name": "Homer", "count": 2, "genres": ["myth", "poetry"], **no_details},
        {"name": "Ovid", "count": 1, "genres": ["myth", "poetry"], **no_details},
    ]
    assert client.get("/api/tags").json() == [
        {"name": "myth", "count": 2},
        {"name": "poetry", "count": 1},
    ]


def test_book_facets(client, add_book):
    def facets(**filters):
        found = client.get("/api/books/facets", params=filters).json()
        return {kind: {i["name"]: i["count"] for i in items} for kind, items in found.items()}

    assert facets() == {"owners": {}, "languages": {}, "tags": {}}
    add_book(
        "A", language="english", tags=["myth"], copies=[{"owner": "Álvaro"}, {"owner": "Álvaro"}]
    )
    add_book("B", language="English", tags=["myth", "poetry"], status="read", copies=[{}])
    add_book("C", language="Čeština", tags=["Épica"], favorite=True)
    add_book("D")
    everything = facets()
    assert everything == {
        "owners": {"Me": 1, "Álvaro": 1},  # books, not copies
        "languages": {"English": 2, "Čeština": 1},  # any case
        "tags": {"myth": 2, "poetry": 1, "Épica": 1},
    }
    # Each choice lists as many books as it says, accents included.
    for kind, choices in everything.items():
        for name, count in choices.items():
            books = client.get("/api/books", params={kind.removesuffix("s"): name}).json()
            assert books["total"] == count, name

    assert facets(status="read") == {
        "owners": {"Me": 1},
        "languages": {"English": 1},
        "tags": {"myth": 1, "poetry": 1},
    }
    # A menu does not narrow itself, only the others.
    assert facets(language="Čeština") == {
        "owners": {},
        "languages": {"English": 2, "Čeština": 1},
        "tags": {"Épica": 1},
    }
    assert facets(q="nothing-like-this") == {"owners": {}, "languages": {}, "tags": {}}


def test_authors_and_tags_are_shared_case_insensitively(client, add_book):
    add_book("A", authors=["Homer"], tags=["Myth"])
    book = add_book("B", authors=["HOMER"], tags=["myth"])
    assert book["authors"] == ["Homer"]
    assert book["tags"] == ["Myth"]


def test_stats(client, add_book):
    empty = client.get("/api/stats").json()
    assert empty["total_books"] == 0
    assert empty["average_rating"] is None
    assert empty["by_status"] == {"to_read": 0, "reading": 0, "read": 0, "abandoned": 0}

    add_book(
        "A",
        authors=["Ovid"],
        status="read",
        rating=5,
        pages=700,
        favorite=True,
        finished_on="2024-03-01",
        tags=["myth"],
        copies=[{"format": "hardcover"}, {"owner": "Demeter", "lent_to": "Hecate"}],
    )
    add_book(
        "B",
        authors=["Ovid"],
        status="read",
        rating=4,
        pages=300,
        finished_on="2025-01-01",
        copies=[{"owner": "Me"}],
    )
    add_book("C", status="read", rating=4.5, pages=100, copies=[{"owner": "Me"}])
    add_book("D", pages=999, wanted=True)

    stats = client.get("/api/stats").json()
    assert stats["total_books"] == 4
    assert stats["owned_books"] == 3
    assert stats["total_copies"] == 4
    assert stats["favorites"] == 1
    assert stats["wanted_books"] == 1
    assert stats["rated"] == 3
    assert stats["average_rating"] == 4.5
    assert stats["pages_read"] == 1100
    assert stats["by_status"]["read"] == 3
    assert stats["by_status"]["to_read"] == 0  # "D" has no status, which is not counted
    assert stats["rating_distribution"]["5"] == 1
    assert stats["rating_distribution"]["4.5"] == 1
    assert stats["rating_distribution"]["0.5"] == 0
    assert len(stats["rating_distribution"]) == 10
    assert stats["read_per_year"] == [{"year": 2024, "count": 1}, {"year": 2025, "count": 1}]
    assert stats["copies_by_owner"] == [
        {"name": "Demeter", "count": 1},
        {"name": "Me", "count": 3},
    ]
    assert stats["copies_by_format"]["physical"] == 4
    assert stats["copies_by_format"]["epub"] == 0
    assert stats["lent_out"] == 1
    assert stats["top_authors"] == [{"name": "Ovid", "count": 2}]
    assert stats["top_tags"] == [{"name": "myth", "count": 1}]


OPEN_LIBRARY_RECORD = {
    "ISBN:9780441172719": {
        "title": "Dune",
        "authors": [{"name": "Frank Herbert"}],
        "publishers": [{"name": "Ace"}],
        "publish_date": "1990",
        "number_of_pages": 535,
        "cover": {"medium": "https://covers.openlibrary.org/b/id/1-M.jpg"},
    }
}


def test_isbn_lookup(app, client):
    calls = []

    def fake_fetch(url):
        calls.append(url)
        return OPEN_LIBRARY_RECORD

    app.state.openlibrary_fetch = fake_fetch
    response = client.get("/api/lookup/isbn/0-441-17271-7")
    assert response.status_code == 200, response.text
    found = response.json()
    assert found["title"] == "Dune"
    assert found["authors"] == ["Frank Herbert"]
    assert found["isbn"] == "9780441172719"
    assert found["publisher"] == "Ace"
    assert found["published_year"] == 1990
    assert found["pages"] == 535
    assert found["cover_url"].endswith("1-M.jpg")
    assert "ISBN%3A9780441172719" in calls[0]


@pytest.mark.parametrize(
    ("fetch_result", "status"),
    [({}, 404), (OpenLibraryError("down"), 502), ([], 502)],
)
def test_isbn_lookup_failures(app, client, fetch_result, status):
    def fake_fetch(url):
        if isinstance(fetch_result, Exception):
            raise fetch_result
        return fetch_result

    app.state.openlibrary_fetch = fake_fetch
    assert client.get("/api/lookup/isbn/9780441172719").status_code == status


def test_isbn_lookup_rejects_bad_isbn(client):
    assert client.get("/api/lookup/isbn/12345").status_code == 422


def test_isbn_lookup_can_be_disabled(db_path):
    settings = Settings(database_url=f"sqlite:///{db_path}", default_owner="Me", openlibrary=False)
    with TestClient(create_app(settings), base_url="http://127.0.0.1") as client:
        assert client.get("/api/lookup/isbn/9780441172719").status_code == 403
        assert client.get("/api/config").json()["openlibrary"] is False


def test_export_and_import_endpoints(client, add_book):
    add_book("Circe", authors=["Madeline Miller"], rating=4.5, copies=[{"owner": "Demeter"}, {}])

    response = client.get("/api/export")
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    payload = response.json()
    assert payload["format"] == "persephone-export"
    assert len(payload["books"][0]["copies"]) == 2

    only_demeter = client.get("/api/export", params={"owner": "Demeter"}).json()
    assert only_demeter["owner"] == "Demeter"
    assert [c["owner"] for c in only_demeter["books"][0]["copies"]] == ["Demeter"]

    payload["books"][0]["rating"] = 2
    payload["books"].append({"title": "New one"})
    payload["books"].append({"title": ""})
    summary = client.post("/api/import", json=payload).json()
    assert summary["created"] == 1
    assert summary["updated"] == 1
    assert len(summary["errors"]) == 1
    books = client.get("/api/books").json()["items"]
    assert {b["title"]: b["rating"] for b in books} == {"Circe": 2, "New one": None}


def test_import_endpoint_rejects_foreign_json(client):
    response = client.post("/api/import", json={"hello": "world"})
    assert response.status_code == 422
    assert "Persephone export" in response.json()["detail"]


def test_publishers_facet(client, add_book):
    add_book("A", publisher="Ace")
    add_book("B", publisher="ace")
    add_book("C", publisher="Tor")
    assert client.get("/api/publishers").json() == [
        {"name": "Ace", "count": 2, "origin": None, "year_created": None, "year_closed": None},
        {"name": "Tor", "count": 1, "origin": None, "year_created": None, "year_closed": None},
    ]


def test_shutdown_stops_the_server_after_answering(app, client):
    calls = []
    app.state.shutdown = lambda: calls.append("stop")
    response = client.post("/api/shutdown")
    assert (response.status_code, response.json()) == (202, {"status": "stopping"})
    assert calls == ["stop"]


def test_stop_server_signals_itself_or_the_reloader(monkeypatch):
    import os
    import signal

    sent = []
    monkeypatch.setattr(os, "kill", lambda pid, sig: sent.append((pid, sig)))
    monkeypatch.delenv(api.SUPERVISOR_PID_ENV, raising=False)
    api.stop_server()
    monkeypatch.setenv(api.SUPERVISOR_PID_ENV, "4242")
    api.stop_server()
    assert sent == [(os.getpid(), signal.SIGINT), (4242, signal.SIGINT)]


# ----------------------------------------------------------- other websites --


@pytest.mark.parametrize("site", ["cross-site", "same-site"])
def test_other_sites_cannot_change_anything(app, client, add_book, site):
    calls = []
    app.state.shutdown = lambda: calls.append("stop")
    book = add_book("Circe")
    headers = {"Sec-Fetch-Site": site}
    assert client.post("/api/shutdown", headers=headers).status_code == 403
    assert client.delete(f"/api/books/{book['id']}", headers=headers).status_code == 403
    assert calls == []
    # Nor show what is here, like an image or a script would.
    image = {**headers, "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image"}
    assert client.get("/static/favicon.svg", headers=image).status_code == 403
    assert client.get(f"/api/books/{book['id']}", headers=headers).status_code == 403
    # Links from other sites still open, but not in a frame.
    link = {**headers, "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document"}
    assert client.get("/", headers=link).status_code == 200
    assert client.get("/", headers={**link, "Sec-Fetch-Dest": "iframe"}).status_code == 403
    assert client.post("/api/shutdown", headers=link).status_code == 403
    assert calls == []


@pytest.mark.parametrize("site", ["same-origin", "none"])
def test_the_app_itself_can_change_things(client, site):
    response = client.post("/api/books", json={"title": "A"}, headers={"Sec-Fetch-Site": site})
    assert response.status_code == 201


@pytest.mark.parametrize(
    "origin", ["https://evil.example", "http://localhost:9000", "null", "http://[::1"]
)
def test_changes_without_sec_fetch_need_its_own_origin(app, client, origin):
    """Browsers leave Sec-Fetch-Site out at an address that isn't this computer's (--host)."""
    calls = []
    app.state.shutdown = lambda: calls.append("stop")
    headers = {"Host": "localhost:8000", "Origin": origin}
    assert client.post("/api/shutdown", headers=headers).status_code == 403
    assert client.post("/api/books", json={"title": "A"}, headers=headers).status_code == 403
    assert calls == []
    assert client.get("/", headers=headers).status_code == 200
    own = {"Host": "localhost:8000", "Origin": "http://localhost:8000"}
    assert client.post("/api/books", json={"title": "A"}, headers=own).status_code == 201


def test_only_local_host_names_are_answered(settings, client):
    for host in ("localhost:8000", "127.0.0.1:8000", "[::1]:8000"):
        assert client.get("/api/health", headers={"Host": host}).status_code == 200
    assert client.get("/api/health", headers={"Host": "evil.example"}).status_code == 400
    anywhere = create_app(replace(settings, allowed_hosts=("*",)))
    with TestClient(anywhere, base_url="http://my-server") as open_client:
        assert open_client.get("/api/health").status_code == 200


@pytest.mark.parametrize("path", ["/", "/api/health", "/static/app.js", "/docs", "/nope"])
@pytest.mark.parametrize("host", ["localhost:8000", "evil.example"])
def test_no_other_site_can_frame_it(client, path, host):
    headers = client.get(path, headers={"Host": host}).headers
    assert headers["X-Frame-Options"] == "DENY"
    assert headers["Content-Security-Policy"] == "frame-ancestors 'none'"


def test_scripts_are_served_as_javascript(client):
    content_type = client.get("/static/app.js").headers["content-type"]
    assert content_type.startswith("text/javascript")


# --------------------------------------------------------------- CSV upload --


def upload(client, data, name="books.csv"):
    return client.post("/api/import/file", params={"name": name}, content=data)


def test_upload_a_goodreads_export(client, add_book):
    add_book("Circe", authors=["Madeline Miller"], rating=2)
    data = (
        "Book Id,Title,Author,My Rating,Exclusive Shelf,Bookshelves,Owned Copies\n"
        "1,Circe,Madeline Miller,5,read,,0\n"
        '2,"Dune (Dune Chronicles, #1)",Frank Herbert,4,read,sci-fi,1\n'
    )
    response = upload(client, data.encode(), "goodreads_library_export.CSV")
    assert response.status_code == 200, response.text
    assert response.json()["created"] == 1
    books = {b["title"]: b for b in client.get("/api/books").json()["items"]}
    assert books["Circe"]["rating"] == 2  # edits made in the app are kept
    assert books["Dune"]["series"] == "Dune Chronicles"


def test_upload_a_csv_saved_by_excel_on_windows(client):
    response = upload(client, "Título;Autor\nCien años;García Márquez\n".encode("cp1252"))
    assert response.json()["created"] == 1
    book = client.get("/api/books").json()["items"][0]
    assert book["title"] == "Cien años"


@pytest.mark.parametrize(
    ("name", "data", "message"),
    [
        ("books.json", b"[]", "Only .csv"),
        ("books.csv", b"title\n\x81\xff\n", "not a valid CSV"),
    ],
)
def test_upload_rejects_other_files(client, name, data, message):
    response = upload(client, data, name)
    assert response.status_code == 422
    assert message in response.json()["detail"]


def test_upload_rejects_huge_files(client, monkeypatch):
    monkeypatch.setattr(api, "MAX_IMPORT_BYTES", 10)
    assert upload(client, b"title\n" + b"A" * 20).status_code == 413
