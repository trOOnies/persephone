"""What comments can point to: ``@author:"Jane Austen"`` and ``#12``.

Mentions are kept in the comment's text by name, so they can be read (and typed)
as they are and survive a backup. Renaming something rewrites its mentions.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from persephone.models import Author, Book, BookAuthor, Character, Comment
from persephone.schemas import CommentOut, CommentPart, MentionKind, MentionTarget

PREVIEW_LENGTH = 140

_KINDS = "|".join(kind.value for kind in MentionKind)
#: @kind:"name", where \" is a quote in the name; and #12.
_TOKEN = re.compile(
    rf'(?<!\w)@(?P<kind>{_KINDS}):"(?P<name>(?:[^"\\\n]|\\.)+)"|(?<![\w&#/])#(?P<comment>\d+)\b',
    re.IGNORECASE,
)
#: @author:Jane Austen, as typed by hand: where the name ends depends on the library.
_UNQUOTED = re.compile(rf"(?<!\w)@(?P<kind>{_KINDS}):[ ]?(?P<rest>[^\s\"][^\n@]*)", re.IGNORECASE)

Key = tuple[MentionKind, int]


def write_mention(kind: MentionKind, name: str) -> str:
    escaped = name.replace("\\", "\\\\").replace('"', '\\"')
    return f'@{kind.value}:"{escaped}"'


def _read_name(quoted: str) -> str:
    return re.sub(r"\\(.)", r"\1", quoted)


@dataclass
class Index:
    """Everything that can be mentioned, by name."""

    targets: list[MentionTarget] = field(default_factory=list)
    by_name: dict[tuple[MentionKind, str], Key] = field(default_factory=dict)
    by_key: dict[Key, MentionTarget] = field(default_factory=dict)
    series_of: dict[int, Key] = field(default_factory=dict)  # by book id

    def find(self, kind: MentionKind, name: str) -> MentionTarget | None:
        key = self.by_name.get((kind, name.casefold()))
        return self.by_key[key] if key else None

    def add(self, kind: MentionKind, id_: int, names: list[str], detail: str) -> None:
        """Add a target under the first of ``names`` that nothing else has.

        If every name is taken (the same edition twice, say) it cannot be told
        apart from the other one, so it is left out.
        """
        key = (kind, id_)
        for name in names:
            if self.by_name.setdefault((kind, name.casefold()), key) == key:
                target = MentionTarget(kind=kind, id=id_, name=name, detail=detail)
                self.targets.append(target)
                self.by_key[key] = target
                break
        # The longer names work too: they keep working if the short one is freed.
        for name in names:
            if key in self.by_key:
                self.by_name.setdefault((kind, name.casefold()), key)


def build_index(session: Session) -> Index:
    index = Index()
    for author in session.scalars(select(Author).order_by(Author.id)):
        index.add(MentionKind.AUTHOR, author.id, [author.name], author.origin or "")

    books = session.scalars(
        select(Book)
        .options(selectinload(Book.author_links).joinedload(BookAuthor.author))
        .order_by(Book.id)
    ).all()
    series: dict[str, list[Book]] = {}
    for book in books:
        byline = ", ".join(book.authors)
        extra = [str(v) for v in (byline, book.published_year) if v]
        names = [book.title]
        names += [f"{book.title} ({', '.join(extra[:n])})" for n in range(1, len(extra) + 1)]
        index.add(MentionKind.BOOK, book.id, names, byline)
        if book.series:
            series.setdefault(book.series.casefold(), []).append(book)
    for members in series.values():
        key = (MentionKind.SERIES, members[0].id)
        count = f"{len(members)} book{'' if len(members) == 1 else 's'}"
        index.add(*key, [members[0].series], count)
        index.series_of.update((book.id, key) for book in members)

    characters = select(Character).options(selectinload(Character.books)).order_by(Character.id)
    for character in session.scalars(characters):
        titles = [book.title for book in character.books]
        names = [character.name, *(f"{character.name} ({title})" for title in titles)]
        index.add(MentionKind.CHARACTER, character.id, names, ", ".join(titles))
    return index


def tidy(index: Index, text: str) -> str:
    """Put quotes around the names typed without them: ``@author:Jane Austen``.

    The longest name that exists wins; a name nobody has is left as it is.
    """

    def quote(match: re.Match[str]) -> str:
        kind, rest = MentionKind(match["kind"].lower()), match["rest"]
        ends = [m.end() for m in re.finditer(r"\w\b|[^\w\s](?=\s|$)", rest)]
        for end in reversed(ends):
            target = index.find(kind, rest[:end])
            if target is not None:
                return write_mention(kind, target.name) + rest[end:]
        return match[0]

    return _UNQUOTED.sub(quote, text)


def _preview(text: str) -> str:
    text = " ".join(
        _TOKEN.sub(lambda m: _read_name(m["name"]) if m["name"] else m[0], text).split()
    )
    return text if len(text) <= PREVIEW_LENGTH else text[: PREVIEW_LENGTH - 1].rstrip() + "…"


def comments_out(session: Session, comments: list[Comment]) -> list[CommentOut]:
    """Comments with their text split into plain text, mentions and quoted comments."""
    tokens = [m for comment in comments for m in _TOKEN.finditer(comment.text)]
    index = build_index(session) if any(m["kind"] for m in tokens) else Index()
    wanted = {int(m["comment"]) for m in tokens if m["comment"] and len(m["comment"]) < 16}
    quoted = {c.id: c for c in session.scalars(select(Comment).where(Comment.id.in_(wanted)))}

    def part(match: re.Match[str]) -> CommentPart:
        if match["comment"]:
            other = quoted.get(int(match["comment"]))
            return CommentPart(
                type="comment",
                text=match[0],
                id=other and other.id,
                story_id=other and other.story_id,
                preview=other and _preview(other.text),
            )
        kind, name = MentionKind(match["kind"].lower()), _read_name(match["name"])
        target = index.find(kind, name)
        return CommentPart(
            type="mention",
            kind=kind,
            text=target.name if target else name,
            id=target and target.id,
        )

    def parts(text: str) -> Iterator[CommentPart]:
        at = 0
        for match in _TOKEN.finditer(text):
            if match.start() > at:
                yield CommentPart(type="text", text=text[at : match.start()])
            yield part(match)
            at = match.end()
        if at < len(text):
            yield CommentPart(type="text", text=text[at:])

    return [
        CommentOut(
            id=c.id,
            story_id=c.story_id,
            text=c.text,
            todo=c.todo,
            done=c.done,
            parts=list(parts(c.text)),
            created_at=c.created_at,
            updated_at=c.updated_at,
        )
        for c in comments
    ]


def renumber(text: str, ids: dict[int, int]) -> str:
    """Point ``#12`` to the new ids of restored comments."""

    def replace(match: re.Match[str]) -> str:
        if not match["comment"]:
            return match[0]
        return f"#{ids.get(int(match['comment']), match['comment'])}"

    return _TOKEN.sub(replace, text)


@contextmanager
def kept_up_to_date(session: Session) -> Iterator[None]:
    """Rewrite the mentions of whatever the block renames, so they are not lost."""
    comments = session.scalars(select(Comment).where(Comment.text.contains("@"))).all()
    if not comments:
        yield
        return
    before = build_index(session)
    yield
    session.flush()
    session.expire_all()
    after = build_index(session)

    def replace(match: re.Match[str]) -> str:
        if not match["kind"]:
            return match[0]
        kind, name = MentionKind(match["kind"].lower()), _read_name(match["name"])
        old, new = before.find(kind, name), after.find(kind, name)
        if old is None or (new is not None and new.id == old.id):
            return match[0]
        key = (kind, old.id)
        if kind is MentionKind.SERIES:
            # Its name changes book by book: only the last one takes the mentions along.
            if new is not None or old.id not in after.series_of:
                return match[0]
            key = after.series_of[old.id]
        target = after.by_key.get(key)
        return write_mention(kind, target.name) if target else match[0]

    for comment in comments:
        text = _TOKEN.sub(replace, comment.text)
        if text != comment.text:
            comment.text = text
    session.flush()
