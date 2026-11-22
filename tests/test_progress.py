import datetime as dt

import pytest

from persephone.models import PageLog


@pytest.fixture
def owned_book(add_book):
    return add_book("Circe", pages=400, copies=[{"format": "epub"}])


def patch(client, book, **changes):
    response = client.patch(f"/api/books/{book['id']}", json=changes)
    assert response.status_code == 200, response.text
    return response.json()


def test_progress_starts_the_book(client, owned_book):
    book = patch(client, owned_book, pages_read=120)
    assert (book["pages_read"], book["status"]) == (120, "reading")
    assert book["started_on"] == dt.date.today().isoformat()
    assert book["finished_on"] is None


def test_reaching_the_last_page_marks_it_read(client, owned_book):
    patch(client, owned_book, pages_read=120, started_on="2026-01-02")
    book = patch(client, owned_book, pages_read=400)
    assert (book["pages_read"], book["status"]) == (400, "read")
    assert book["started_on"] == "2026-01-02"  # kept
    assert book["finished_on"] == dt.date.today().isoformat()


def test_more_than_the_pages_is_capped_and_marks_it_read(client, owned_book):
    book = patch(client, owned_book, pages_read=9999)
    assert (book["pages_read"], book["status"]) == (400, "read")


def test_marking_read_fills_the_progress(client, owned_book):
    book = patch(client, owned_book, status="read")
    assert book["pages_read"] == 400


def test_fewer_pages_cap_the_progress(client, owned_book):
    patch(client, owned_book, pages_read=300)
    book = patch(client, owned_book, pages=250)
    assert book["pages_read"] == 250


def test_progress_of_books_not_owned_or_without_pages(client, add_book):
    online = add_book("Fic", pages=50)
    book = patch(client, online, pages_read=80)
    assert (book["pages_read"], book["status"]) == (50, None)  # capped, but no status
    no_pages = add_book("Untold", copies=[{}])
    book = patch(client, no_pages, pages_read=80)
    assert (book["pages_read"], book["status"]) == (80, None)
    assert client.patch(f"/api/books/{book['id']}", json={"pages_read": -1}).status_code == 422


def test_progress_is_logged_per_day(client, owned_book, session):
    patch(client, owned_book, pages_read=100)
    patch(client, owned_book, pages_read=150)
    patch(client, owned_book, pages_read=140)  # a correction
    logs = session.query(PageLog).all()
    assert [(log.day, log.pages) for log in logs] == [(dt.date.today(), 140)]


def test_stats_track_pages_read(client, add_book, owned_book):
    old = add_book("Dune", pages=600, status="read", copies=[{}])  # read before tracking
    assert old["pages_read"] == 600
    other = add_book("Emma", pages=300, copies=[{}])
    patch(client, owned_book, pages_read=100)
    patch(client, other, pages_read=300)  # finished

    stats = client.get("/api/stats").json()
    assert stats["pages_read"] == 600 + 100 + 300
    months = stats["pages_per_month"]
    assert len(months) == 12
    assert months[-1] == {"month": dt.date.today().strftime("%Y-%m"), "pages": 400}
    assert [b["title"] for b in stats["reading_now"]] == ["Circe"]
    assert stats["reading_now"][0]["pages_read"] == 100
