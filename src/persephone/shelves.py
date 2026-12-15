"""Physical libraries for the Shelves tab.

A :class:`Bookcase` has 1 to 5 shelves, and there can be up to 10 of them.
Physical copies (not e-books or audiobooks) stand on at most one shelf, in a
left-to-right order kept in ``Copy.shelf_position``.
"""

from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from persephone.models import Book, BookAuthor, Bookcase, Copy, Shelf
from persephone.schemas import (
    MAX_BOOKCASES,
    BookcaseCreate,
    BookcaseOut,
    BookcaseUpdate,
    ShelfOut,
    ShelvedCopy,
)
from persephone.services import PHYSICAL_FORMATS, ConflictError, NotFoundError


def _copy_options():
    return (joinedload(Copy.book).selectinload(Book.author_links).joinedload(BookAuthor.author),)


def list_bookcases(session: Session) -> list[Bookcase]:
    return list(
        session.scalars(
            select(Bookcase)
            .options(
                selectinload(Bookcase.shelves).selectinload(Shelf.copies).options(*_copy_options())
            )
            .order_by(Bookcase.id)
        ).unique()
    )


def get_bookcase(session: Session, bookcase_id: int) -> Bookcase:
    bookcase = session.get(Bookcase, bookcase_id)
    if bookcase is None:
        raise NotFoundError(f"library {bookcase_id} not found")
    return bookcase


def get_shelf(session: Session, shelf_id: int) -> Shelf:
    shelf = session.get(Shelf, shelf_id)
    if shelf is None:
        raise NotFoundError(f"shelf {shelf_id} not found")
    return shelf


def _default_name(session: Session) -> str:
    taken = {name.casefold() for name in session.scalars(select(Bookcase.name))}
    number = 1
    while f"library {number}" in taken:
        number += 1
    return f"Library {number}"


def create_bookcase(session: Session, data: BookcaseCreate) -> Bookcase:
    count = session.scalar(select(func.count(Bookcase.id))) or 0
    if count >= MAX_BOOKCASES:
        raise ConflictError(f"you can have at most {MAX_BOOKCASES} libraries")
    bookcase = Bookcase(
        name=data.name or _default_name(session),
        shelves=[Shelf(position=i) for i in range(data.shelves)],
    )
    session.add(bookcase)
    session.flush()
    return bookcase


def _renumber(shelf: Shelf, copies: Sequence[Copy]) -> None:
    for position, copy in enumerate(copies):
        copy.shelf = shelf
        copy.shelf_position = position


def update_bookcase(session: Session, bookcase: Bookcase, data: BookcaseUpdate) -> Bookcase:
    changes = data.model_dump(exclude_unset=True)
    if changes.get("name"):
        bookcase.name = changes["name"]
    wanted = changes.get("shelves")
    if wanted is not None:
        shelves = list(bookcase.shelves)
        if wanted > len(shelves):
            for position in range(len(shelves), wanted):
                bookcase.shelves.append(Shelf(position=position))
        elif wanted < len(shelves):
            # The books of the removed shelves go to the end of the new bottom shelf.
            keep, drop = shelves[:wanted], shelves[wanted:]
            bottom = keep[-1]
            moved = [copy for shelf in drop for copy in shelf.copies]
            _renumber(bottom, [*bottom.copies, *moved])
            session.flush()
            for shelf in drop:
                bookcase.shelves.remove(shelf)  # delete-orphan removes it
    session.flush()
    return bookcase


def delete_bookcase(session: Session, bookcase: Bookcase) -> None:
    """Delete a library. Its books stay in the collection, off the shelves."""
    for shelf in bookcase.shelves:
        for copy in list(shelf.copies):
            unshelve(copy)
    session.flush()
    session.delete(bookcase)
    session.flush()


def unshelve(copy: Copy) -> None:
    copy.shelf = None
    copy.shelf_position = None


def place_copies(
    session: Session, shelf: Shelf, copy_ids: Sequence[int], position: int | None = None
) -> None:
    """Put copies on ``shelf``, in this order, starting at ``position`` (default: the end).

    Copies already on a shelf (this one included) are moved.
    """
    ids = list(dict.fromkeys(copy_ids))
    found = {copy.id: copy for copy in session.scalars(select(Copy).where(Copy.id.in_(ids)))}
    missing = [i for i in ids if i not in found]
    if missing:
        raise NotFoundError(f"copy {missing[0]} not found")
    copies = [found[i] for i in ids]
    for copy in copies:
        if copy.format not in PHYSICAL_FORMATS:
            raise ValueError("only physical copies (not e-books or audiobooks) go on a shelf")

    moving = set(ids)
    for copy in copies:
        old = copy.shelf
        if old is not None and old is not shelf:
            unshelve(copy)
            _renumber(old, [c for c in old.copies if c.id not in moving])
    staying = [c for c in shelf.copies if c.id not in moving]
    at = len(staying) if position is None else min(position, len(staying))
    _renumber(shelf, [*staying[:at], *copies, *staying[at:]])
    session.flush()


def available_copies(session: Session) -> list[Copy]:
    """Physical copies that are on no shelf yet, by title."""
    return list(
        session.scalars(
            select(Copy)
            .join(Book, Book.id == Copy.book_id)
            .options(*_copy_options())
            .where(Copy.shelf_id.is_(None), Copy.format.in_(PHYSICAL_FORMATS))
            .order_by(func.lower(Book.title), Copy.id)
        ).unique()
    )


def shelved_copy(copy: Copy) -> ShelvedCopy:
    book = copy.book
    return ShelvedCopy(
        copy_id=copy.id,
        book_id=book.id,
        title=book.title,
        authors=book.authors,
        isbn=book.isbn,
        pages=book.pages,
        cover_url=book.cover_url,
        local_cover=book.local_cover,
        format=copy.format,
        owner=copy.owner,
        lent_to=copy.lent_to,
    )


def bookcase_out(bookcase: Bookcase) -> BookcaseOut:
    return BookcaseOut(
        id=bookcase.id,
        name=bookcase.name,
        shelves=[
            ShelfOut(
                id=shelf.id,
                position=shelf.position,
                books=[shelved_copy(copy) for copy in shelf.copies],
            )
            for shelf in bookcase.shelves
        ],
    )
