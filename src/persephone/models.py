"""SQLAlchemy ORM models.

A :class:`Book` holds both the catalog information (title, authors, ISBN...)
and the reader's personal data (status, rating, favorite, review). Physical or
digital copies, each with an owner, live in :class:`Copy`. Quotes from a book
are :class:`Quote` rows, and physical copies can stand on a :class:`Shelf` of a
:class:`Bookcase` (a "physical library" in the app). A :class:`Character` can
appear in many books. The Writing tab keeps your own :class:`Story` rows, each
with its :class:`Comment` rows.
"""

from __future__ import annotations

import datetime as dt
import uuid

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Table,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from persephone.db import Base


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)


book_tags = Table(
    "book_tags",
    Base.metadata,
    Column("book_id", ForeignKey("books.id", ondelete="CASCADE"), primary_key=True),
    Column("tag_id", ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True),
)

book_characters = Table(
    "book_characters",
    Base.metadata,
    Column("book_id", ForeignKey("books.id", ondelete="CASCADE"), primary_key=True),
    Column(
        "character_id",
        ForeignKey("characters.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    ),
)


class Author(Base):
    __tablename__ = "authors"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    gender: Mapped[str | None] = mapped_column(String(50))
    origin: Mapped[str | None] = mapped_column(String(100))
    year_born: Mapped[int | None] = mapped_column(Integer)
    year_deceased: Mapped[int | None] = mapped_column(Integer)
    # The languages they write in, "; "-separated (see ``languages``).
    languages_text: Mapped[str | None] = mapped_column("languages", String(500))
    description: Mapped[str | None] = mapped_column(Text)
    # Square photo in the photos folder (see persephone.photos).
    photo_file: Mapped[str | None] = mapped_column(String(100))

    book_links: Mapped[list[BookAuthor]] = relationship(
        back_populates="author", cascade="all, delete-orphan"
    )

    @property
    def languages(self) -> list[str]:
        return self.languages_text.split("; ") if self.languages_text else []

    @languages.setter
    def languages(self, values: list[str]) -> None:
        self.languages_text = "; ".join(values) or None

    @property
    def photo(self) -> str | None:
        """URL of the photo, served by the app."""
        return f"/photos/{self.photo_file}" if self.photo_file else None

    @property
    def age(self) -> int | None:
        """Age now, or at death. From years only, so it may be one year off."""
        if self.year_born is None:
            return None
        end = self.year_deceased
        if end is None:
            end = dt.date.today().year
            if end - self.year_born > 120:  # no death year known, but surely dead
                return None
        age = end - self.year_born
        if self.year_born < 0 < end:
            age -= 1  # there is no year 0
        return age if age >= 0 else None


class BookAuthor(Base):
    """Ordered link between a book and its authors."""

    __tablename__ = "book_authors"

    book_id: Mapped[int] = mapped_column(
        ForeignKey("books.id", ondelete="CASCADE"), primary_key=True
    )
    author_id: Mapped[int] = mapped_column(
        ForeignKey("authors.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0)

    book: Mapped[Book] = relationship(back_populates="author_links")
    author: Mapped[Author] = relationship(back_populates="book_links", lazy="joined")


class Publisher(Base):
    """Details about a publisher. Books name theirs in ``Book.publisher``, matched by name."""

    __tablename__ = "publishers"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    origin: Mapped[str | None] = mapped_column(String(100))
    year_created: Mapped[int | None] = mapped_column(Integer)
    year_closed: Mapped[int | None] = mapped_column(Integer)


class Tag(Base):
    __tablename__ = "tags"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True, index=True)

    books: Mapped[list[Book]] = relationship(secondary=book_tags, back_populates="tags")


class Character(Base):
    """Somebody who appears in one or more books.

    Names are not unique: two unrelated books can each have a John.
    """

    __tablename__ = "characters"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), index=True)
    description: Mapped[str | None] = mapped_column(Text)

    books: Mapped[list[Book]] = relationship(
        secondary=book_characters, back_populates="characters", order_by="Book.id"
    )


class Book(Base):
    __tablename__ = "books"

    id: Mapped[int] = mapped_column(primary_key=True)

    # Catalog information
    title: Mapped[str] = mapped_column(String(500), index=True)
    subtitle: Mapped[str | None] = mapped_column(String(500))
    isbn: Mapped[str | None] = mapped_column(String(13), unique=True, index=True)
    publisher: Mapped[str | None] = mapped_column(String(255))
    published_year: Mapped[int | None] = mapped_column(Integer)
    pages: Mapped[int | None] = mapped_column(Integer)
    language: Mapped[str | None] = mapped_column(String(50))
    description: Mapped[str | None] = mapped_column(Text)
    cover_url: Mapped[str | None] = mapped_column(String(1000))
    # Local copy of the cover (see persephone.covers) and the URL it was downloaded from.
    cover_file: Mapped[str | None] = mapped_column(String(100))
    cover_source: Mapped[str | None] = mapped_column(String(1000))
    series: Mapped[str | None] = mapped_column(String(255))
    series_index: Mapped[float | None] = mapped_column(Float)
    original_title: Mapped[str | None] = mapped_column(String(500))
    original_language: Mapped[str | None] = mapped_column(String(50))
    original_year: Mapped[int | None] = mapped_column(Integer)
    translator: Mapped[str | None] = mapped_column(String(255))
    # Where to read it online, for books that are free on the web (fanfics, mostly).
    url: Mapped[str | None] = mapped_column(String(1000))

    # Personal data
    status: Mapped[str | None] = mapped_column(String(20), index=True)  # None: not chosen yet
    rating: Mapped[float | None] = mapped_column(Float)
    pages_read: Mapped[int | None] = mapped_column(Integer)  # reading progress
    favorite: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    # Would like to get it. Only for books without copies: owning one clears it.
    wanted: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0", index=True)
    started_on: Mapped[dt.date | None] = mapped_column(Date)
    finished_on: Mapped[dt.date | None] = mapped_column(Date)
    review: Mapped[str | None] = mapped_column(Text)

    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)

    author_links: Mapped[list[BookAuthor]] = relationship(
        back_populates="book",
        cascade="all, delete-orphan",
        order_by="BookAuthor.position",
    )
    tags: Mapped[list[Tag]] = relationship(
        secondary=book_tags, back_populates="books", order_by="Tag.name"
    )
    copies: Mapped[list[Copy]] = relationship(
        back_populates="book", cascade="all, delete-orphan", order_by="Copy.id"
    )
    quotes: Mapped[list[Quote]] = relationship(
        back_populates="book",
        cascade="all, delete-orphan",
        order_by="(Quote.page, Quote.id)",
    )
    characters: Mapped[list[Character]] = relationship(
        secondary=book_characters,
        back_populates="books",
        order_by="(func.lower(Character.name), Character.id)",
    )
    page_logs: Mapped[list[PageLog]] = relationship(
        cascade="all, delete-orphan", order_by="PageLog.day"
    )

    @property
    def local_cover(self) -> str | None:
        """URL of the downloaded cover, served by the app."""
        return f"/covers/{self.cover_file}" if self.cover_file else None

    @property
    def authors(self) -> list[str]:
        return [link.author.name for link in self.author_links]

    @property
    def author_ids(self) -> list[int]:
        return [link.author_id for link in self.author_links]

    @property
    def tag_names(self) -> list[str]:
        return [tag.name for tag in self.tags]

    @property
    def owned(self) -> bool:
        return bool(self.copies)

    @property
    def ownership(self) -> str | None:
        """``owned`` (has copies), ``wanted`` or ``None``."""
        if self.copies:
            return "owned"
        return "wanted" if self.wanted else None


