"""JSON API, mounted under ``/api``."""

from __future__ import annotations

import csv
import datetime as dt
import os
import signal
import tempfile
from collections.abc import Iterator
from pathlib import Path
from typing import Annotated, Any

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Body,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
)
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from persephone import (
    __version__,
    backup,
    budget,
    covers,
    importer,
    metrics,
    openlibrary,
    photos,
    services,
    shelves,
    stories,
    userdata,
)
from persephone import isbn as isbn_utils
from persephone import mentions as mentions_index
from persephone.config import Settings
from persephone.models import Book
from persephone.schemas import (
    AppConfig,
    AuthorOut,
    AuthorUpdate,
    BookcaseCreate,
    BookcaseOut,
    BookcaseUpdate,
    BookCreate,
    BookFacets,
    BookOut,
    BookPage,
    BookUpdate,
    CartItemCreate,
    CartItemUpdate,
    CartOut,
    CartUpdate,
    CharacterCreate,
    CharacterOut,
    CharacterUpdate,
    CommentCreate,
    CommentOut,
    CommentUpdate,
    CopyCreate,
    CopyOut,
    CopyUpdate,
    CoverStatus,
    ImportSummary,
    MentionTarget,
    Metrics,
    NameCount,
    PublisherOut,
    QuoteCreate,
    QuoteOut,
    QuoteUpdate,
    ShelfPlacement,
    ShelvedCopy,
    Stats,
    Status,
    StoryCreate,
    StoryOut,
    StorySaved,
    StorySummary,
    StoryUpdate,
)

router = APIRouter(prefix="/api")

#: Set by ``persephone.web.main`` to the reloader's PID when running with ``--reload``.
SUPERVISOR_PID_ENV = "PERSEPHONE_SUPERVISOR_PID"

#: Largest CSV file that can be uploaded. Goodreads needs about 1 MB for 3000 books.
MAX_IMPORT_BYTES = 20 * 1024 * 1024


def get_session(request: Request) -> Iterator[Session]:
    session: Session = request.app.state.sessions()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


SessionDep = Annotated[Session, Depends(get_session)]
SettingsDep = Annotated[Settings, Depends(get_settings)]


