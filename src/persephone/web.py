"""FastAPI application factory and development server entry point.

Run it with ``python -m persephone.web [--reload] [--host H] [--port P] [--db PATH] [--open]``.
"""

from __future__ import annotations

import argparse
import json
import logging
import mimetypes
import os
import socket
import sqlite3
import sys
import threading
import time
import urllib.request
import webbrowser
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from datetime import date
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from persephone import __version__, photos
from persephone.api import SUPERVISOR_PID_ENV, router
from persephone.backup import daily_backup
from persephone.config import (
    ALLOWED_HOSTS_ENV,
    HOST_ENV,
    WILDCARD_BINDS,
    Settings,
    get_settings,
)
from persephone.db import open_database, session_scope

logger = logging.getLogger(__name__)

STATIC_DIR = Path(__file__).parent / "static"
API_TITLE = "Persephone"  # also how a second start recognizes the one already running
WAIT_FOR_SERVER_S = 60  # how long --open waits for the server before giving up

# Windows takes these from its registry, where other programs may have changed them.
# Browsers refuse to run app.js when it is served as plain text.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def from_another_site(request: Request) -> bool:
    """Whether a page of another site sent this request, other than by a plain link here.

    Browsers say so in ``Sec-Fetch-Site``, but only to this computer's own names or over HTTPS.
    At another address (with ``--host``), what they send with a change is its ``Origin``.
    Scripts and ``curl`` send neither, and are let through.
    """
    headers = request.headers
    reads = request.method in ("GET", "HEAD", "OPTIONS")
    site = headers.get("sec-fetch-site")
    if site is not None:
        return site not in ("same-origin", "none") and not (
            reads
            and headers.get("sec-fetch-mode") == "navigate"
            and headers.get("sec-fetch-dest") == "document"
        )
    origin = headers.get("origin")
    if origin is None or reads:
        return False
    try:
        return urlsplit(origin).netloc.lower() != request.headers.get("host", "").lower()
    except ValueError:  # e.g. an IPv6 address cut short
        return True


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    sessions = open_database(settings.database_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        yield
        sessions.kw["bind"].dispose()  # close the database connections on the way out
        try:
            daily_backup(settings, date.today())
        except (OSError, sqlite3.Error):
            logger.exception("Persephone couldn't write today's backup")

    app = FastAPI(
        title=API_TITLE,
        version=__version__,
        description="A personal library: books, copies, favorites and ratings.",
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.sessions = sessions
    app.include_router(router)
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
    settings.covers_dir.mkdir(parents=True, exist_ok=True)
    app.mount("/covers", StaticFiles(directory=settings.covers_dir), name="covers")
    settings.photos_dir.mkdir(parents=True, exist_ok=True)
    with session_scope(sessions) as session:
        photos.remove_unused(session, settings.photos_dir)  # of authors deleted with their books
    app.mount("/photos", StaticFiles(directory=settings.photos_dir), name="photos")

    @app.middleware("http")
    async def revalidate_frontend(request: Request, call_next):
        """Make browsers check the page and its files on every load.

        Without this they may reuse an old ``app.js`` with a new ``index.html``
        after an update. Unchanged files still come back as a cheap 304.
        """
        response = await call_next(request)
        path = request.url.path
        if path == "/" or path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-cache"
        elif path.startswith(("/covers/", "/photos/")) and response.status_code == 200:
            # Cover and photo file names change with their content, so they never go stale.
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    @app.middleware("http")
    async def refuse_other_sites(request: Request, call_next):
        """Only Persephone's own pages may use it, not other sites open in the browser: they
        can't change anything, nor show your covers and photos. Links to it still open."""
        if from_another_site(request):
            return JSONResponse({"detail": "Requests from other sites are not allowed"}, 403)
        return await call_next(request)

    # Other sites could also point a name of their own at this computer (DNS rebinding).
    # A Host header has its IPv6 addresses in brackets.
    hosts = [f"[{host}]" if ":" in host else host for host in settings.allowed_hosts]
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)

    # Added last, so it runs first: every response has them, refusals too.
    @app.middleware("http")
    async def refuse_frames(request: Request, call_next):
        """No other site may show Persephone in a frame, to trick you into clicking in it."""
        response = await call_next(request)
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
        return response

    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html")

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon() -> FileResponse:
        return FileResponse(STATIC_DIR / "favicon.svg", media_type="image/svg+xml")

    return app


def local_host(host: str) -> str:
    """The host to reach the app at from this computer, also when bound to every address."""
    host = host.strip("[]")
    return {"0.0.0.0": "127.0.0.1", "": "127.0.0.1", "::": "::1"}.get(host, host)


def browser_url(host: str, port: int) -> str:
    """The address to open the app at in a browser."""
    host = local_host(host)
    return f"http://{f'[{host}]' if ':' in host else host}:{port}"


def answers(host: str, port: int) -> bool:
    """Whether a program answers at this host and port."""
    try:
        with socket.create_connection((local_host(host), port), timeout=1):
            return True
    except OSError:
        return False


def port_owner(host: str, port: int) -> str | None:
    """Who answers there: None if nobody (the port is free), "persephone" or "other"."""
    if not answers(host, port):
        return None
    try:
        with urllib.request.urlopen(f"{browser_url(host, port)}/openapi.json", timeout=5) as res:
            title = json.load(res).get("info", {}).get("title")
    except (OSError, ValueError, AttributeError, HTTPException):
        return "other"
    return "persephone" if title == API_TITLE else "other"


def open_when_up(
    url: str, is_up: Callable[[], bool], timeout: float = WAIT_FOR_SERVER_S
) -> threading.Thread:
    """Open ``url`` in the browser once the server is up, from a thread: it runs meanwhile."""

    def wait_and_open() -> None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if is_up():
                webbrowser.open(url)
                return
            time.sleep(0.2)

    thread = threading.Thread(target=wait_and_open, name="open-browser", daemon=True)
    thread.start()
    return thread


def main(argv: list[str] | None = None) -> None:
    import uvicorn

    parser = argparse.ArgumentParser(prog="persephone", description="Run the Persephone web app.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8002)
    parser.add_argument("--reload", action="store_true", help="restart on code changes")
    parser.add_argument("--db", help="SQLite file to use (default: local/persephone.db)")
    parser.add_argument("--open", action="store_true", help="open Persephone in the browser")
    args = parser.parse_args(argv)

    url = browser_url(args.host, args.port)
    owner = port_owner(args.host, args.port)
    if owner == "persephone":
        print(f"Persephone is already running at {url}")
        if args.open:
            webbrowser.open(url)
        return
    if owner == "other":
        raise SystemExit(
            f"Persephone did not start: another program is using port {args.port}.\n"
            f"Start Persephone on another one, e.g. with --port {args.port + 100}."
        )

    if args.db:
        # Passed through the environment so that reloaded workers see it too.
        os.environ["PERSEPHONE_DB"] = args.db
        os.environ.pop("PERSEPHONE_DATABASE_URL", None)
    os.environ[HOST_ENV] = args.host  # a name the app answers to
    if args.host.strip("[]") in WILDCARD_BINDS and not os.environ.get(ALLOWED_HOSTS_ENV):
        print(
            "Note: other devices can reach this address, but Persephone only answers to this\n"
            "computer's own names. To open it from them, list the names or addresses you'll use\n"
            f"in {ALLOWED_HOSTS_ENV}, separated by commas."
        )
    if args.open:
        open_when_up(url, lambda: answers(args.host, args.port))
    print(f"Persephone runs at {url} while this window is open.", flush=True)
    print("The door button, at the top right of the app, stops it.", flush=True)

    if args.reload:
        # Save and Exit must stop the reloader, not just the worker it would wait on.
        os.environ[SUPERVISOR_PID_ENV] = str(os.getpid())
        uvicorn.run(
            "persephone.web:create_app",
            factory=True,
            host=args.host,
            port=args.port,
            reload=True,
            reload_dirs=[str(Path(__file__).parent)],
        )
        return

    os.environ.pop(SUPERVISOR_PID_ENV, None)
    app = create_app()
    server = uvicorn.Server(uvicorn.Config(app, host=args.host, port=args.port))

    def stop() -> None:
        server.should_exit = True

    # Save and Exit asks the server directly: on Windows a signal would kill it on the spot.
    app.state.shutdown = stop
    try:
        server.run()
    except KeyboardInterrupt:  # Ctrl+C, after uvicorn has closed everything
        return
    if not server.started:
        sys.exit(3)  # as uvicorn.run does


if __name__ == "__main__":
    main()
