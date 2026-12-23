"""Metrics tab: when, how much and how steadily you read.

Everything about days comes from the page log (one entry per book and day, from
progress updates), and everything about finished books from their dates.
"""

from __future__ import annotations

import datetime as dt
from collections import Counter, defaultdict
from statistics import median

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from persephone.models import Book, PageLog
from persephone.schemas import (
    BookPace,
    DayPages,
    FinishedBook,
    Metrics,
    MonthFinished,
    Status,
    WeekdayPages,
    WeekPages,
)
from persephone.services import book_load_options

DAY = dt.timedelta(days=1)
WEEK = dt.timedelta(weeks=1)

CALENDAR_WEEKS = 53
TREND_WEEKS = 12
PACE_DAYS = 30
RECENT_BOOKS = 8
#: Progress saved up to this many days after the finish date still counts, on that date.
LATE_DAYS = 3


def _entries(session: Session, today: dt.date) -> list[tuple[int, dt.date, int]]:
    """The page log as (book, day, pages), without what was not read on those days.

    Marking a book read long after finishing it logs all of its pages on the day
    it was typed. That is record keeping, not reading, so it is left out. (Reading
    a book again also comes after its finish date, but not all in one entry.)
    """
    entries = []
    rows = session.execute(
        select(PageLog.book_id, PageLog.day, PageLog.pages, Book)
        .join(Book, Book.id == PageLog.book_id)
        .where(PageLog.day <= today)
        .order_by(PageLog.day)
    )
    for book_id, day, pages, book in rows:
        if book.status == Status.READ.value:
            finished_on = book.finished_on
            late = finished_on is None or (day - finished_on).days > LATE_DAYS
            if late and book.pages and pages >= book.pages:
                continue
            if not late:
                day = min(day, finished_on)
        entries.append((book_id, day, pages))
    return entries


def _pages_by_day(entries: list[tuple[int, dt.date, int]]) -> dict[dt.date, int]:
    totals: Counter[dt.date] = Counter()
    for _, day, pages in entries:
        totals[day] += pages
    # A day of corrections can end below zero: nothing was read on it.
    return {day: pages for day, pages in sorted(totals.items()) if pages > 0}


def _streaks(days: dict[dt.date, int], today: dt.date) -> tuple[int, int]:
    """The current and the longest run of reading days in a row.

    Not having read *yet* today does not break the current one.
    """
    longest = run = 0
    previous = None
    for day in days:
        run = run + 1 if previous is not None and day - previous == DAY else 1
        longest = max(longest, run)
        previous = day
    current = run if previous is not None and today - previous <= DAY else 0
    return current, longest


def _sum(days: dict[dt.date, int], first: dt.date, last: dt.date) -> int:
    return sum(pages for day, pages in days.items() if first <= day <= last)


def _weeks(days: dict[dt.date, int], today: dt.date) -> list[WeekPages]:
    monday = today - today.weekday() * DAY
    starts = [monday - n * WEEK for n in reversed(range(TREND_WEEKS))]
    return [WeekPages(start=start, pages=_sum(days, start, start + 6 * DAY)) for start in starts]


def _weekdays(days: dict[dt.date, int], today: dt.date) -> list[WeekdayPages]:
    """Average pages on each day of the week, Monday first, over the last weeks."""
    pages, count = [0] * 7, [0] * 7
    if days:
        day = max(min(days), today - TREND_WEEKS * WEEK + DAY)
        while day <= today:
            count[day.weekday()] += 1
            pages[day.weekday()] += days.get(day, 0)
            day += DAY
    return [
        WeekdayPages(weekday=n, average=round(pages[n] / count[n], 1) if count[n] else 0)
        for n in range(7)
    ]


