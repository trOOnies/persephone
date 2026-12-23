"""The app in real browsers, against a real server.

They need the browsers themselves (``make browsers``) and are skipped without them.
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
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline and self.process.poll() is None:
            try:
                self.api("/health")
                return
            except OSError:
                time.sleep(0.1)
        pytest.fail(f"The server did not start:\n{self.log.read_text()}")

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
            if "Executable doesn't exist" not in str(exc):
                raise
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
    author = server.api("/authors")[0]
    pages = {
        "/": "Library",
        f"/book/{book['id']}": "Circe",
        "/authors": "Authors",
        f"/author/{author['id']}": "Madeline Miller",
        "/shelves": "Shelves",
        "/budget": "Budget",
        "/stats": "Stats",
        "/metrics": "Metrics",
        "/data": "Backup",
        "/help": "Help",
    }
    for path, title in pages.items():
        page.goto(f"{server.url}/#{path}")
        page.reload(wait_until="networkidle")  # from scratch, so nothing of the last page is left
        page.wait_for_selector("#view h1, #view .book-grid")
        assert page.title().startswith(title), path
        text = page.inner_text("#view")
        assert "Something went wrong" not in text, path
        assert not re.search(r"\bmake (import|export|seed|covers)", text), (
            path
        )  # no terminal needed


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
