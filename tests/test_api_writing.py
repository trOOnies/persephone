from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from persephone.config import Settings, sqlite_url
from persephone.web import create_app

TEXT = [
    {"type": "heading", "runs": [{"text": "One"}]},
    {
        "runs": [
            {"text": "It was "},
            {"text": "un", "bold": True},
            {"text": "believ", "italic": True, "highlight": "yellow"},
            {"text": "able."},
        ]
    },
    {"type": "break"},
]


@pytest.fixture
def story(client):
    return client.post("/api/stories", json={"title": "The Pomegranate"}).json()


@pytest.fixture
def comment(client, story):
    """Add a comment to the story and return its JSON."""

    def _comment(text, **fields):
        url = f"/api/stories/{story['id']}/comments"
        response = client.post(url, json={"text": text, **fields})
        assert response.status_code == 201, response.text
        return response.json()

    return _comment


def save(client, story, **data):
    return client.patch(f"/api/stories/{story['id']}", json=data)


def comments(client, story):
    return client.get(f"/api/stories/{story['id']}/comments").json()


# --------------------------------------------------------------- stories ---


def test_write_a_story(client, story):
    assert (story["title"], story["content"], story["revision"]) == ("The Pomegranate", [], 0)
    saved = save(client, story, content=TEXT, revision=0).json()
    assert saved["revision"] == 1
    blocks = client.get(f"/api/stories/{story['id']}").json()["content"]
    assert [b["type"] for b in blocks] == ["heading", "paragraph", "break"]
    assert blocks[1]["runs"][2] == {
        "text": "believ",
        "bold": False,
        "italic": True,
        "underline": False,
        "strike": False,
        "highlight": "yellow",
        "comments": [],
    }
    assert save(client, story, title=" Six   seeds ").json()["title"] == "Six seeds"
    listed = client.get("/api/stories").json()
    assert [(s["title"], s["words"]) for s in listed] == [("Six seeds", 4)]
    assert client.delete(f"/api/stories/{story['id']}").status_code == 204
    assert client.get(f"/api/stories/{story['id']}").status_code == 404


def test_another_tab_does_not_overwrite_the_text(client, story):
    save(client, story, content=TEXT, revision=0)
    response = save(client, story, content=[], revision=0)
    assert response.status_code == 409
    assert len(client.get(f"/api/stories/{story['id']}").json()["content"]) == 3
    assert save(client, story, content=[]).status_code == 200  # on purpose


@pytest.mark.parametrize(
    "data",
    [
        {"title": " "},
        {"title": None},
        {"content": None},
        {"content": [{"type": "script", "runs": []}]},
        {"content": [{"runs": [{"text": "x", "highlight": "url(//evil)"}]}]},
    ],
)
def test_invalid_stories(client, story, data):
    assert save(client, story, **data).status_code == 422


# -------------------------------------------------------------- comments ---


def test_comments_and_todos(client, story, comment):
    note = comment("  Nice opening ")
    todo = comment("Check the date", todo=True)
    assert note["text"] == "Nice opening"
    assert note["id"] != todo["id"]
    assert not note["todo"]
    assert not comment("Not a TODO", done=True)["done"]

    url = f"/api/comments/{todo['id']}"
    assert client.patch(url, json={"done": True}).json()["done"]
    summary = client.get("/api/stories").json()[0]
    assert (summary["comments"], summary["todos"], summary["todos_done"]) == (2, 1, 1)
    assert not client.patch(url, json={"todo": False}).json()["done"]
    assert client.patch(url, json={"text": ""}).status_code == 422
    assert client.patch(url, json={"done": None}).status_code == 422
    assert client.patch("/api/comments/99", json={"done": True}).status_code == 404


def test_deleted_comments_leave_the_text(client, story, comment):
    one, two = comment("One")["id"], comment("Two")["id"]
    content = [{"runs": [{"text": "Seeds", "comments": [one, two, 99]}]}]
    save(client, story, content=content)
    url = f"/api/stories/{story['id']}"
    assert client.get(url).json()["content"][0]["runs"][0]["comments"] == [one, two]
    client.delete(f"/api/comments/{one}")
    after = client.get(url).json()
    assert after["content"][0]["runs"][0]["comments"] == [two]
    assert after["revision"] == 1  # so an open editor can go on saving