def _pace(book: Book, log: dict[dt.date, int], today: dt.date) -> BookPace:
    """How fast a book is going lately and, at that pace, how many days are left."""
    read_days = [day for day, pages in log.items() if pages > 0]
    since = today - (PACE_DAYS - 1) * DAY
    recent = sum(pages for day, pages in log.items() if day >= since)
    pace = days_left = None
    # One entry says how far you are, not how fast you go: a pace takes two days.
    if len(read_days) > 1 and read_days[-1] >= since and recent > 0:
        first = max(read_days[0], since)
        if read_days[0] >= since and book.started_on:
            # The first entry also covers the days since the book was started.
            first = min(first, book.started_on)
        pace = recent / ((today - first).days + 1)
        if book.pages:
            left = max(0, book.pages - (book.pages_read or 0))
            days_left = -int(-left // pace)
    return BookPace(
        id=book.id,
        title=book.title,
        authors=book.authors,
        pages=book.pages,
        pages_read=book.pages_read,
        last_read_on=read_days[-1] if read_days else None,
        pages_per_day=round(pace, 1) if pace is not None else None,
        days_left=days_left,
    )


def _days_taken(book: Book) -> int | None:
    """Days from start to finish, both included."""
    if book.started_on is None or book.finished_on is None or book.finished_on < book.started_on:
        return None
    return (book.finished_on - book.started_on).days + 1


def _months(finished: list[Book], today: dt.date) -> list[MonthFinished]:
    counts = Counter((book.finished_on.year, book.finished_on.month) for book in finished)
    now = today.year * 12 + today.month - 1
    keys = [(n // 12, n % 12 + 1) for n in range(now - 11, now + 1)]
    return [MonthFinished(month=f"{y:04d}-{m:02d}", count=counts[y, m]) for y, m in keys]


def metrics(session: Session, today: dt.date | None = None) -> Metrics:
    today = today or dt.date.today()
    entries = _entries(session, today)
    days = _pages_by_day(entries)
    tracked_since = min(days, default=None)
    current, longest = _streaks(days, today)

    since = today - (PACE_DAYS - 1) * DAY
    before = since - PACE_DAYS * DAY
    calendar_start = today - today.weekday() * DAY - (CALENDAR_WEEKS - 1) * WEEK

    logs: dict[int, dict[dt.date, int]] = defaultdict(lambda: defaultdict(int))
    for book_id, day, pages in entries:
        logs[book_id][day] += pages
    reading = session.scalars(
        select(Book)
        .options(*book_load_options())
        .where(Book.status == Status.READING.value)
        .order_by(func.lower(Book.title))
    ).unique()
    paces = [_pace(book, logs.get(book.id, {}), today) for book in reading]
    # The one read last goes first, and those without progress go last.
    paces.sort(key=lambda pace: pace.last_read_on or dt.date.min, reverse=True)

    finished = list(
        session.scalars(
            select(Book)
            .options(*book_load_options())
            .where(
                Book.status == Status.READ.value,
                Book.finished_on.is_not(None),
                Book.finished_on <= today,
            )
            .order_by(Book.finished_on.desc(), func.lower(Book.title))
        ).unique()
    )
    taken = [n for book in finished if (n := _days_taken(book)) is not None]

    return Metrics(
        today=today,
        tracked_since=tracked_since,
        current_streak=current,
        longest_streak=longest,
        reading_days=sum(1 for day in days if day >= since),
        pages=_sum(days, since, today),
        # Only comparable if those days were tracked too.
        pages_before=_sum(days, before, since - DAY)
        if tracked_since is not None and tracked_since <= before
        else None,
        calendar_start=calendar_start,
        calendar=[DayPages(day=d, pages=n) for d, n in days.items() if d >= calendar_start],
        weeks=_weeks(days, today),
        weekdays=_weekdays(days, today),
        reading=paces,
        finished_this_year=sum(1 for book in finished if book.finished_on.year == today.year),
        finished_per_month=_months(finished, today),
        median_days_to_finish=median(taken) if taken else None,
        recently_finished=[
            FinishedBook(
                id=book.id,
                title=book.title,
                authors=book.authors,
                pages=book.pages,
                finished_on=book.finished_on,
                days=(n := _days_taken(book)),
                pages_per_day=round(book.pages / n, 1) if n and book.pages else None,
            )
            for book in finished[:RECENT_BOOKS]
        ],
    )
