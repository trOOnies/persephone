"""Pydantic schemas: request validation and response shapes."""

from __future__ import annotations

import datetime as dt
from enum import Enum
from typing import Annotated, Any, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from persephone import isbn as isbn_utils


class Ownership(str, Enum):
    """Whether you have the book. ``None`` (the default) is neither."""

    WANTED = "wanted"  # would like to get it
    OWNED = "owned"  # at least one copy


class Status(str, Enum):
    """Reading status. Only owned books have one."""

    TO_READ = "to_read"
    READING = "reading"
    READ = "read"
    ABANDONED = "abandoned"


class Format(str, Enum):
    """The kind of copy you own."""

    PHYSICAL = "physical"
    PDF = "pdf"
    EPUB = "epub"
    ONLINE = "online"  # read on the web, e.g. a fanfic


#: Formats of older versions, still accepted (imports, backups, API clients).
LEGACY_FORMATS = {
    "hardcover": Format.PHYSICAL,
    "paperback": Format.PHYSICAL,
    "other": Format.PHYSICAL,
    "ebook": Format.EPUB,
    "audiobook": Format.ONLINE,  # streamed or downloaded: the closest of the four
}


def _legacy_format(value: Any) -> Any:
    if isinstance(value, str):
        return LEGACY_FORMATS.get(value.strip().lower(), value.strip().lower())
    return value


FormatIn = Annotated[Format, BeforeValidator(_legacy_format)]


def _blank_to_none(value: Any) -> Any:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


OptStr = Annotated[str | None, BeforeValidator(_blank_to_none)]


def _clean_names(values: list[str]) -> list[str]:
    """Strip names, drop blanks and case-insensitive duplicates, keep order."""
    seen: set[str] = set()
    result: list[str] = []
    for raw in values:
        name = " ".join(str(raw).split())
        if name and name.casefold() not in seen:
            seen.add(name.casefold())
            result.append(name)
    return result


def _strip_spaces(value: Any) -> Any:
    return " ".join(value.split()) if isinstance(value, str) else value


def _validate_rating(value: float | None) -> float | None:
    if value is None:
        return None
    if not 0.5 <= value <= 5 or (value * 2) != int(value * 2):
        raise ValueError("rating must be between 0.5 and 5, in steps of 0.5")
    return float(value)