class Copy(Base):
    """One copy of a book that somebody owns."""

    __tablename__ = "copies"

    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("books.id", ondelete="CASCADE"), index=True)
    owner: Mapped[str] = mapped_column(String(100), index=True)
    format: Mapped[str] = mapped_column(String(20), default="physical")
    location: Mapped[str | None] = mapped_column(String(255))
    acquired_on: Mapped[dt.date | None] = mapped_column(Date)
    lent_to: Mapped[str | None] = mapped_column(String(100))
    notes: Mapped[str | None] = mapped_column(Text)
    # Where a physical copy stands: a shelf, and its place on it (left to right).
    shelf_id: Mapped[int | None] = mapped_column(
        ForeignKey("shelves.id", ondelete="SET NULL"), index=True
    )
    shelf_position: Mapped[int | None] = mapped_column(Integer)

    book: Mapped[Book] = relationship(back_populates="copies")
    shelf: Mapped[Shelf | None] = relationship(back_populates="copies")

    @property
    def shelf_label(self) -> str | None:
        """Where it stands, e.g. "Living room, shelf 2"."""
        if self.shelf is None:
            return None
        return f"{self.shelf.bookcase.name}, shelf {self.shelf.position + 1}"


class Quote(Base):
    """A passage from a book: its text, the page and, optionally, who said it."""

    __tablename__ = "quotes"

    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("books.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    page: Mapped[int | None] = mapped_column(Integer)
    speaker: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    book: Mapped[Book] = relationship(back_populates="quotes")


class Bookcase(Base):
    """A physical library: a piece of furniture with 1 to 5 shelves."""

    __tablename__ = "bookcases"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)

    shelves: Mapped[list[Shelf]] = relationship(
        back_populates="bookcase", cascade="all, delete-orphan", order_by="Shelf.position"
    )