def test_comment_ids_are_never_used_again(client, comment):
    first = comment("One")["id"]
    client.delete(f"/api/comments/{first}")
    assert comment("Two")["id"] > first


def test_quoting_comments(client, story, comment):
    first = comment("Six seeds, not four")
    parts = comment(f"As #{first['id']} says, see #999. Not a&#{first['id']}")["parts"]
    assert [(p["type"], p["text"], p["id"]) for p in parts] == [
        ("text", "As ", None),
        ("comment", f"#{first['id']}", first["id"]),
        ("text", " says, see ", None),
        ("comment", "#999", None),
        ("text", f". Not a&#{first['id']}", None),
    ]
    assert (parts[1]["preview"], parts[1]["story_id"]) == ("Six seeds, not four", story["id"])


# -------------------------------------------------------------- mentions ---


def mentioned(comment):
    return [(p["kind"], p["text"], p["id"]) for p in comment["parts"] if p["type"] == "mention"]


def test_mentions(client, add_book, comment):
    emma = add_book("Emma", authors=["Jane Austen"], series="The Works")
    client.post(f"/api/books/{emma['id']}/characters", json={"name": 'Emma "E" Woodhouse'})
    targets = {t["kind"]: t for t in client.get("/api/mentions").json()}
    assert targets["book"]["detail"] == "Jane Austen"
    assert targets["series"] == {
        "kind": "series",
        "id": emma["id"],
        "name": "The Works",
        "detail": "1 book",
    }
    note = comment(
        '@author:"Jane Austen", @book:"emma" @series:"The Works" '
        '@character:"Emma \\"E\\" Woodhouse" @book:"Nope" me@author:"Jane Austen"'
    )
    assert mentioned(note) == [
        ("author", "Jane Austen", emma["author_ids"][0]),
        ("book", "Emma", emma["id"]),
        ("series", "The Works", emma["id"]),
        ("character", 'Emma "E" Woodhouse', targets["character"]["id"]),
        ("book", "Nope", None),
    ]


@pytest.mark.parametrize(
    ("typed", "stored"),
    [
        ("Like @author:Jane Austen's", 'Like @author:"Jane Austen"\'s'),
        ("@author:jane austen wrote it", '@author:"Jane Austen" wrote it'),
        ("(@Author: Jane)", '(@author:"Jane")'),
        ("@book:Who? Me! now", '@book:"Who? Me!" now'),
        ("@author:Nobody here", "@author:Nobody here"),
        ("me@author:Jane", "me@author:Jane"),
    ],
)
def test_mentions_typed_without_quotes(add_book, comment, typed, stored):
    add_book("Who? Me!", authors=["Jane", "Jane Austen"])
    assert comment(typed)["text"] == stored


def test_books_with_the_same_title(client, add_book, comment):
    first = add_book("Dune", authors=["Frank Herbert"])
    second = add_book("Dune", authors=["Somebody Else"], published_year=2001)
    targets = [t["name"] for t in client.get("/api/mentions").json() if t["kind"] == "book"]
    assert targets == ["Dune", "Dune (Somebody Else)"]
    note = comment('@book:"Dune" @book:"Dune (Somebody Else)" @book:"Dune (Frank Herbert)"')
    assert [m[2] for m in mentioned(note)] == [first["id"], second["id"], first["id"]]


def test_mentions_follow_renames(client, story, add_book, comment):
    first = add_book("Dune", authors=["Frank Herbert"], series="Dune")
    second = add_book("Dune Messiah", authors=["Frank Herbert"], series="Dune")
    character = client.post(f"/api/books/{first['id']}/characters", json={"name": "Paul"}).json()
    comment('@author:"Frank Herbert" @book:"Dune" @series:"Dune" @character:"Paul"')

    def text():
        return comments(client, story)[0]["text"]

    client.patch(f"/api/authors/{first['author_ids'][0]}", json={"name": "F. Herbert"})
    client.patch(f"/api/characters/{character['id']}", json={"name": 'Paul "Muad\'Dib"'})
    client.patch(f"/api/books/{first['id']}", json={"title": "Dune I", "series": "Arrakis"})
    assert text() == (
        '@author:"F. Herbert" @book:"Dune I" @series:"Dune" @character:"Paul \\"Muad\'Dib\\""'
    )
    # The series is still there while a book has the old name.
    client.patch(f"/api/books/{second['id']}", json={"series": "Arrakis"})
    assert '@series:"Arrakis"' in text()
    assert all(m[2] for m in mentioned(comments(client, story)[0]))


