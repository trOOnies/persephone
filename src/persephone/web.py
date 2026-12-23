"""FastAPI application factory and development server entry point.

Run it with ``python -m persephone.web [--reload] [--host H] [--port P] [--db PATH]``.
"""

from __future__ import annotations

import argparse
import mimetypes
import os
import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from persephone import __version__, photos
from persephone.api import SUPERVISOR_PID_ENV, router
from persephone.config import LOCAL_HOSTS, Settings, get_settings
from persephone.db import open_database, session_scope

STATIC_DIR = Path(__file__).parent / "static"

# Windows takes these from its registry, where other programs may have changed them.
# Browsers refuse to run app.js when it is served as plain text.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    sessions = open_database(settings.database_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        yield
        sessions.kw["bind"].dispose()  # close the database connections on the way out

    app = FastAPI(
        title="Persephone",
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
        """Only Persephone's own pages may change things, not other sites open in the browser.

        Browsers say where a request comes from; scripts and ``curl`` send no such header.
        """
        site = request.headers.get("sec-fetch-site", "none")
        if request.method not in ("GET", "HEAD", "OPTIONS") and site not in ("same-origin", "none"):
            return JSONResponse({"detail": "Requests from other sites are not allowed"}, 403)
        return await call_next(request)

    # Other sites could also point a name of their own at this computer (DNS rebinding).
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))

    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html")

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon() -> FileResponse:
        return FileResponse(STATIC_DIR / "favicon.svg", media_type="image/svg+xml")

    return app


def main(argv: list[str] | None = None) -> None:
    import uvicorn

    parser = argparse.ArgumentParser(prog="persephone", description="Run the Persephone web app.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--reload", action="store_true", help="restart on code changes")
    parser.add_argument("--db", help="SQLite file to use (default: local/persephone.db)")
    args = parser.parse_args(argv)

    if args.db:
        # Passed through the environment so that reloaded workers see it too.
        os.environ["PERSEPHONE_DB"] = args.db
        os.environ.pop("PERSEPHONE_DATABASE_URL", None)
    if args.host not in LOCAL_HOSTS and not os.environ.get("PERSEPHONE_HOSTS"):
        os.environ["PERSEPHONE_HOSTS"] = "*"  # opened to other computers on purpose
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