def _validate_isbn(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = isbn_utils.normalize(value)
    if normalized is None:
        raise ValueError("not a valid ISBN-10 or ISBN-13")
    return normalized


# ------------------------------------------------------------------ copies ---


class CopyBase(BaseModel):
    format: FormatIn = Format.PHYSICAL
    location: OptStr = Field(default=None, max_length=255)
    acquired_on: dt.date | None = None
    lent_to: OptStr = Field(default=None, max_length=100)
    notes: OptStr = None


class CopyCreate(CopyBase):
    owner: OptStr = Field(default=None, max_length=100, description="Defaults to the app owner")


class CopyUpdate(BaseModel):
    owner: OptStr = Field(default=None, max_length=100)
    format: FormatIn | None = None
    location: OptStr = Field(default=None, max_length=255)
    acquired_on: dt.date | None = None
    lent_to: OptStr = Field(default=None, max_length=100)
    notes: OptStr = None

    @field_validator("owner", "format")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("cannot be empty")
        return value


class CopyOut(CopyBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    book_id: int
    owner: str
    shelf_id: int | None = None
    shelf_label: str | None = Field(
        default=None, description='Where it stands, e.g. "Living room, shelf 2"'
    )


# ------------------------------------------------------------------ quotes ---


class QuoteCreate(BaseModel):
    text: str = Field(min_length=1, max_length=10_000)
    page: int = Field(ge=1, le=100_000)
    speaker: OptStr = Field(
        default=None, max_length=255, description="Who said it (a character, the narrator...)"
    )

    @field_validator("text", mode="before")
    @classmethod
    def _strip_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class PageLogEntry(BaseModel):
    """Pages read of a book on one day. Negative for a day of corrections."""

    day: dt.date
    pages: int = Field(ge=-100_000, le=100_000)


class QuoteUpdate(BaseModel):
    text: str | None = Field(default=None, min_length=1, max_length=10_000)
    page: int | None = Field(default=None, ge=1, le=100_000)
    speaker: OptStr = Field(default=None, max_length=255)

    @field_validator("text", mode="before")
    @classmethod
    def _strip_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("text", "page")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("cannot be null")
        return value


class QuoteOut(QuoteCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    book_id: int
    created_at: dt.datetime


# -------------------------------------------------------------- characters ---


class CharacterCreate(BaseModel):
    """A new character of a book, or (with ``character_id``) one from another book."""

    character_id: int | None = Field(
        default=None, description="An existing character; name and description are then ignored"
    )
    name: OptStr = Field(default=None, max_length=255)
    description: OptStr = None

    @field_validator("name")
    @classmethod
    def _spaces(cls, value: str | None) -> str | None:
        return _strip_spaces(value)

    @model_validator(mode="after")
    def _check_name(self):
        if self.character_id is None and not self.name:
            raise ValueError("a character needs a name")
        return self


class CharacterUpdate(BaseModel):
    """Partial update: only the fields that are sent are changed."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: OptStr = None

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: Any) -> Any:
        return _strip_spaces(value)

    @field_validator("name")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("cannot be null")
        return value


class CharacterBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None


class BookBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str


class CharacterOut(CharacterBrief):
    books: list[BookBrief] = Field(description="The books they appear in")


# ------------------------------------------------------------------- books ---


class _BookFields(BaseModel):
    """Fields shared by creation and partial updates (all optional here)."""

    subtitle: OptStr = Field(default=None, max_length=500)
    isbn: OptStr = None
    publisher: OptStr = Field(default=None, max_length=255)
    published_year: int | None = Field(default=None, ge=-3000, le=3000)
    pages: int | None = Field(default=None, ge=1, le=100_000)
    language: OptStr = Field(default=None, max_length=50)
    description: OptStr = None
    cover_url: OptStr = Field(default=None, max_length=1000)
    series: OptStr = Field(default=None, max_length=255)
    series_index: float | None = Field(default=None, ge=0)
    original_title: OptStr = Field(default=None, max_length=500)
    original_language: OptStr = Field(default=None, max_length=50)
    original_year: int | None = Field(default=None, ge=-3000, le=3000)
    translator: OptStr = Field(default=None, max_length=255)
    url: OptStr = Field(
        default=None, max_length=1000, description="Where to read it online, if it is free"
    )
    rating: float | None = None
    pages_read: int | None = Field(
        default=None,
        ge=0,
        le=100_000,
        description="Reading progress. Reaching ``pages`` caps it there and marks the book read",
    )
    started_on: dt.date | None = None
    finished_on: dt.date | None = None
    review: OptStr = None

    @field_validator("rating")
    @classmethod
    def _check_rating(cls, value: float | None) -> float | None:
        return _validate_rating(value)

    @field_validator("isbn")
    @classmethod
    def _check_isbn(cls, value: str | None) -> str | None:
        return _validate_isbn(value)

    @field_validator("cover_url")
    @classmethod
    def _check_cover_url(cls, value: str | None) -> str | None:
        if value is not None and not value.startswith(("http://", "https://", "/")):
            raise ValueError("cover_url must be an http(s) URL")
        return value

    @field_validator("url")
    @classmethod
    def _check_url(cls, value: str | None) -> str | None:
        if value is not None and not value.startswith(("http://", "https://")):
            raise ValueError("url must be an http(s) URL")
        return value

    @model_validator(mode="after")
    def _check_dates(self):
        if self.started_on and self.finished_on and self.finished_on < self.started_on:
            raise ValueError("finished_on cannot be before started_on")
        return self


class BookCreate(_BookFields):
    title: str = Field(min_length=1, max_length=500)
    authors: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    status: Status | None = None
    favorite: bool = False
    wanted: bool = Field(default=False, description="Ignored when the book has copies")
    copies: list[CopyCreate] = Field(default_factory=list)
    quotes: list[QuoteCreate] = Field(default_factory=list)
    page_log: list[PageLogEntry] = Field(
        default_factory=list, description="Pages read each day, from a backup"
    )

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: Any) -> Any:
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("authors", "tags")
    @classmethod
    def _names(cls, value: list[str]) -> list[str]:
        return _clean_names(value)


class BookUpdate(_BookFields):
    """Partial update: only the fields that are sent are changed."""

    title: str | None = Field(default=None, min_length=1, max_length=500)
    authors: list[str] | None = None
    tags: list[str] | None = None
    status: Status | None = None
    favorite: bool | None = None
    ownership: Ownership | None = Field(
        default=None,
        description=(
            "owned adds a copy (with the default owner) if there is none; wanted or null "
            "removes every copy and clears the reading status"
        ),
    )

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: Any) -> Any:
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("title", "favorite", "authors", "tags")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("cannot be null")
        return value

    @field_validator("authors", "tags")
    @classmethod
    def _names(cls, value: list[str]) -> list[str]:
        return _clean_names(value)


class BookOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    subtitle: str | None
    authors: list[str]
    author_ids: list[int] = Field(description="Ids of ``authors``, in the same order")
    tags: list[str] = Field(validation_alias="tag_names")
    isbn: str | None
    publisher: str | None
    published_year: int | None
    pages: int | None
    language: str | None
    description: str | None
    cover_url: str | None
    local_cover: str | None = Field(
        default=None, description="The downloaded copy of the cover, once it has been saved"
    )
    series: str | None
    series_index: float | None
    original_title: str | None
    original_language: str | None
    original_year: int | None
    translator: str | None
    url: str | None
    status: Status | None
    rating: float | None
    pages_read: int | None
    favorite: bool
    started_on: dt.date | None
    finished_on: dt.date | None
    review: str | None
    ownership: Ownership | None
    owned: bool
    wanted: bool
    copies: list[CopyOut]
    characters: list[CharacterBrief]
    created_at: dt.datetime
    updated_at: dt.datetime


class BookPage(BaseModel):
    items: list[BookOut]
    total: int
    limit: int
    offset: int


# ------------------------------------------------------------------ others ---


class NameCount(BaseModel):
    name: str
    count: int


class BookFacets(BaseModel):
    """The choices of the library's filter menus, with how many books each would list."""

    owners: list[NameCount]
    languages: list[NameCount]
    tags: list[NameCount]


Year = Annotated[int | None, Field(default=None, ge=-3000, le=3000)]


def _check_years(first: int | None, last: int | None, what: str) -> None:
    if first is not None and last is not None and last < first:
        raise ValueError(what)


def _split_languages(value: Any) -> Any:
    """Languages come as a list, or as one ``,``/``;``-separated string (CSV, YAML)."""
    return value.replace(";", ",").split(",") if isinstance(value, str) else value


def _clean_languages(values: list[str] | None) -> list[str] | None:
    if values is None:
        return None
    cleaned = _clean_names(values)
    if len("; ".join(cleaned)) > 500:
        raise ValueError("too many languages")
    return cleaned


Languages = Annotated[list[str], BeforeValidator(_split_languages)]


class _AuthorFields(BaseModel):
    gender: OptStr = Field(default=None, max_length=50)
    origin: OptStr = Field(
        default=None, max_length=100, description="Nationality: country or region"
    )
    languages: Languages = Field(default_factory=list, description="The languages they write in")
    year_born: Year = None
    year_deceased: Year = None
    description: OptStr = None

    @field_validator("languages")
    @classmethod
    def _languages(cls, value: list[str] | None) -> list[str] | None:
        return _clean_languages(value)


class AuthorDetails(_AuthorFields):
    """What Persephone knows about an author, besides their books."""

    name: str = Field(min_length=1, max_length=255)

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: Any) -> Any:
        return _strip_spaces(value)

    @model_validator(mode="after")
    def _check_dates(self):
        _check_years(self.year_born, self.year_deceased, "year_deceased cannot be before year_born")
        return self


class AuthorUpdate(_AuthorFields):
    """Partial update: only the fields that are sent are changed."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    languages: Languages | None = None

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: Any) -> Any:
        return _strip_spaces(value)

    @field_validator("name", "languages")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("cannot be empty")
        return value


class PublisherDetails(BaseModel):
    """What Persephone knows about a publisher."""

    name: str = Field(min_length=1, max_length=255)
    origin: OptStr = Field(default=None, max_length=100, description="Country or region")
    year_created: Year = None
    year_closed: Year = None

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value: Any) -> Any:
        return " ".join(value.split()) if isinstance(value, str) else value

    @model_validator(mode="after")
    def _check_dates(self):
        _check_years(
            self.year_created, self.year_closed, "year_closed cannot be before year_created"
        )
        return self


class AuthorOut(AuthorDetails):
    id: int
    count: int = Field(description="Number of books")
    photo: str | None = Field(default=None, description="URL of the square photo")
    age: int | None = Field(
        default=None, description="Age now, or at death; from years, so maybe one year off"
    )
    genres: list[str] = Field(
        default_factory=list, description="The most common tags of their books"
    )


class PublisherOut(PublisherDetails):
    count: int


class YearCount(BaseModel):
    year: int
    count: int


class MonthCount(BaseModel):
    month: str = Field(description="YYYY-MM")
    pages: int


class ReadingProgress(BaseModel):
    id: int
    title: str
    authors: list[str]
    pages: int | None
    pages_read: int | None


class Stats(BaseModel):
    total_books: int
    owned_books: int
    total_copies: int
    favorites: int
    wanted_books: int
    rated: int
    average_rating: float | None
    pages_read: int = Field(description="Pages of the books read, plus progress in the others")
    pages_per_month: list[MonthCount] = Field(
        description="Pages read in each of the last 12 months, from progress updates"
    )
    reading_now: list[ReadingProgress]
    by_status: dict[str, int]
    rating_distribution: dict[str, int]
    read_per_year: list[YearCount]
    copies_by_owner: list[NameCount]
    copies_by_format: dict[str, int]
    lent_out: int
    top_authors: list[NameCount]
    top_tags: list[NameCount]


class DayPages(BaseModel):
    day: dt.date
    pages: int


class WeekPages(BaseModel):
    start: dt.date = Field(description="The Monday it starts on")
    pages: int


class WeekdayPages(BaseModel):
    weekday: int = Field(description="0 is Monday")
    average: float


class MonthFinished(BaseModel):
    month: str = Field(description="YYYY-MM")
    count: int


class BookPace(ReadingProgress):
    last_read_on: dt.date | None
    pages_per_day: float | None = Field(
        description="Over the last 30 days; null until there is progress on two days"
    )
    days_left: int | None = Field(description="Days to the last page at that pace")


class FinishedBook(BaseModel):
    id: int
    title: str
    authors: list[str]
    pages: int | None
    finished_on: dt.date
    days: int | None = Field(description="From start to finish, both included")
    pages_per_day: float | None


class Metrics(BaseModel):
    """Reading patterns. Days without pages are left out of ``calendar``."""

    today: dt.date
    tracked_since: dt.date | None = Field(description="First day with pages read")
    current_streak: int = Field(description="Reading days in a row, up to today or yesterday")
    longest_streak: int
    reading_days: int = Field(description="Days with pages read, of the last 30")
    pages: int = Field(description="Pages read in the last 30 days")
    pages_before: int | None = Field(
        description="Pages read in the 30 days before those; null if not tracked yet"
    )
    calendar_start: dt.date = Field(description="A Monday, 52 weeks before this week's")
    calendar: list[DayPages]
    weeks: list[WeekPages] = Field(description="The last 12 weeks, oldest first")
    weekdays: list[WeekdayPages] = Field(description="Average pages, over the last 12 weeks")
    reading: list[BookPace]
    finished_this_year: int
    finished_per_month: list[MonthFinished] = Field(description="The last 12 months")
    median_days_to_finish: float | None
    recently_finished: list[FinishedBook]


class CoverStatus(BaseModel):
    folder: str = Field(description="Where the downloaded covers are kept")
    saved: int = Field(description="Books whose cover has a local copy")
    pending: int = Field(description="Books with a cover that still has to be downloaded")
    unavailable: int = Field(description="Books whose cover link or ISBN had no image online")


class AppConfig(BaseModel):
    version: str
    default_owner: str
    openlibrary: bool
    currency: str


# ------------------------------------------------------------------ budget ---

Money = Annotated[float, Field(ge=0, le=1_000_000)]


class CartStatus(str, Enum):
    OPEN = "open"
    SAVED = "saved"
    BOUGHT = "bought"


class CartItemCreate(BaseModel):
    book_id: int
    price: Money
    discount: Money = 0

    @model_validator(mode="after")
    def _check_discount(self):
        if self.discount > self.price:
            raise ValueError("the discount cannot be more than the price")
        return self


class CartItemUpdate(BaseModel):
    price: Money | None = None
    discount: Money | None = None


class CartUpdate(BaseModel):
    shipping: Money


class CartItemOut(BaseModel):
    id: int
    book_id: int
    title: str
    authors: list[str]
    owned: bool = Field(description="Whether the book has copies right now")
    price: float
    discount: float
    total: float


class CartOut(BaseModel):
    id: int
    status: CartStatus
    items: list[CartItemOut]
    subtotal: float = Field(description="Sum of the prices")
    discount: float = Field(description="Sum of the discounts")
    shipping: float
    total: float = Field(description="subtotal - discount + shipping")
    created_at: dt.datetime
    updated_at: dt.datetime
    saved_at: dt.datetime | None
    bought_on: dt.date | None


# ----------------------------------------------------------------- shelves ---

MAX_BOOKCASES = 10
MAX_SHELVES = 5


class BookcaseCreate(BaseModel):
    name: OptStr = Field(default=None, max_length=100, description='Defaults to "Library N"')
    shelves: int = Field(default=3, ge=1, le=MAX_SHELVES)


class BookcaseUpdate(BaseModel):
    name: OptStr = Field(default=None, max_length=100)
    shelves: int | None = Field(
        default=None,
        ge=1,
        le=MAX_SHELVES,
        description="Removing shelves moves their books onto the new bottom shelf",
    )


class ShelfPlacement(BaseModel):
    copy_ids: list[int] = Field(min_length=1, max_length=1000)
    position: int | None = Field(
        default=None, ge=0, description="Where the first one goes; the end of the shelf if empty"
    )


class ShelvedCopy(BaseModel):
    """A physical copy as the Shelves tab draws it: a spine."""

    copy_id: int
    book_id: int
    title: str
    authors: list[str]
    isbn: str | None
    pages: int | None
    cover_url: str | None
    local_cover: str | None
    format: Format
    owner: str
    lent_to: str | None


class ShelfOut(BaseModel):
    id: int
    position: int
    books: list[ShelvedCopy]


class BookcaseOut(BaseModel):
    id: int
    name: str
    shelves: list[ShelfOut]


# ----------------------------------------------------------------- writing ---


class BlockType(str, Enum):
    PARAGRAPH = "paragraph"
    HEADING = "heading"
    SUBHEADING = "subheading"
    QUOTE = "quote"
    BREAK = "break"  # a scene break: no text


class HighlightColor(str, Enum):
    YELLOW = "yellow"
    GREEN = "green"
    BLUE = "blue"
    PINK = "pink"
    PURPLE = "purple"


class Run(BaseModel):
    """A stretch of text with the same formatting."""

    text: str
    bold: bool = False
    italic: bool = False
    underline: bool = False
    strike: bool = False
    highlight: HighlightColor | None = None
    comments: list[int] = Field(
        default_factory=list, description="Ids of the comments about this text"
    )


class Block(BaseModel):
    """A paragraph, heading, quote or scene break of a story."""

    type: BlockType = BlockType.PARAGRAPH
    runs: list[Run] = Field(default_factory=list)


Title = Annotated[str, BeforeValidator(_strip_spaces), Field(min_length=1, max_length=500)]


class StoryCreate(BaseModel):
    title: Title = "Untitled story"


class StoryUpdate(BaseModel):
    """Partial update: only the fields that are sent are changed."""

    title: Title | None = None
    content: list[Block] | None = None
    revision: int | None = Field(
        default=None,
        description="The revision ``content`` was made from. If it is not the current one, the "
        "text was saved somewhere else meanwhile and the answer is 409; leave it out to overwrite",
    )

    @field_validator("title", "content")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("cannot be null")
        return value


class StorySummary(BaseModel):
    id: int
    title: str
    words: int
    comments: int = Field(description="Comments that are not TODOs")
    todos: int
    todos_done: int
    created_at: dt.datetime
    updated_at: dt.datetime


class StoryOut(BaseModel):
    id: int
    title: str
    content: list[Block]
    revision: int
    created_at: dt.datetime
    updated_at: dt.datetime


class StorySaved(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    revision: int
    updated_at: dt.datetime


class CommentCreate(BaseModel):
    text: str = Field(
        min_length=1,
        max_length=10_000,
        description='Can quote other comments (``#12``) and mention ``@author:"Jane Austen"``, '
        "``@book:``, ``@series:`` or ``@character:``",
    )
    todo: bool = False
    done: bool = Field(default=False, description="Only for a TODO")

    @field_validator("text", mode="before")
    @classmethod
    def _strip_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class CommentUpdate(BaseModel):
    """Partial update: only the fields that are sent are changed."""

    text: str | None = Field(default=None, min_length=1, max_length=10_000)
    todo: bool | None = None
    done: bool | None = None

    @field_validator("text", mode="before")
    @classmethod
    def _strip_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("text", "todo", "done")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("cannot be null")
        return value


class MentionKind(str, Enum):
    AUTHOR = "author"
    BOOK = "book"
    CHARACTER = "character"
    SERIES = "series"


class MentionTarget(BaseModel):
    """Something a comment can mention, as ``@kind:"name"``."""

    kind: MentionKind
    id: int = Field(description="For a series, the id of its first book")
    name: str = Field(description="What to write; it tells apart books with the same title")
    detail: str = Field(description="To recognize it: the author of a book, the books of a series")


class CommentPart(BaseModel):
    """A piece of a comment's text: plain text, a mention or a quoted comment."""

    type: Literal["text", "mention", "comment"]
    text: str = Field(description="The text, the mentioned name or ``#12``")
    kind: MentionKind | None = None
    id: int | None = Field(
        default=None, description="What it points to; null if it is no longer there"
    )
    story_id: int | None = Field(default=None, description="Where the quoted comment is")
    preview: str | None = Field(default=None, description="The quoted comment's text")


class CommentOut(BaseModel):
    id: int
    story_id: int
    text: str
    todo: bool
    done: bool
    parts: list[CommentPart]
    created_at: dt.datetime
    updated_at: dt.datetime


class CharacterRecord(BaseModel):
    """A character in a backup."""

    name: str = Field(min_length=1, max_length=255)
    description: OptStr = None
    books: list[int] = Field(description="Positions in the backup's list of books, from 0")


def _naive_utc(value: dt.datetime) -> dt.datetime:
    """Dates are stored in UTC, without a time zone."""
    return value.astimezone(dt.timezone.utc).replace(tzinfo=None) if value.tzinfo else value


UtcTime = Annotated[dt.datetime, AfterValidator(_naive_utc)]


class CommentRecord(CommentCreate):
    """A comment in a backup."""

    id: int
    created_at: UtcTime
    updated_at: UtcTime


class StoryRecord(BaseModel):
    """A story in a backup."""

    uid: str = Field(min_length=1, max_length=32)
    title: Title
    content: list[Block]
    created_at: UtcTime
    updated_at: UtcTime
    comments: list[CommentRecord] = Field(default_factory=list)


class BookcaseRecord(BaseModel):
    """A physical library in a backup, with the copies on each of its shelves."""

    name: str = Field(min_length=1, max_length=100)
    created_at: UtcTime
    shelves: list[list[tuple[int, int]]] = Field(
        min_length=1,
        max_length=MAX_SHELVES,
        description="Each copy as its book's position in the backup and its own in the book's "
        "copies, from 0",
    )


Cents = Annotated[int, Field(ge=0, le=100_000_000)]


class CartItemRecord(BaseModel):
    """A book in a cart of a backup."""

    book: int = Field(description="Position in the backup's list of books, from 0")
    price_cents: Cents
    discount_cents: Cents = 0

    @model_validator(mode="after")
    def _check_discount(self):
        if self.discount_cents > self.price_cents:
            raise ValueError("the discount cannot be more than the price")
        return self


class CartRecord(BaseModel):
    """A cart in a backup."""

    id: int = Field(ge=1, le=2**31 - 1)
    status: CartStatus
    shipping_cents: Cents = 0
    created_at: UtcTime
    updated_at: UtcTime
    saved_at: UtcTime | None = None
    bought_on: dt.date | None = None
    items: list[CartItemRecord] = Field(default_factory=list)


class ImportSummary(BaseModel):
    created: int = 0
    updated: int = 0
    unchanged: int = 0
    errors: list[str] = Field(default_factory=list)

    def merge(self, other: ImportSummary) -> ImportSummary:
        return ImportSummary(
            created=self.created + other.created,
            updated=self.updated + other.updated,
            unchanged=self.unchanged + other.unchanged,
            errors=[*self.errors, *other.errors],
        )