def _book_or_404(session: Session, book_id: int):
    try:
        return services.get_book(session, book_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Book not found") from exc


def _copy_or_404(session: Session, copy_id: int):
    try:
        return services.get_copy(session, copy_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Copy not found") from exc


def _save_covers_later(
    request: Request,
    background: BackgroundTasks,
    session: Session,
    book_ids: list[int] | None = None,
) -> None:
    """Download covers once the response is sent (all books when ``book_ids`` is None)."""
    session.commit()  # the task reads the books with a session of its own
    background.add_task(
        covers.download_all,
        request.app.state.sessions,
        request.app.state.settings,
        book_ids=book_ids,
        fetch=getattr(request.app.state, "cover_fetch", None) or covers.fetch_image,
    )


def _book_out(session: Session, book_id: int) -> BookOut:
    session.expire_all()
    return BookOut.model_validate(services.get_book(session, book_id))


# ------------------------------------------------------------------ misc ---


@router.get("/health", tags=["meta"])
def health() -> dict[str, str]:
    return {"status": "ok"}


def stop_server() -> None:
    """Stop the server as Ctrl+C would: uvicorn finishes the open requests, then exits.

    With ``--reload`` the signal goes to the reloader, which stops its worker too.
    """
    pid = int(os.environ.get(SUPERVISOR_PID_ENV) or os.getpid())
    os.kill(pid, signal.SIGINT)


@router.post("/shutdown", status_code=202, tags=["meta"])
def shutdown(request: Request, background: BackgroundTasks) -> dict[str, str]:
    """Save and Exit: stop the Persephone server once this response is sent.

    Every change is committed when its request finishes, so nothing is left to save.
    """
    background.add_task(getattr(request.app.state, "shutdown", None) or stop_server)
    return {"status": "stopping"}


@router.get("/config", response_model=AppConfig, tags=["meta"])
def app_config(settings: SettingsDep) -> AppConfig:
    return AppConfig(
        version=__version__,
        default_owner=settings.default_owner,
        openlibrary=settings.openlibrary,
        currency=settings.currency,
    )


# ----------------------------------------------------------------- books ---


def book_filters(
    q: str | None = None,
    status: Status | None = None,
    favorite: bool | None = None,
    owned: bool | None = None,
    wanted: bool | None = None,
    series: Annotated[str | None, Query(description="Exact series name, any case")] = None,
    owner: str | None = None,
    author: str | None = None,
    language: Annotated[str | None, Query(description="Exact language, any case")] = None,
    tag: str | None = None,
    lent: bool | None = None,
    min_rating: Annotated[float | None, Query(ge=0, le=5)] = None,
) -> services.BookFilters:
    return services.BookFilters(
        q=q,
        status=status,
        favorite=favorite,
        owned=owned,
        wanted=wanted,
        series=series,
        owner=owner,
        author=author,
        language=language,
        tag=tag,
        min_rating=min_rating,
        lent=lent,
    )


FiltersDep = Annotated[services.BookFilters, Depends(book_filters)]


@router.get("/books", response_model=BookPage, tags=["books"])
def list_books(
    session: SessionDep,
    filters: FiltersDep,
    sort: Annotated[str, Query(pattern="^(" + "|".join(services.SORT_KEYS) + ")$")] = "title",
    order: Annotated[str, Query(pattern="^(asc|desc)$")] = "asc",
    limit: Annotated[int, Query(ge=1, le=500)] = 60,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> BookPage:
    books, total = services.list_books(
        session, filters, sort=sort, descending=order == "desc", limit=limit, offset=offset
    )
    return BookPage(
        items=[BookOut.model_validate(book) for book in books],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.post("/books", response_model=BookOut, status_code=201, tags=["books"])
def create_book(
    data: BookCreate,
    session: SessionDep,
    settings: SettingsDep,
    request: Request,
    background: BackgroundTasks,
) -> BookOut:
    try:
        book = services.create_book(session, data, settings.default_owner)
    except services.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _save_covers_later(request, background, session, [book.id])
    return _book_out(session, book.id)


@router.get("/books/facets", response_model=BookFacets, tags=["books"])
def book_facets(session: SessionDep, filters: FiltersDep) -> BookFacets:
    """The library's filter menus: takes the same filters as ``/books``."""
    return services.book_facets(session, filters)


@router.get("/books/{book_id}", response_model=BookOut, tags=["books"])
def get_book(book_id: int, session: SessionDep) -> BookOut:
    return BookOut.model_validate(_book_or_404(session, book_id))


@router.patch("/books/{book_id}", response_model=BookOut, tags=["books"])
def update_book(
    book_id: int,
    data: BookUpdate,
    session: SessionDep,
    settings: SettingsDep,
    request: Request,
    background: BackgroundTasks,
) -> BookOut:
    book = _book_or_404(session, book_id)
    try:
        services.update_book(session, book, data, settings.default_owner)
    except services.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if {"cover_url", "isbn"} & data.model_fields_set:
        _save_covers_later(request, background, session, [book_id])
    return _book_out(session, book_id)


@router.delete("/books/{book_id}", status_code=204, tags=["books"])
def delete_book(book_id: int, session: SessionDep, settings: SettingsDep) -> Response:
    book = _book_or_404(session, book_id)
    cover_file = book.cover_file
    services.delete_book(session, book)
    session.commit()
    if cover_file:
        (settings.covers_dir / cover_file).unlink(missing_ok=True)
    return Response(status_code=204)


# ---------------------------------------------------------------- copies ---


@router.post("/books/{book_id}/copies", response_model=CopyOut, status_code=201, tags=["copies"])
def add_copy(book_id: int, data: CopyCreate, session: SessionDep, settings: SettingsDep) -> CopyOut:
    book = _book_or_404(session, book_id)
    return CopyOut.model_validate(services.add_copy(session, book, data, settings.default_owner))


@router.patch("/copies/{copy_id}", response_model=CopyOut, tags=["copies"])
def update_copy(copy_id: int, data: CopyUpdate, session: SessionDep) -> CopyOut:
    copy = _copy_or_404(session, copy_id)
    return CopyOut.model_validate(services.update_copy(session, copy, data))


@router.delete("/copies/{copy_id}", status_code=204, tags=["copies"])
def delete_copy(copy_id: int, session: SessionDep) -> Response:
    services.delete_copy(session, _copy_or_404(session, copy_id))
    return Response(status_code=204)


# ---------------------------------------------------------------- quotes ---


def _quote_or_404(session: Session, quote_id: int):
    try:
        return services.get_quote(session, quote_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Quote not found") from exc


@router.get("/books/{book_id}/quotes", response_model=list[QuoteOut], tags=["quotes"])
def list_quotes(book_id: int, session: SessionDep) -> list[QuoteOut]:
    """The book's quotes, by page."""
    return [QuoteOut.model_validate(q) for q in _book_or_404(session, book_id).quotes]


@router.post("/books/{book_id}/quotes", response_model=QuoteOut, status_code=201, tags=["quotes"])
def add_quote(book_id: int, data: QuoteCreate, session: SessionDep) -> QuoteOut:
    book = _book_or_404(session, book_id)
    return QuoteOut.model_validate(services.add_quote(session, book, data))


@router.patch("/quotes/{quote_id}", response_model=QuoteOut, tags=["quotes"])
def update_quote(quote_id: int, data: QuoteUpdate, session: SessionDep) -> QuoteOut:
    quote = _quote_or_404(session, quote_id)
    return QuoteOut.model_validate(services.update_quote(session, quote, data))


@router.delete("/quotes/{quote_id}", status_code=204, tags=["quotes"])
def delete_quote(quote_id: int, session: SessionDep) -> Response:
    services.delete_quote(session, _quote_or_404(session, quote_id))
    return Response(status_code=204)


# ------------------------------------------------------------- characters ---


def _character_or_404(session: Session, character_id: int):
    try:
        return services.get_character(session, character_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Character not found") from exc


@router.get("/characters", response_model=list[CharacterOut], tags=["characters"])
def list_characters(session: SessionDep) -> list[CharacterOut]:
    """Every character with the books they appear in, by name."""
    return [CharacterOut.model_validate(c) for c in services.list_characters(session)]


@router.get("/characters/{character_id}", response_model=CharacterOut, tags=["characters"])
def get_character(character_id: int, session: SessionDep) -> CharacterOut:
    return CharacterOut.model_validate(_character_or_404(session, character_id))


@router.patch("/characters/{character_id}", response_model=CharacterOut, tags=["characters"])
def update_character(character_id: int, data: CharacterUpdate, session: SessionDep) -> CharacterOut:
    """Change a character in every book they appear in."""
    character = _character_or_404(session, character_id)
    try:
        services.update_character(session, character, data)
    except services.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return CharacterOut.model_validate(character)


@router.post(
    "/books/{book_id}/characters",
    response_model=CharacterOut,
    status_code=201,
    tags=["characters"],
)
def add_character(book_id: int, data: CharacterCreate, session: SessionDep) -> CharacterOut:
    """Add a new character to the book, or (with ``character_id``) one from another book."""
    book = _book_or_404(session, book_id)
    if data.character_id is not None:
        _character_or_404(session, data.character_id)
    try:
        character = services.add_character(session, book, data)
    except services.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    session.expire_all()
    return CharacterOut.model_validate(character)


@router.delete("/books/{book_id}/characters/{character_id}", status_code=204, tags=["characters"])
def remove_character(book_id: int, character_id: int, session: SessionDep) -> Response:
    """Take the character out of this book. Without other books, they are deleted."""
    book = _book_or_404(session, book_id)
    try:
        services.remove_character(session, book, _character_or_404(session, character_id))
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="They are not in this book") from exc
    return Response(status_code=204)


# --------------------------------------------------------------- writing ---


def _story_or_404(session: Session, story_id: int):
    try:
        return stories.get_story(session, story_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Story not found") from exc


def _comment_or_404(session: Session, comment_id: int):
    try:
        return stories.get_comment(session, comment_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Comment not found") from exc


@router.get("/stories", response_model=list[StorySummary], tags=["writing"])
def list_stories(session: SessionDep) -> list[StorySummary]:
    """Your stories without their text, the last one changed first."""
    return stories.list_stories(session)


@router.post("/stories", response_model=StoryOut, status_code=201, tags=["writing"])
def create_story(data: StoryCreate, session: SessionDep) -> StoryOut:
    return stories.story_out(stories.create_story(session, data))


@router.get("/stories/{story_id}", response_model=StoryOut, tags=["writing"])
def get_story(story_id: int, session: SessionDep) -> StoryOut:
    return stories.story_out(_story_or_404(session, story_id))


@router.patch("/stories/{story_id}", response_model=StorySaved, tags=["writing"])
def update_story(story_id: int, data: StoryUpdate, session: SessionDep) -> StorySaved:
    """Save the title, the text or both. Answers without the text."""
    story = _story_or_404(session, story_id)
    try:
        stories.update_story(session, story, data)
    except services.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return StorySaved.model_validate(story)


@router.delete("/stories/{story_id}", status_code=204, tags=["writing"])
def delete_story(story_id: int, session: SessionDep) -> Response:
    """Delete a story and its comments."""
    stories.delete_story(session, _story_or_404(session, story_id))
    return Response(status_code=204)


@router.get("/stories/{story_id}/comments", response_model=list[CommentOut], tags=["writing"])
def list_comments(story_id: int, session: SessionDep) -> list[CommentOut]:
    return mentions_index.comments_out(session, _story_or_404(session, story_id).comments)


@router.post(
    "/stories/{story_id}/comments", response_model=CommentOut, status_code=201, tags=["writing"]
)
def add_comment(story_id: int, data: CommentCreate, session: SessionDep) -> CommentOut:
    """Add a comment. To put it on some text, add its id to that text's ``comments``."""
    comment = stories.add_comment(session, _story_or_404(session, story_id), data)
    return stories.comment_out(session, comment)


@router.patch("/comments/{comment_id}", response_model=CommentOut, tags=["writing"])
def update_comment(comment_id: int, data: CommentUpdate, session: SessionDep) -> CommentOut:
    comment = stories.update_comment(session, _comment_or_404(session, comment_id), data)
    return stories.comment_out(session, comment)


@router.delete("/comments/{comment_id}", status_code=204, tags=["writing"])
def delete_comment(comment_id: int, session: SessionDep) -> Response:
    stories.delete_comment(session, _comment_or_404(session, comment_id))
    return Response(status_code=204)


@router.get("/mentions", response_model=list[MentionTarget], tags=["writing"])
def list_mentions(session: SessionDep) -> list[MentionTarget]:
    """Every author, book, character and series that a comment can mention."""
    return mentions_index.build_index(session).targets


# --------------------------------------------------------------- shelves ---


def _bookcases(session: Session) -> list[BookcaseOut]:
    session.flush()
    session.expire_all()
    return [shelves.bookcase_out(b) for b in shelves.list_bookcases(session)]


def _shelf_change(session: Session, action, *args) -> list[BookcaseOut]:
    """Run a shelves change and answer with every library, or a 404 / 409 / 422."""
    try:
        action(session, *args)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except services.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _bookcases(session)


@router.get("/bookcases", response_model=list[BookcaseOut], tags=["shelves"])
def list_bookcases(session: SessionDep) -> list[BookcaseOut]:
    """Every physical library with its shelves and the books on them, left to right."""
    return _bookcases(session)


@router.post("/bookcases", response_model=list[BookcaseOut], status_code=201, tags=["shelves"])
def create_bookcase(data: BookcaseCreate, session: SessionDep) -> list[BookcaseOut]:
    """Add a physical library (at most 10, with 1 to 5 shelves each)."""
    return _shelf_change(session, shelves.create_bookcase, data)


@router.patch("/bookcases/{bookcase_id}", response_model=list[BookcaseOut], tags=["shelves"])
def update_bookcase(
    bookcase_id: int, data: BookcaseUpdate, session: SessionDep
) -> list[BookcaseOut]:
    """Rename a library or change its number of shelves."""

    def change(session: Session) -> None:
        shelves.update_bookcase(session, shelves.get_bookcase(session, bookcase_id), data)

    return _shelf_change(session, change)


@router.delete("/bookcases/{bookcase_id}", response_model=list[BookcaseOut], tags=["shelves"])
def delete_bookcase(bookcase_id: int, session: SessionDep) -> list[BookcaseOut]:
    """Delete a library; its books stay in the collection, off the shelves."""

    def change(session: Session) -> None:
        shelves.delete_bookcase(session, shelves.get_bookcase(session, bookcase_id))

    return _shelf_change(session, change)


@router.get("/shelves/available", response_model=list[ShelvedCopy], tags=["shelves"])
def available_copies(session: SessionDep) -> list[ShelvedCopy]:
    """Physical copies that are on no shelf yet."""
    return [shelves.shelved_copy(copy) for copy in shelves.available_copies(session)]


@router.post("/shelves/{shelf_id}/copies", response_model=list[BookcaseOut], tags=["shelves"])
def place_copies(shelf_id: int, data: ShelfPlacement, session: SessionDep) -> list[BookcaseOut]:
    """Put copies on a shelf (moving them if they stand elsewhere), in the order given."""

    def change(session: Session) -> None:
        shelf = shelves.get_shelf(session, shelf_id)
        shelves.place_copies(session, shelf, data.copy_ids, data.position)

    return _shelf_change(session, change)


@router.delete("/copies/{copy_id}/shelf", response_model=list[BookcaseOut], tags=["shelves"])
def unshelve_copy(copy_id: int, session: SessionDep) -> list[BookcaseOut]:
    """Take a copy off its shelf."""
    shelves.unshelve(_copy_or_404(session, copy_id))
    return _bookcases(session)


# ---------------------------------------------------------------- facets ---


# --------------------------------------------------------------- authors ---


def _author_or_404(session: Session, author_id: int):
    try:
        return services.get_author(session, author_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Author not found") from exc


@router.get("/authors", response_model=list[AuthorOut], tags=["authors"])
def list_authors(session: SessionDep) -> list[AuthorOut]:
    """Authors with their number of books, details, photo, age and genres."""
    return services.list_authors(session)


@router.get("/authors/{author_id}", response_model=AuthorOut, tags=["authors"])
def get_author(author_id: int, session: SessionDep) -> AuthorOut:
    """One author. Their books come from ``GET /books?author=<name>``."""
    return services.author_out(session, _author_or_404(session, author_id))


@router.patch("/authors/{author_id}", response_model=AuthorOut, tags=["authors"])
def update_author(author_id: int, data: AuthorUpdate, session: SessionDep) -> AuthorOut:
    author = _author_or_404(session, author_id)
    try:
        services.update_author(session, author, data)
    except services.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return services.author_out(session, author)


@router.put(
    "/authors/{author_id}/photo",
    response_model=AuthorOut,
    tags=["authors"],
    openapi_extra={
        "requestBody": {
            "required": True,
            "description": "The image itself (not a form): JPEG, PNG, WebP, GIF or AVIF. "
            "It must be square.",
            "content": {"image/*": {"schema": {"type": "string", "format": "binary"}}},
        }
    },
)
async def set_author_photo(
    author_id: int, request: Request, session: SessionDep, settings: SettingsDep
) -> AuthorOut:
    """Upload the author's photo. Only square images are accepted (shown as circles)."""
    author = _author_or_404(session, author_id)
    data = await request.body()
    try:
        photos.save(author, data, settings.photos_dir, request.headers.get("content-type", ""))
    except photos.PhotoError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    session.flush()
    return services.author_out(session, author)


@router.delete("/authors/{author_id}/photo", response_model=AuthorOut, tags=["authors"])
def delete_author_photo(author_id: int, session: SessionDep, settings: SettingsDep) -> AuthorOut:
    author = _author_or_404(session, author_id)
    photos.remove(author, settings.photos_dir)
    session.flush()
    return services.author_out(session, author)


@router.get("/publishers", response_model=list[PublisherOut], tags=["facets"])
def list_publishers(session: SessionDep) -> list[PublisherOut]:
    """Publishers named by books or described by an import, with their book counts."""
    return services.list_publishers(session)


@router.get("/tags", response_model=list[NameCount], tags=["facets"])
def list_tags(session: SessionDep) -> list[NameCount]:
    return services.list_tags(session)


@router.get("/owners", response_model=list[NameCount], tags=["facets"])
def list_owners(session: SessionDep) -> list[NameCount]:
    return services.list_owners(session)


@router.get("/stats", response_model=Stats, tags=["facets"])
def get_stats(session: SessionDep) -> Stats:
    return services.stats(session)


@router.get("/metrics", response_model=Metrics, tags=["facets"])
def get_metrics(session: SessionDep) -> Metrics:
    """Reading patterns and progress, from the pages read each day and the finished books."""
    return metrics.metrics(session)


# ---------------------------------------------------------------- budget ---


def _cart_or_404(session: Session, cart_id: int):
    try:
        return budget.get_cart(session, cart_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Cart not found") from exc


def _cart_item_or_404(session: Session, item_id: int):
    try:
        return budget.get_item(session, item_id)
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail="Cart item not found") from exc


def _cart_change(action, *args, **kwargs) -> CartOut:
    """Run a budget change, turning its errors into 404 / 409 / 422 answers."""
    try:
        return budget.cart_out(action(*args, **kwargs))
    except services.NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except services.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/carts", response_model=list[CartOut], tags=["budget"])
def list_carts(session: SessionDep) -> list[CartOut]:
    """Cart history: saved and bought carts, newest first."""
    return [budget.cart_out(cart) for cart in budget.history(session)]


@router.get("/carts/active", response_model=CartOut | None, tags=["budget"])
def get_active_cart(session: SessionDep) -> CartOut | None:
    """The cart being filled, or ``null`` when there is none."""
    cart = budget.active_cart(session)
    return budget.cart_out(cart) if cart else None


@router.post("/carts/active/items", response_model=CartOut, status_code=201, tags=["budget"])
def add_to_cart(data: CartItemCreate, session: SessionDep) -> CartOut:
    """Add a book to the active cart (created if needed). Owned books are allowed."""
    return _cart_change(budget.add_item, session, data)


@router.get("/carts/{cart_id}", response_model=CartOut, tags=["budget"])
def get_cart(cart_id: int, session: SessionDep) -> CartOut:
    return budget.cart_out(_cart_or_404(session, cart_id))


@router.patch("/carts/{cart_id}", response_model=CartOut, tags=["budget"])
def update_cart(cart_id: int, data: CartUpdate, session: SessionDep) -> CartOut:
    return _cart_change(budget.update_cart, session, _cart_or_404(session, cart_id), data)


@router.post("/carts/{cart_id}/save", response_model=CartOut, tags=["budget"])
def save_cart(cart_id: int, session: SessionDep) -> CartOut:
    """Keep the active cart; its books become not owned (wishlist)."""
    return _cart_change(budget.save_cart, session, _cart_or_404(session, cart_id))


@router.post("/carts/{cart_id}/buy", response_model=CartOut, tags=["budget"])
def buy_cart(cart_id: int, session: SessionDep, settings: SettingsDep) -> CartOut:
    """Mark the cart as bought (it stays in the history); its books become owned."""
    cart = _cart_or_404(session, cart_id)
    return _cart_change(budget.buy_cart, session, cart, owner=settings.default_owner)


@router.post("/carts/{cart_id}/edit", response_model=CartOut, tags=["budget"])
def edit_cart(cart_id: int, session: SessionDep) -> CartOut:
    """Reopen a saved cart as the active one."""
    return _cart_change(budget.edit_cart, session, _cart_or_404(session, cart_id))


@router.delete("/carts/{cart_id}", status_code=204, tags=["budget"])
def delete_cart(cart_id: int, session: SessionDep) -> Response:
    """Delete a cart. If it was ever saved, its books become not owned (wishlist)."""
    budget.delete_cart(session, _cart_or_404(session, cart_id))
    return Response(status_code=204)


@router.patch("/cart-items/{item_id}", response_model=CartOut, tags=["budget"])
def update_cart_item(item_id: int, data: CartItemUpdate, session: SessionDep) -> CartOut:
    return _cart_change(budget.update_item, session, _cart_item_or_404(session, item_id), data)


@router.delete("/cart-items/{item_id}", response_model=CartOut, tags=["budget"])
def remove_cart_item(item_id: int, session: SessionDep) -> CartOut:
    return _cart_change(budget.remove_item, session, _cart_item_or_404(session, item_id))


# ---------------------------------------------------------------- lookup ---


@router.get("/lookup/isbn/{isbn}", response_model=BookCreate, tags=["lookup"])
def lookup_isbn(isbn: str, request: Request, settings: SettingsDep) -> BookCreate:
    if not settings.openlibrary:
        raise HTTPException(status_code=403, detail="Open Library lookups are disabled")
    normalized = isbn_utils.normalize(isbn)
    if normalized is None:
        raise HTTPException(status_code=422, detail="Not a valid ISBN")
    fetch = getattr(request.app.state, "openlibrary_fetch", None) or openlibrary._fetch_json
    try:
        found = openlibrary.lookup_isbn(normalized, fetch=fetch)
    except openlibrary.OpenLibraryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    if not found or not found.get("title"):
        raise HTTPException(status_code=404, detail="ISBN not found on Open Library")
    return BookCreate.model_validate(found)


# ---------------------------------------------------------------- covers ---


@router.get("/covers", response_model=CoverStatus, tags=["covers"])
def cover_status(session: SessionDep, settings: SettingsDep) -> CoverStatus:
    """How many book covers have a local copy."""
    books = session.scalars(select(Book)).unique().all()
    saved = sum(1 for book in books if book.cover_file)
    pending = sum(1 for book in books if covers.needs_download(book, settings))
    missing = sum(1 for book in books if covers.unavailable(book, settings))
    return CoverStatus(
        folder=str(settings.covers_dir), saved=saved, pending=pending, unavailable=missing
    )


@router.post("/covers/download", status_code=202, tags=["covers"])
def download_covers(
    request: Request, background: BackgroundTasks, session: SessionDep
) -> dict[str, str]:
    """Download every missing cover in the background."""
    _save_covers_later(request, background, session)
    return {"status": "started"}


# ---------------------------------------------------------------- backup ---


@router.get("/backup", response_class=FileResponse, tags=["backup"])
def download_backup(settings: SettingsDep, background: BackgroundTasks) -> FileResponse:
    """The whole library as it is right now, in a zip like the one saved on closing: the
    database, the covers and the author photos. To go back to it, close Persephone and unzip
    it into the library's folder (``local/``)."""
    database = settings.database_file
    if database is None:
        raise HTTPException(status_code=404, detail="There is no database file to back up")
    handle, name = tempfile.mkstemp(prefix="persephone-backup-", suffix=".zip")
    os.close(handle)
    path = Path(name)
    try:
        backup.write_backup(settings, database, path)
    except BaseException:
        path.unlink()
        raise
    background.add_task(path.unlink)  # once it has been sent
    return FileResponse(
        path,
        media_type="application/zip",
        filename=backup.file_name(dt.date.today()),
        headers={"Cache-Control": "no-store"},
    )


@router.get("/export", tags=["backup"])
def export_data(
    session: SessionDep, settings: SettingsDep, owner: str | None = None
) -> JSONResponse:
    payload = userdata.export_data(session, owner=owner, photos_dir=settings.photos_dir)
    filename = userdata.default_filename(owner, dt.date.today())
    return JSONResponse(
        payload, headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


@router.post("/import", response_model=ImportSummary, tags=["backup"])
def import_data(
    payload: Annotated[dict[str, Any] | list[Any], Body()],
    session: SessionDep,
    settings: SettingsDep,
    request: Request,
    background: BackgroundTasks,
) -> ImportSummary:
    """Restore a file made by ``/api/export`` (or ``make export-data``)."""
    try:
        summary = userdata.import_data(
            session,
            payload,
            default_owner=settings.default_owner,
            photos_dir=settings.photos_dir,
        )
    except userdata.FormatError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _save_covers_later(request, background, session)
    return summary


async def _uploaded_file(request: Request) -> bytes:
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_IMPORT_BYTES:
            limit = MAX_IMPORT_BYTES // (1024 * 1024)
            raise HTTPException(status_code=413, detail=f"The file is larger than {limit} MB")
    return bytes(data)


@router.post(
    "/import/file",
    response_model=ImportSummary,
    tags=["backup"],
    openapi_extra={
        "requestBody": {
            "required": True,
            "description": "The CSV file itself (not a form).",
            "content": {"text/csv": {"schema": {"type": "string", "format": "binary"}}},
        }
    },
)
def import_csv(
    name: Annotated[str, Query(description="File name, ending in .csv")],
    data: Annotated[bytes, Depends(_uploaded_file)],
    session: SessionDep,
    settings: SettingsDep,
    request: Request,
    background: BackgroundTasks,
) -> ImportSummary:
    """Add books from a Goodreads export or any CSV file. Existing books keep their edits."""
    if not name.lower().endswith(".csv"):
        raise HTTPException(status_code=422, detail="Only .csv files can be imported here")
    try:
        summary = importer.import_bytes(session, name, data, default_owner=settings.default_owner)
    except (UnicodeDecodeError, csv.Error) as exc:
        raise HTTPException(status_code=422, detail=f"{name} is not a valid CSV file") from exc
    _save_covers_later(request, background, session)
    return summary
