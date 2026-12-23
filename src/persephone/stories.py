"""Writing tab: your own stories and the comments next to them."""

from __future__ import annotations

import json
from collections.abc import Iterable

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from persephone import mentions
from persephone.models import Comment, Story, utcnow
from persephone.schemas import (
    Block,
    CommentCreate,
    CommentOut,
    CommentUpdate,
    StoryCreate,
    StoryOut,
    StoryRecord,
    StorySummary,
    StoryUpdate,
)
from persephone.services import ConflictError, NotFoundError

# --------------------------------------------------------------- content ---


def dump_blocks(blocks: Iterable[Block]) -> str:
    """The stored form of a text: compact JSON, without the default values."""
    data = [block.model_dump(mode="json", exclude_defaults=True) for block in blocks]
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def load_blocks(story: Story) -> list[Block]:
    return [Block.model_validate(block) for block in json.loads(story.content)]


def _renumber_marks(blocks: list[Block], ids: dict[int, int]) -> None:
    """Keep only the comments in ``ids``, under their new ids."""
    for block in blocks:
        for run in block.runs:
            run.comments = sorted({ids[id_] for id_ in run.comments if id_ in ids})


def count_words(content: str) -> int:
    blocks = json.loads(content)
    # Runs split words ("un**believ**able"), so they are joined first.
    return sum(
        len("".join(run["text"] for run in block.get("runs", [])).split()) for block in blocks
    )


# --------------------------------------------------------------- stories ---


def get_story(session: Session, story_id: int) -> Story:
    story = session.get(Story, story_id)
    if story is None:
        raise NotFoundError(f"story {story_id} not found")
    return story


def list_stories(session: Session) -> list[StorySummary]:
    """Every story, the last one you worked on first."""
    stories = session.scalars(
        select(Story)
        .options(selectinload(Story.comments))
        .order_by(Story.updated_at.desc(), Story.id.desc())
    )
    return [
        StorySummary(
            id=story.id,
            title=story.title,
            words=count_words(story.content),
            comments=sum(not c.todo for c in story.comments),
            todos=sum(c.todo for c in story.comments),
            todos_done=sum(c.done for c in story.comments),
            created_at=story.created_at,
            updated_at=story.updated_at,
        )
        for story in stories
    ]


def story_out(story: Story) -> StoryOut:
    return StoryOut(
        id=story.id,
        title=story.title,
        content=load_blocks(story),
        revision=story.revision,
        created_at=story.created_at,
        updated_at=story.updated_at,
    )


def create_story(session: Session, data: StoryCreate) -> Story:
    story = Story(title=data.title)
    session.add(story)
    session.flush()
    return story


def update_story(session: Session, story: Story, data: StoryUpdate) -> Story:
    if data.content is not None:
        if data.revision is not None and data.revision != story.revision:
            raise ConflictError("This story was changed somewhere else, maybe in another tab")
        _renumber_marks(data.content, {c.id: c.id for c in story.comments})
        story.content = dump_blocks(data.content)
        story.revision += 1
    if data.title is not None:
        story.title = data.title
    story.updated_at = utcnow()
    session.flush()
    return story


def delete_story(session: Session, story: Story) -> None:
    session.delete(story)
    session.flush()


# -------------------------------------------------------------- comments ---


def get_comment(session: Session, comment_id: int) -> Comment:
    comment = session.get(Comment, comment_id)
    if comment is None:
        raise NotFoundError(f"comment {comment_id} not found")
    return comment


def comment_out(session: Session, comment: Comment) -> CommentOut:
    return mentions.comments_out(session, [comment])[0]


def _tidy(session: Session, text: str) -> str:
    return mentions.tidy(mentions.build_index(session), text) if "@" in text else text


def add_comment(session: Session, story: Story, data: CommentCreate) -> Comment:
    comment = Comment(text=_tidy(session, data.text), todo=data.todo, done=data.todo and data.done)
    story.comments.append(comment)
    story.updated_at = utcnow()
    session.flush()
    return comment


def update_comment(session: Session, comment: Comment, data: CommentUpdate) -> Comment:
    changes = data.model_dump(exclude_unset=True)
    if "text" in changes:
        changes["text"] = _tidy(session, changes["text"])
    for name, value in changes.items():
        setattr(comment, name, value)
    if not comment.todo:
        comment.done = False
    comment.story.updated_at = utcnow()
    session.flush()
    return comment


def delete_comment(session: Session, comment: Comment) -> None:
    """Remove a comment, and its mark from the text."""
    story = comment.story
    story.comments.remove(comment)  # delete-orphan removes it
    blocks = load_blocks(story)
    _renumber_marks(blocks, {c.id: c.id for c in story.comments})
    story.content = dump_blocks(blocks)  # the same text: open tabs can still save theirs
    story.updated_at = utcnow()
    session.flush()


# --------------------------------------------------------------- backups ---


def export_stories(session: Session) -> list[dict]:
    stories = session.scalars(
        select(Story).options(selectinload(Story.comments)).order_by(Story.id)
    )
    return [
        {
            "uid": story.uid,
            "title": story.title,
            "created_at": story.created_at.isoformat(),
            "updated_at": story.updated_at.isoformat(),
            "content": json.loads(story.content),
            "comments": [
                {
                    "id": c.id,
                    "text": c.text,
                    "todo": c.todo,
                    "done": c.done,
                    "created_at": c.created_at.isoformat(),
                    "updated_at": c.updated_at.isoformat(),
                }
                for c in story.comments
            ],
        }
        for story in stories
    ]


def import_stories(session: Session, records: list[StoryRecord]) -> dict[str, int]:
    """Restore stories from a backup; return how many were created, updated and unchanged.

    A story that is already here is replaced, comments included, only if the backup's
    is newer: restoring an old backup never takes away what you wrote since.
    """
    counts = {"created": 0, "updated": 0, "unchanged": 0}
    restored: list[tuple[Story, StoryRecord]] = []
    for record in records:
        story = session.scalar(select(Story).where(Story.uid == record.uid))
        if story is None:
            story = Story(uid=record.uid, title=record.title)
            session.add(story)
            counts["created"] += 1
        elif record.updated_at > story.updated_at:
            story.comments.clear()
            counts["updated"] += 1
        else:
            counts["unchanged"] += 1
            continue
        restored.append((story, record))
    session.flush()

    # Comments keep their ids unless another comment has them.
    ids: dict[int, int] = {}
    added: list[Comment] = []
    for story, record in restored:
        for data in record.comments:
            comment = Comment(
                story_id=story.id,
                text=data.text,
                todo=data.todo,
                done=data.todo and data.done,
                created_at=data.created_at,
                updated_at=data.updated_at,
            )
            if session.scalar(select(func.count()).where(Comment.id == data.id)) == 0:
                comment.id = data.id
            session.add(comment)
            session.flush()
            ids[data.id] = comment.id
            added.append(comment)
    for comment in added:
        # Keep the dates: changing the text would set updated_at to now.
        updated_at = comment.updated_at
        comment.text = mentions.renumber(comment.text, ids)
        comment.updated_at = updated_at
    for story, record in restored:
        own = {data.id: ids[data.id] for data in record.comments}
        _renumber_marks(record.content, own)
        story.title = record.title
        story.content = dump_blocks(record.content)
        story.revision = (story.revision or 0) + 1
        story.created_at = record.created_at
        story.updated_at = record.updated_at
    session.flush()
    session.expire_all()
    return counts
