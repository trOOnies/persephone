import datetime as dt

import pytest

from persephone.metrics import metrics
from persephone.models import Book, Copy, PageLog

TODAY = dt.date(2026, 12, 23)  # a Wednesday


def ago(days: int) -> dt.date:
    return TODAY - dt.timedelta(days=days)


@pytest.fixture
def add(session):
    """Store a book with its page log, given as {days ago: pages}."""

    def _add(title="Circe", log=None, **fields):
        book = Book(title=title, copies=[Copy(owner="Me")], **fields)
        session.add(book)
        session.flush()
        for days, pages in (log or {}).items():
            session.add(PageLog(book_id=book.id, day=ago(days), pages=pages))
        session.flush()
        return book

    return _add


def test_empty_library(client):
    data = client.get("/api/metrics").json()
    assert data["tracked_since"] is None
    assert (data["current_streak"], data["longest_streak"], data["pages"]) == (0, 0, 0)
    assert data["pages_before"] is None
    assert data["median_days_to_finish"] is None
    assert data["calendar"] == data["reading"] == data["recently_finished"] == []
    assert len(data["weeks"]) == len(data["finished_per_month"]) == 12
    assert [d["average"] for d in data["weekdays"]] == [0] * 7


def test_progress_saved_in_the_app_shows_up(client, add_book):
    book = add_book("Circe", pages=400, copies=[{}])
    client.patch(f"/api/books/{book['id']}", json={"pages_read": 40})
    data = client.get("/api/metrics").json()
    assert data["calendar"] == [{"day": dt.date.today().isoformat(), "pages": 40}]
    assert (data["current_streak"], data["reading_days"], data["pages"]) == (1, 1, 40)
    assert data["weeks"][-1]["pages"] == 40
    [reading] = data["reading"]
    assert reading["last_read_on"] == dt.date.today().isoformat()
    assert reading["pages_per_day"] is None  # one day is not a pace


@pytest.mark.parametrize(
    ("days", "current", "longest"),
    [
        ([0, 1, 2], 3, 3),
        ([1, 2], 2, 2),  # not read yet today
        ([2, 3, 4], 0, 3),
        ([0, 2, 3, 4, 5], 1, 4),
    ],
)
def test_streaks(session, add, days, current, longest):
    add(log=dict.fromkeys(days, 10))
    result = metrics(session, TODAY)
    assert (result.current_streak, result.longest_streak) == (current, longest)


def test_days_add_up_all_books_and_ignore_corrections(session, add):
    add("Circe", log={0: 30, 1: -20})
    add("Emma", log={0: 5, 1: 10, 2: 7})
    result = metrics(session, TODAY)
    assert [(d.day, d.pages) for d in result.calendar] == [(ago(2), 7), (ago(0), 35)]
    assert result.current_streak == 1  # yesterday was only a correction


def test_last_30_days_and_the_30_before(session, add):
    add(log={0: 10, 29: 20, 30: 40, 59: 80})
    result = metrics(session, TODAY)
    assert (result.reading_days, result.pages, result.pages_before) == (2, 30, 120)


def test_no_comparison_with_days_before_tracking(session, add):
    add(log={0: 10, 58: 80})
    assert metrics(session, TODAY).pages_before is None


def test_weeks_start_on_monday(session, add):
    add(log={0: 1, 2: 2, 3: 4, 77 + 2: 8, 77 + 3: 16})
    weeks = metrics(session, TODAY).weeks
    assert (weeks[-1].start, weeks[-1].pages) == (dt.date(2026, 12, 21), 3)
    assert weeks[-2].pages == 4
    assert (weeks[0].start, weeks[0].pages) == (dt.date(2026, 10, 5), 8)


def test_weekday_averages_count_the_days_without_reading(session, add):
    add(log={0: 30, 7: 0, 14: 60, 13: 12})  # three Wednesdays and two Thursdays
    averages = [d.average for d in metrics(session, TODAY).weekdays]
    assert averages == [0, 0, 30, 6, 0, 0, 0]


def test_calendar_covers_a_year_of_whole_weeks(session, add):
    add(log={366: 9, 367: 9, 0: 5})
    result = metrics(session, TODAY)
    assert result.calendar_start == dt.date(2025, 12, 22) == ago(366)
    assert [d.day for d in result.calendar] == [ago(366), ago(0)]


def test_pace_and_days_left(session, add):
    add("Circe", log={0: 30, 4: 20}, status="reading", pages=125, pages_read=50)
    [book] = metrics(session, TODAY).reading
    assert (book.pages_per_day, book.days_left) == (10, 8)  # 75 pages left


def test_pace_counts_from_the_start_date(session, add):
    # The 100 pages of the first entry were read over the days before it.
    add(log={0: 10, 1: 100}, status="reading", pages=400, pages_read=110, started_on=ago(10))
    assert metrics(session, TODAY).reading[0].pages_per_day == 10


def test_books_in_progress_without_a_pace(session, add):
    add("Never", status="reading", pages=100)
    add("Old", log={40: 10, 41: 10}, status="reading", pages=100, pages_read=20)
    add("No page count", log={0: 10, 1: 10}, status="reading", pages_read=20)
    books = {b.title: b for b in metrics(session, TODAY).reading}
    assert list(books) == ["No page count", "Old", "Never"]  # read last goes first
    assert (books["Never"].last_read_on, books["Never"].pages_per_day) == (None, None)
    assert (books["Old"].last_read_on, books["Old"].pages_per_day) == (ago(40), None)
    assert (books["No page count"].pages_per_day, books["No page count"].days_left) == (10, None)


@pytest.mark.parametrize("finished_on", [None, dt.date(2019, 5, 1)])
def test_recording_a_book_read_long_ago_is_not_reading(session, add, finished_on):
    add(log={0: 400}, status="read", pages=400, finished_on=finished_on)
    assert metrics(session, TODAY).tracked_since is None


def test_pages_saved_a_little_late_count_on_the_finish_date(session, add):
    add(log={0: 50, 3: 350}, status="read", pages=400, finished_on=ago(1))
    calendar = metrics(session, TODAY).calendar
    assert [(d.day, d.pages) for d in calendar] == [(ago(3), 350), (ago(1), 50)]


def test_reading_a_book_again_counts(session, add):
    add("Again", log={0: 20, 1: 30}, status="reading", pages=400, finished_on=ago(900))
    add("Twice", log={0: 200, 1: 200}, status="read", pages=400, finished_on=ago(900))
    assert metrics(session, TODAY).pages == 450


def test_finished_books(session, add):
    add("A", status="read", pages=100, started_on=ago(9), finished_on=ago(0))
    add("B", status="read", pages=100, started_on=ago(33), finished_on=ago(30))
    add("C", status="read", finished_on=dt.date(2025, 12, 31))
    add("Dropped", status="abandoned", finished_on=ago(1))
    result = metrics(session, TODAY)
    assert result.finished_this_year == 2
    assert result.median_days_to_finish == 7  # of 10 and 4
    months = [(m.month, m.count) for m in result.finished_per_month]
    assert (months[0], months[-2], months[-1]) == (("2026-01", 0), ("2026-11", 1), ("2026-12", 1))
    assert [(b.title, b.days, b.pages_per_day) for b in result.recently_finished] == [
        ("A", 10, 10),
        ("B", 4, 25),
        ("C", None, None),
    ]
