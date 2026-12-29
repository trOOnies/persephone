"""The app in real browsers, against a real server.

They need the browsers themselves (``make browsers``) and are skipped without them, except on
GitHub Actions, which installs them.
"""

from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

playwright_api = pytest.importorskip("playwright.sync_api", reason="run `make install`")

SRC = Path(__file__).parent.parent / "src"
TIMEOUT_MS = 10_000
START_SECONDS = 60  # plenty, for a slow machine: the tests go on as soon as it answers


class Server:
    """``python -m persephone.web`` in a process of its own."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = probe.getsockname()[1]
        self.url = f"http://127.0.0.1:{self.port}"
        self.log = folder / "server.log"
        self.process: subprocess.Popen | None = None

    def start(self) -> None:
        command = [sys.executable, "-m", "persephone.web", "--port", str(self.port)]
        env = {**os.environ, "PYTHONPATH": str(SRC), "PERSEPHONE_OPENLIBRARY": "0"}
        with self.log.open("ab") as log:
            self.process = subprocess.Popen(
                [*command, "--db", str(self.folder / "library.db")],
                cwd=self.folder,
                env=env,
                stdout=log,
                stderr=log,
            )
        deadline = time.monotonic() + START_SECONDS
        while time.monotonic() < deadline and self.process.poll() is None:
            try:
                self.api("/health")
                return
            except OSError:
                time.sleep(0.1)
        code = self.process.poll()
        state = f"still starting after {START_SECONDS} s" if code is None else f"quit with {code}"
        pytest.fail(f"The server did not start ({state}):\n{self.log.read_text()}")

    def api(self, path: str, body: dict | None = None):
        request = urllib.request.Request(
            f"{self.url}/api{path}",
            data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=5) as response:
            return json.load(response)

    def kill(self) -> None:
        if self.process and self.process.poll() is None:
            self.process.kill()
            self.process.wait()


@pytest.fixture
def server(tmp_path):
    server = Server(tmp_path)
    try:
        server.start()
        yield server
    finally:
        server.kill()


@pytest.fixture(scope="module", params=["chromium", "firefox"])
def browser(request):
    with playwright_api.sync_playwright() as playwright:
        try:
            browser = getattr(playwright, request.param).launch()
        except playwright_api.Error as exc:
            if "Executable doesn't exist" not in str(exc) or os.environ.get("CI"):
                raise  # GitHub Actions installs them: there, a missing one is an error
            pytest.skip(f"{request.param} is not installed: run `make browsers`")
        yield browser
        browser.close()


@pytest.fixture
def page(browser):
    """A page that fails the test if any script on it breaks."""
    page = browser.new_page()
    page.set_default_timeout(TIMEOUT_MS)
    errors: list[str] = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    yield page
    page.close()
    assert errors == []


def test_every_page_opens(server, page):
    book = server.api("/books", {"title": "Circe", "authors": ["Madeline Miller"], "copies": [{}]})
    character = server.api(f"/books/{book['id']}/characters", {"name": "Hermes"})
    story = server.api("/stories", {"title": "Six seeds"})
    author = server.api("/authors")[0]
    pages = {
        "/": "Library",
        f"/book/{book['id']}": "Circe",
        "/authors": "Authors",
        f"/author/{author['id']}": "Madeline Miller",
        f"/character/{character['id']}": "Hermes",
        f"/writing/{story['id']}": "Six seeds",
        "/shelves": "Shelves",
        "/writing": "Writing",
        "/budget": "Budget",
        "/stats": "Stats",
        "/metrics": "Metrics",
        "/data": "Backup",
        "/help": "Help",
    }
    for path, title in pages.items():
        page.goto(f"{server.url}/#{path}")
        page.reload(wait_until="networkidle")  # from scratch, so nothing of the last page is left
        page.wait_for_selector("#view h1, #view .book-grid, #story-text")
        assert page.title().startswith(title), path
        text = page.inner_text("#view")
        assert "Something went wrong" not in text, path
        assert not re.search(r"\bmake (import|export|seed|covers)", text), (
            path
        )  # no terminal needed
    page.goto(f"{server.url}/#/help")
    page.click(".help-toc [href='#help-writing']")
    assert "Help" in page.title()
    assert page.evaluate("scrollY") > 0


def test_language_filter(server, page):
    server.api("/books", {"title": "Circe", "language": "English"})
    server.api("/books", {"title": "Rayuela", "language": "Spanish"})
    server.api("/books", {"title": "Beowulf"})
    page.goto(server.url)
    page.wait_for_selector("#filter-language option[value=Spanish]", state="attached")
    assert page.locator(".card-link").count() == 3
    page.select_option("#filter-language", "Spanish")
    page.wait_for_function("document.querySelectorAll('.card-link').length === 1")
    assert "Rayuela" in page.inner_text("#results")
    assert "language=Spanish" in page.url
    page.reload(wait_until="networkidle")  # the filter lives in the address
    assert page.input_value("#filter-language") == "Spanish"
    assert page.locator(".card-link").count() == 1
    page.select_option("#filter-language", "")
    page.wait_for_function("document.querySelectorAll('.card-link').length === 3")


def test_filter_counts_follow_the_filters(server, page):
    server.api(
        "/books", {"title": "Circe", "language": "English", "tags": ["myth"], "copies": [{}]}
    )
    server.api("/books", {"title": "Emma", "language": "English", "favorite": True})
    server.api("/books", {"title": "Rayuela", "language": "Spanish", "tags": ["novel"]})

    def wait_for(menu, *options):
        page.wait_for_function(
            """([menu, options]) => JSON.stringify(
              [...document.querySelectorAll(`#filter-${menu} option`)].slice(1).map((o) => o.text)
            ) === JSON.stringify(options)""",
            arg=[menu, options],
        )

    page.goto(server.url)
    wait_for("language", "English (2)", "Spanish (1)")
    wait_for("owner", "Me (1)")
    page.click("[data-filter-fav]")
    wait_for("language", "English (1)")
    wait_for("tag")
    # A change made on a cover counts too.
    page.click("[data-own]")  # wanted
    page.wait_for_selector("[data-ownership=wanted]")
    page.click("[data-own]")  # owned
    wait_for("owner", "Me (1)")
    page.click("[data-filter-fav]")
    wait_for("owner", "Me (2)")
    page.select_option("#filter-language", "Spanish")
    wait_for("language", "English (2)", "Spanish (1)")
    wait_for("tag", "novel (1)")
    # The chosen one stays in its menu when the other filters leave it without books.
    page.fill("input[name=q]", "circe")
    wait_for("language", "English (1)", "Spanish (0)")
    assert page.input_value("#filter-language") == "Spanish"


def test_changing_pages_quickly(server, page):
    book = server.api("/books", {"title": "Circe", "authors": ["Madeline Miller"]})
    page.goto(server.url)
    page.click(".card-link")
    page.wait_for_selector("#view h1")
    for section in ("authors", "stats", "metrics", "budget", "shelves", "help", "data"):
        page.click(f"[data-nav={section}]")
    page.go_back()
    page.go_back()
    # Open the book and leave again while the page is still turning, a few times.
    page.evaluate(
        """async (book) => {
          const view = document.querySelector("#view");
          const shows = async (name) => {
            while (view.dataset.view !== name) await new Promise((r) => setTimeout(r));
          };
          for (let i = 0; i < 5; i++) {
            location.hash = "#/";
            await shows("library");
            location.hash = `#/book/${book}`;
            await shows("book");
          }
          location.hash = "#/";
        }""",
        book["id"],
    )
    page.wait_for_selector(".book-grid")
    page.wait_for_timeout(500)  # for errors that come late


def test_the_skip_link_stays_on_the_page(server, page):
    page.goto(f"{server.url}/#/help")
    page.wait_for_selector("#view[data-view=help]")
    page.keyboard.press("Tab")
    assert page.evaluate("document.activeElement.className") == "skip-link"
    page.keyboard.press("Enter")
    assert page.evaluate("document.activeElement.id") == "view"
    page.wait_for_timeout(200)  # for a route it should not take
    assert page.url.endswith("#/help") and page.get_attribute("#view", "data-view") == "help"


def test_add_import_and_exit(server, page):
    page.goto(server.url)
    page.click(".empty [data-action='add-book']")
    page.fill("#f-title", "Circe")
    page.fill("#f-authors", "Madeline Miller")
    page.click("#book-form button[type=submit]")
    page.wait_for_selector("#book-dialog", state="hidden")

    page.click("[data-nav=data]")
    csv = "Title,Author,My Rating,Exclusive Shelf,Book Id\nDune,Frank Herbert,5,read,1\n"
    page.set_input_files(
        "#import-file",
        {"name": "goodreads.csv", "mimeType": "text/csv", "buffer": csv.encode()},
    )
    page.wait_for_selector(".import-result p")
    assert "1 added" in page.inner_text(".import-result")

    page.click(".brand")
    page.wait_for_selector(".book-grid")
    assert page.locator(".card-link").count() == 2

    page.click("#save-exit")
    page.click("#confirm-ok")
    page.wait_for_selector(".closed")
    assert server.process.wait(timeout=15) == 0

    server.start()
    assert {b["title"] for b in server.api("/books")["items"]} == {"Circe", "Dune"}


def test_other_sites_cannot_stop_the_app(server, page):
    # To the browser, localhost and 127.0.0.1 are two different sites.
    page.goto(f"http://localhost:{server.port}/")
    answer = page.evaluate(
        "url => fetch(url, {method: 'POST', mode: 'no-cors'}).then(r => r.type)",
        f"{server.url}/api/shutdown",
    )
    assert answer == "opaque"  # it was sent and answered, but the page can't see the answer
    assert '"POST /api/shutdown HTTP/1.1" 403' in server.log.read_text()
    assert server.api("/health") == {"status": "ok"}


def test_metrics_calendar(server, page):
    page.goto(f"{server.url}/#/metrics")
    page.wait_for_selector(".empty")
    book = server.api("/books", {"title": "Circe", "pages": 400, "copies": [{}]})
    page.goto(f"{server.url}/#/book/{book['id']}")
    page.wait_for_selector("#view h1")
    page.evaluate(
        """id => fetch(`/api/books/${id}`, {
          method: "PATCH",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({pages_read: 120}),
        })""",
        book["id"],
    )
    page.click("[data-nav=metrics]")
    today = page.locator(".calendar-days .day").last
    today.hover()
    assert "120 pages" in page.inner_text(".calendar-readout")
    page.mouse.move(0, 0)
    assert page.inner_text(".calendar-readout").startswith("Best day")
    today.focus()
    page.keyboard.press("ArrowUp")
    assert "no pages" in page.inner_text(".calendar-readout")
    assert "Circe" in page.inner_text(".reading-now")


def test_characters_of_a_book(server, page):
    emma = server.api("/books", {"title": "Emma"})
    other = server.api("/books", {"title": "Emma, continued"})
    server.api(f"/books/{emma['id']}/characters", {"name": "Emma Woodhouse"})
    page.goto(f"{server.url}/#/book/{other['id']}")
    page.click("[data-action=add-character]")
    page.fill("#ch-name", "emma w")
    page.check("#character-matches label:has-text('In Emma') input")
    page.click("#character-form button[type=submit]")
    page.click(".character a")
    page.wait_for_selector(".author-hero")
    assert page.locator(".book-grid .card").count() == 2
    assert len(server.api("/characters")) == 1

    page.click(".back-link")
    page.click("[data-remove-character]")
    page.click("#confirm-ok")
    page.wait_for_selector(".character", state="detached")
    assert [b["title"] for b in server.api("/characters")[0]["books"]] == ["Emma, continued"]


@pytest.fixture
def story(server, page):
    """A new story, open and ready to type."""
    server.api("/books", {"title": "Emma", "authors": ["Jane Austen"], "series": "Works"})
    page.goto(f"{server.url}/#/writing")
    page.click("[data-action=new-story]")
    page.fill("#story-title", "Six seeds")
    page.keyboard.press("Enter")
    return page


def runs(server, page):
    """The saved text, as (type, [(text, marks)]) blocks."""
    page.wait_for_function("document.querySelector('#story-saved').textContent === 'Saved'")
    return [
        (
            block["type"],
            [(r["text"], {k: v for k, v in r.items() if v and k != "text"}) for r in block["runs"]],
        )
        for block in server.api("/stories/1")["content"]
    ]


def test_writing(server, story):
    keyboard = story.keyboard
    keyboard.type("One")
    story.click("[data-tool=type][data-value=heading]")
    keyboard.press("Enter")
    keyboard.type("She ")
    keyboard.press("Control+b")
    keyboard.type("ate")
    keyboard.press("Control+b")
    keyboard.type(" six")
    keyboard.press("Shift+Enter")
    keyboard.type("seeds")
    for _ in range(5):
        keyboard.press("Shift+ArrowLeft")
    story.click("[data-tool=highlight][data-value=pink]")
    keyboard.press("End")
    keyboard.type(".")  # after the highlight, not in it
    keyboard.press("Enter")
    keyboard.type("***")
    keyboard.press("Enter")
    text = [
        ("heading", [("One", {})]),
        (
            "paragraph",
            [
                ("She ", {}),
                ("ate", {"bold": True}),
                (" six\n", {}),
                ("seeds", {"highlight": "pink"}),
                (".", {}),
            ],
        ),
        ("break", []),
        ("paragraph", []),
    ]
    assert runs(server, story) == text
    assert story.inner_text("#story-words").startswith("5 words")

    keyboard.press("Control+a")
    keyboard.press("Delete")
    assert runs(server, story)[0][1] == []
    keyboard.press("Control+z")
    assert runs(server, story) == text

    # What was typed just before leaving is saved too.
    keyboard.press("Control+End")
    keyboard.type("The end")
    story.click("[data-nav=writing]")
    assert "7 words" in story.inner_text(".story-card")
    story.click(".story-card")
    assert story.inner_text("#story-text").strip().endswith("The end")


def test_comments(server, story):
    keyboard = story.keyboard
    keyboard.type("Persephone ate")
    keyboard.press("Control+Shift+ArrowLeft")
    story.click("[data-tool=comment]")
    keyboard.type("As in @jane")
    story.wait_for_selector(".suggestions li")
    keyboard.press("Enter")
    keyboard.press("Control+Enter")
    story.wait_for_selector(".comment .mention")
    assert runs(server, story)[0][1] == [("Persephone ", {}), ("ate", {"comments": [1]})]

    story.click("[data-comment-action=quote]")
    keyboard.type("in @series:Works")
    keyboard.press("Escape")  # typed whole, without picking it from the list
    story.check(".comment-form [name=todo]")
    story.click(".comment-form button[type=submit]")
    todo = ".comment.is-todo:not(.comment-form)"
    story.wait_for_selector(todo)
    assert [c["text"] for c in server.api("/stories/1/comments")] == [
        'As in @author:"Jane Austen"',
        '#1 in @series:"Works"',
    ]
    assert runs(server, story)[0][1][1] == ("ate", {"comments": [1, 2]})

    shown = {}
    for name in ("none", "notes", "all"):
        story.click(f"[data-comment-filter={name}]")
        shown[name] = (story.locator(".comment").count(), story.locator(".anchor").count())
    assert shown == {"none": (0, 0), "notes": (1, 1), "all": (2, 1)}

    story.check(f"{todo} input")
    story.wait_for_selector(".comment.is-done")
    story.click(f"{todo} [data-quoted='1']")
    story.wait_for_selector("[data-comment='1'].is-active")
    story.click("[data-comment='1'] [data-comment-action=delete]")
    story.click("#confirm-ok")
    story.wait_for_selector("[data-comment='2'] .mention.is-missing")
    assert runs(server, story)[0][1][1] == ("ate", {"comments": [2]})

    story.click(".comment .mention:has-text('Works')")
    story.wait_for_selector(".book-grid .card")
    assert "series=Works" in story.url


def test_two_tabs_with_the_same_story(server, story):
    story.keyboard.type("Mine")
    runs(server, story)
    save = """text => fetch("/api/stories/1", {
      method: "PATCH",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({content: [{runs: [{text}]}]}),
    })"""
    story.evaluate(save, "Theirs")
    story.keyboard.type(" too")
    story.click("[data-conflict=mine]")
    assert runs(server, story) == [("paragraph", [("Mine too", {})])]
    story.evaluate(save, "Theirs")
    story.click("#story-text")
    story.keyboard.type("!")
    story.click("[data-conflict=other]")
    story.wait_for_selector("#story-text:has-text('Theirs')")


def test_top_bar_fits_at_every_width(server, page):
    page.goto(f"{server.url}/#/stats")
    page.wait_for_selector("#view h1")
    for width in range(360, 1240, 20):
        page.set_viewport_size({"width": width, "height": 800})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