# --------------------------------------------------------------- backups ---


def test_backups_bring_back_stories_and_characters(client, story, add_book, comment, tmp_path):
    books = [add_book("Emma"), add_book("Dune"), add_book("Dune Messiah")]
    paul = client.post(
        f"/api/books/{books[1]['id']}/characters", json={"name": "Paul", "description": "Heir"}
    ).json()
    client.post(f"/api/books/{books[2]['id']}/characters", json={"character_id": paul["id"]})
    first = comment("One", todo=True, done=True)["id"]
    second = comment(f'See #{first} and @character:"Paul"')["id"]
    save(client, story, content=[{"runs": [{"text": "Seeds", "comments": [first, second]}]}])
    backup = client.get("/api/export").json()

    # Your writing is not part of a file made for somebody else.
    assert "stories" not in client.get("/api/export", params={"owner": "Ana"}).json()

    # Here, nothing changes; not even with an older copy of the text.
    before = client.get(f"/api/stories/{story['id']}").json()
    assert client.post("/api/import", json=backup).json()["errors"] == []
    save(client, story, content=[{"runs": [{"text": "More seeds"}]}])
    client.post("/api/import", json=backup)
    kept = client.get(f"/api/stories/{story['id']}").json()
    assert kept["content"][0]["runs"][0]["text"] == "More seeds"
    assert len(client.get("/api/stories").json()) == 1
    assert len(client.get("/api/characters").json()) == 1

    # Somewhere else, where those ids are taken.
    other = create_app(Settings(sqlite_url(tmp_path / "other.db"), "Me", openlibrary=False))
    other.state.cover_fetch = lambda url: None
    with TestClient(other, base_url="http://127.0.0.1") as there:
        mine = there.post("/api/stories", json={"title": "Mine"}).json()
        url = f"/api/stories/{mine['id']}/comments"
        taken = there.post(url, json={"text": "Mine"}).json()["id"]
        assert taken == first
        summary = there.post("/api/import", json=backup).json()
        assert (summary["created"], summary["errors"]) == (4, [])
        [paul] = there.get("/api/characters").json()
        assert [b["title"] for b in paul["books"]] == ["Dune", "Dune Messiah"]
        assert paul["description"] == "Heir"
        restored = next(s for s in there.get("/api/stories").json() if s["title"] != "Mine")
        notes = comments(there, restored)
        assert taken not in [c["id"] for c in notes]
        done = next(c for c in notes if c["text"] == "One")
        assert done["done"]
        quoting = next(c for c in notes if c["text"] != "One")
        assert quoting["text"] == f'See #{done["id"]} and @character:"Paul"'
        assert all(p["id"] for p in quoting["parts"] if p["type"] != "text")
        text = there.get(f"/api/stories/{restored['id']}").json()
        assert text["content"][0]["runs"][0]["comments"] == sorted(c["id"] for c in notes)
        assert text["updated_at"] == before["updated_at"]
        # A newer backup replaces it, comments included.
        newer = client.get("/api/export").json()
        newer["stories"][0]["comments"].pop()
        assert there.post("/api/import", json=newer).json()["updated"] == 1
        assert there.get(f"/api/stories/{restored['id']}").json()["content"][0]["runs"] == [
            {**text["content"][0]["runs"][0], "text": "More seeds", "comments": []}
        ]
        assert len(comments(there, restored)) == 1
        assert there.post("/api/import", json=newer).json()["updated"] == 0

    broken = {**backup, "stories": [{"title": "No uid"}], "characters": [{"name": ""}]}
    errors = client.post("/api/import", json=broken).json()["errors"]
    assert [e.split(":")[0] for e in errors] == ["character #1", "story #1"]
