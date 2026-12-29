"""Runtime settings, read from environment variables.

``PERSEPHONE_DATABASE_URL``
    Full SQLAlchemy URL. Takes precedence over ``PERSEPHONE_DB``.
``PERSEPHONE_DB``
    Path to the SQLite file. Defaults to ``local/persephone.db`` (git-ignored).
``PERSEPHONE_OWNER``
    Name used for new copies when no owner is given. Defaults to ``Me``.
``PERSEPHONE_OPENLIBRARY``
    Set to ``0``/``false`` to never contact Open Library (covers and ISBN lookup).
``PERSEPHONE_COVERS``
    Folder for the downloaded book covers. Defaults to ``covers/`` next to the
    SQLite file (``local/covers``). Author photos go in ``photos/`` next to the
    SQLite file (``local/photos``).
``PERSEPHONE_CURRENCY``
    Symbol shown next to prices in the Budget tab. Defaults to ``$``.
``PERSEPHONE_ALLOWED_HOSTS``
    More host names to answer to, separated by commas (``*`` for any), besides
    this computer's own names and the ``--host`` it is run with.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy.engine import make_url

DEFAULT_DB_PATH = Path("local") / "persephone.db"
DEFAULT_OWNER = "Me"
DEFAULT_CURRENCY = "$"
LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")  # names that only ever mean this computer
WILDCARD_BINDS = ("", "0.0.0.0", "::")  # "every address" when bound to: not names to allow
#: Set by ``persephone.web`` to its --host (the worker of the reloader inherits it).
HOST_ENV = "PERSEPHONE_HOST"
ALLOWED_HOSTS_ENV = "PERSEPHONE_ALLOWED_HOSTS"

_FALSY = {"0", "false", "no", "off", ""}


@dataclass(frozen=True)
class Settings:
    database_url: str
    default_owner: str
    openlibrary: bool
    currency: str = DEFAULT_CURRENCY
    covers: str | None = None
    allowed_hosts: tuple[str, ...] = LOCAL_HOSTS

    @property
    def database_file(self) -> Path | None:
        """The SQLite file. None if there is none, as with a database in memory."""
        url = make_url(self.database_url)
        if url.get_backend_name() == "sqlite" and url.database not in (None, "", ":memory:"):
            return Path(url.database)
        return None

    @property
    def covers_dir(self) -> Path:
        """Where downloaded covers live: ``covers`` or next to the SQLite file."""
        if self.covers:
            return Path(self.covers)
        return (self.database_file or DEFAULT_DB_PATH).parent / "covers"

    @property
    def photos_dir(self) -> Path:
        """Where author photos live: ``photos`` next to the SQLite file."""
        return (self.database_file or DEFAULT_DB_PATH).parent / "photos"


def sqlite_url(path: str | os.PathLike[str]) -> str:
    return f"sqlite:///{Path(path)}"


def _allowed_hosts() -> tuple[str, ...]:
    """The names the app answers to: this computer's, its --host and those you allowed."""
    hosts = [*LOCAL_HOSTS, *os.environ.get(ALLOWED_HOSTS_ENV, "").split(",")]
    bound = os.environ.get(HOST_ENV, "").strip("[]")
    if bound not in WILDCARD_BINDS:
        hosts.append(bound)
    names = (host.strip().strip("[]").lower() for host in hosts)
    return tuple(dict.fromkeys(name for name in names if name))


def get_settings() -> Settings:
    url = os.environ.get("PERSEPHONE_DATABASE_URL")
    if not url:
        url = sqlite_url(os.environ.get("PERSEPHONE_DB") or DEFAULT_DB_PATH)
    owner = os.environ.get("PERSEPHONE_OWNER", "").strip() or DEFAULT_OWNER
    openlibrary = os.environ.get("PERSEPHONE_OPENLIBRARY", "1").strip().lower() not in _FALSY
    currency = os.environ.get("PERSEPHONE_CURRENCY", "").strip() or DEFAULT_CURRENCY
    covers = os.environ.get("PERSEPHONE_COVERS", "").strip() or None
    return Settings(
        database_url=url,
        default_owner=owner,
        openlibrary=openlibrary,
        currency=currency,
        covers=covers,
        allowed_hosts=_allowed_hosts(),
    )