class Shelf(Base):
    """One shelf of a bookcase; ``position`` 0 is the top one."""

    __tablename__ = "shelves"

    id: Mapped[int] = mapped_column(primary_key=True)
    bookcase_id: Mapped[int] = mapped_column(
        ForeignKey("bookcases.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0)

    bookcase: Mapped[Bookcase] = relationship(back_populates="shelves")
    # Deleting a shelf takes its copies off it (the ORM sets their shelf_id to NULL).
    copies: Mapped[list[Copy]] = relationship(
        back_populates="shelf", order_by="(Copy.shelf_position, Copy.id)"
    )


class PageLog(Base):
    """Pages read on a day: the change of a book's progress, summed per book and day.

    Feeds the Metrics tab and the pages-per-month chart in Stats. Corrections can be negative.
    """

    __tablename__ = "page_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("books.id", ondelete="CASCADE"), index=True)
    day: Mapped[dt.date] = mapped_column(Date, index=True)
    pages: Mapped[int] = mapped_column(Integer)


class Cart(Base):
    """A shopping cart for the Budget tab.

    ``open`` is the active cart being filled (at most one), ``saved`` is kept for
    later and can be reopened, ``bought`` is final. Money is stored in cents.
    """

    __tablename__ = "carts"

    id: Mapped[int] = mapped_column(primary_key=True)
    status: Mapped[str] = mapped_column(String(10), default="open", index=True)
    shipping_cents: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)
    saved_at: Mapped[dt.datetime | None] = mapped_column(DateTime)
    bought_on: Mapped[dt.date | None] = mapped_column(Date)

    items: Mapped[list[CartItem]] = relationship(
        back_populates="cart", cascade="all, delete-orphan", order_by="CartItem.id"
    )


class CartItem(Base):
    """One book in a cart, with what it costs."""

    __tablename__ = "cart_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    cart_id: Mapped[int] = mapped_column(ForeignKey("carts.id", ondelete="CASCADE"), index=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("books.id", ondelete="CASCADE"), index=True)
    price_cents: Mapped[int] = mapped_column(Integer)
    discount_cents: Mapped[int] = mapped_column(Integer, default=0)

    cart: Mapped[Cart] = relationship(back_populates="items")
    book: Mapped[Book] = relationship(lazy="joined")


class Story(Base):
    """A piece of your own writing (Writing tab)."""

    __tablename__ = "stories"

    id: Mapped[int] = mapped_column(primary_key=True)
    # The same in every backup, so that restoring one finds the story again.
    uid: Mapped[str] = mapped_column(String(32), unique=True, default=lambda: uuid.uuid4().hex)
    title: Mapped[str] = mapped_column(String(500))
    # JSON list of blocks (see persephone.schemas.Block): text and marks, never HTML.
    content: Mapped[str] = mapped_column(Text, default="[]")
    # Goes up each time the text is saved, to notice another tab saving over it.
    revision: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)

    comments: Mapped[list[Comment]] = relationship(
        back_populates="story", cascade="all, delete-orphan", order_by="Comment.id"
    )


class Comment(Base):
    """A note next to a story. Other comments quote it by its id, as ``#12``.

    The text it is about, if any, is marked with its id in the story's content.
    """

    __tablename__ = "comments"
    # Ids are never used again, so "#12" cannot end up meaning another comment.
    __table_args__ = {"sqlite_autoincrement": True}  # noqa: RUF012

    id: Mapped[int] = mapped_column(primary_key=True)
    story_id: Mapped[int] = mapped_column(ForeignKey("stories.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    todo: Mapped[bool] = mapped_column(Boolean, default=False)
    done: Mapped[bool] = mapped_column(Boolean, default=False)  # only for a TODO
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)

    story: Mapped[Story] = relationship(back_populates="comments")
