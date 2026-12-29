<p align="center">
  <img src="src/persephone/static/favicon.svg" alt="Persephone logo: a pomegranate with laurel leaves" width="120">
</p>

# persephone

Webapp for managing a collection of books: what you own (and who owns each
copy), what you have read, your ratings, favorites and notes.

- **Backend:** Python 3.10+, [FastAPI](https://fastapi.tiangolo.com/), SQLAlchemy 2 on SQLite.
- **Frontend:** plain HTML, CSS and JavaScript (no build step, no framework), served by FastAPI.
- **Tooling:** pytest (+ coverage), Playwright for the browser tests, and ruff.

## Quick start

You need Git and Python 3.10 or newer. Everything runs on your own computer.

### Windows

No WSL, Docker or `make` needed.

1. **Install Git and Python**, once (skip this if you have them). Open **PowerShell** and run:

   ```powershell
   winget install Git.Git Python.Python.3.13
   ```

2. **Get Persephone.** Close PowerShell and open it again. It starts in your user folder, a
   good place for Persephone (avoid *Documents* if OneDrive syncs it). Run:

   ```powershell
   git clone https://github.com/trOOnies/persephone.git
   ```

3. **Start it.** In the new `persephone` folder, double-click **`Start Persephone.bat`**. The
   first time it installs Persephone (a minute or so). Then Persephone opens in your browser.

Leave the black window open while you use Persephone: the door button in the app (*Save and
Exit*) stops it and closes the window.

- **Next time**, just double-click `Start Persephone.bat`. For a shortcut on the desktop,
  right-click it and pick *Send to* > *Desktop (create shortcut)*.
- **To update**, close Persephone and double-click **`Update Persephone.bat`**.
- **If another program uses its port**, `Start Persephone.bat` says so: start it from
  PowerShell, in the `persephone` folder, with `& '.\Start Persephone.bat' --port 8102`.
- **To look around with demo books**, run `.venv\Scripts\python -m persephone.seed` in the
  `persephone` folder, after the first start.

### Linux (and WSL)

You need [uv](https://docs.astral.sh/uv/). It installs the right Python for you.

```bash
make install     # uv sync
make seed        # optional: a dozen demo books
make serve       # http://127.0.0.1:8002
```

Or without `make`: `uv run persephone` (options: `--open` to open it in the browser, `--reload`,
`--host`, `--port`, `--db`).

### Both on the same computer

A copy on Windows and one in WSL each have **their own library**. To move it from one to the
other, close both, then copy the `local` folder across (the database, covers and photos),
replacing the one there. Don't make both use the same database file: SQLite can't share it
safely between Windows and WSL.

Windows also sees what runs in WSL: if the WSL copy is already running on the same port,
`Start Persephone.bat` opens that one. Use another port to run both at once.

### Your library

It lives in the `local/` folder inside `persephone/`: updates don't touch it, but
**deleting the folder deletes your library**. *Download everything* on the
*Backup* page now and then, and keep it somewhere else: it is a zip with the
database, the covers and the author photos.

When it closes, Persephone also saves that zip in `local/backups/`: one a day,
the last 14 kept. Closing its window instead of using the door button skips it.
To go back to one, close Persephone and unzip it into `local/`, replacing what
is there.

The database is `local/persephone.db` (git-ignored). Interactive API docs
are at <http://127.0.0.1:8002/docs>.

## Features

- **Library** with cover grid or list layout, search (title, author, series,
  publisher, ISBN), filters (status, owned / wishlist / lent out, owner,
  language, tag, author) and sorting. By default favorites come first, then owned books, then
  the rest, each group A-Z (`sort=shelf`); title, author, added, rating, year
  and finished are also available. The
  owner, language and tag menus count the books that match the other filters. The
  filters live in the URL, so back/forward and bookmarks work. 50 books per
  page (10 columns x 5 rows on a full-width 1920px window, 5 columns at half
  width), with the same pager above and below the books.
- **Book page:** reading status (dates are filled in when you start or finish a
  book), pages progress for owned books with a page count (reaching the last
  page, or typing more, marks the book read, with sparkles), half-star rating (mouse or arrow keys), favorite, start/finish dates,
  review and notes, **quotes** (text, page and, optionally, who said it; listed
  by page and kept in backups), tags, and full details, plus an *About the author* box
  linking to each author's page.
- **Characters** on each book's page. A character can be in many books (the dialog
  offers the ones with a similar name) and has a page with all of them.
- **Writing** tab for your own stories, saved as you type: bold, italic, underline,
  strikethrough, five highlight colors, chapters, headings, quotes, scene breaks,
  undo and word count. Select text to put a **comment** beside it. Each comment has a
  number that is never used again, so another one can quote it (`#12`), and can
  mention something in your library: type `@` and pick it, which writes
  `@author:"Jane Austen"` (also `@book:`, `@character:` and `@series:`). Typing
  `@author:Jane Austen` works too, and mentions follow renames. A comment can be a
  **TODO** to tick when done. *Show comments* is None, Comments (No TODOs) or All.
- **Authors** tab: everyone who wrote one of your books, searchable by name,
  nationality, language or genre. Each author's page shows their books (in the
  order they first came out) and their photo, nationality, languages, gender,
  years of birth and death, age (now, or at death) and description. Photos are
  uploaded from the page, must be square and are shown as circles; they are
  kept in `local/photos/`, and backups include them. Their genres are the most used tags of their books.
- **Ownership:** any number of copies per book, each with an owner, a kind
  (Physical, PDF, EPUB or Online; older formats like `hardcover` or `ebook` are
  still accepted and converted), location, acquisition date,
  notes and who it is *lent to*. A book without copies is on the wishlist.
- **Shelves** tab: up to 10 *physical libraries*, each with 1 to 5 shelves, for
  your owned physical copies (one shelf per copy). A shelved book
  turns and slides in to show its spine: a centered sliver of its cover, or its
  generated colors without one, wider for longer books. Drag spines to reorder
  or move them, or click one to move it, open the book or take it off. Fewer
  shelves move the books on the removed ones onto the new bottom shelf.
- **Budget** tab: an active cart of books with a price, an optional discount
  per book and optional shipping per cart, plus a cart history. Carts can be
  saved (their books go to the wishlist), reopened for editing, bought (their
  books become owned, the cart is kept) and deleted (their books go back to the
  wishlist). Adding a book you already own shows a warning but is allowed.
- The library itself opens from the **Persephone** logo; there is no separate
  Library tab.
- Two statuses per book: **ownership** (none, Wanted or Owned, where owned means
  it has a copy) and, for owned books only, the **reading status** (none, To read,
  Reading, Read, Abandoned). Favorites are separate and can be any book. The heart
  and plus buttons on each cover mark favorites and wanted books, and the library
  can be filtered by both.
- **Stats** (status counts, rating distribution, books
  finished per year, pages read in total and per month (from progress updates),
  books being read with their progress, top authors and tags, copies per owner and format).
- **Metrics** tab, about reading habits: a calendar of the last year, the current and
  longest streaks, pages per week and by day of the week, the pace of each book
  being read with an estimate of the days left, books finished per month and how
  long the latest ones took. It is built from the progress saved each day, which is
  kept in backups. A whole book marked read long after its finish
  date does not count as reading on the day it was typed.
- **ISBN lookup** on [Open Library](https://openlibrary.org) to fill in the
  add-book form, plus Open Library covers for books that have an ISBN.
  Turn both off with `PERSEPHONE_OPENLIBRARY=0`.
- **Covers are saved locally** (in `local/covers/`, next to the database), so
  they keep working when the original link breaks. New and edited books get
  theirs in the background; `make covers` or the Backup page fetches the rest.
- **Help** page written for non-technical users, plus an **API** tab that opens
  the interactive API docs.
- Light and dark themes (follows the system, with a toggle). Keyboard
  shortcuts: `/` focuses the search box, `n` adds a book.

ISBNs are validated and stored as ISBN-13, so `0-441-17271-7` and
`9780441172719` are recognized as the same edition.

## Commands

| Command | What it does |
| --- | --- |
| `make serve` | Run the app with auto-reload (`uv run python -m persephone.web --help` for host/port/db) |
| `make seed` | Add demo books (safe to run twice) |
| `make covers [FORCE=1]` | Save a local copy of every book cover |
| `make import` | Import `info/books.yaml` and every `.csv` / `.json` file in `info/` |
| `make export-data [OWNER=name]` | Back up the library to `local/persephone-export-….json` |
| `make import-data FILE=path` | Restore / merge a backup |
| `make test` | Run the tests with coverage (the browser tests are skipped until you run `make browsers`) |
| `make browsers` | Download Chromium and Firefox for the browser tests, once. On a bare Linux they may also need `sudo .venv/bin/playwright install-deps` |
| `make lint` | Run ruff and apply its fixes |
| `make format` | Format the code with ruff |
| `make check` | Lint, format check and tests, without changing files |
| `make build` | Build the sdist and wheel |

GitHub Actions runs the tests (in the browsers too), the linter and the format check on Linux and
Windows, with Python 3.10 and 3.13 (`.github/workflows/tests.yml`). The `.bat` files are checked out with Windows line endings, which `cmd` needs, whatever the system (`.gitattributes`).

Every command accepts `--db PATH` when run directly, e.g.
`uv run python -m persephone.importer info --db /tmp/test.db --owner Ana`.

### Importing (`make import`)

Goodreads exports and other CSV files can also be uploaded on the *Backup* page,
with the same rules. The command line reads more formats, and many files at once.

Put your files in `info/` (git-ignored, as it holds personal data):

- **YAML library**: three files that refer to each other by id.

  ```yaml
  # authors.yaml: id -> name, or id -> details (all optional but the name)
  frank-herbert:
    name: Frank Herbert
    gender: male
    origin: United States  # nationality
    languages: [English]
    year_born: 1920
    year_deceased: 1986    # leave out for living authors
    description: Journalist and ecologist before he wrote Dune.

  # publishers.yaml: id -> name, or id -> details
  ace:
    name: Ace Books
    origin: United States
    year_created: 1952
    year_closed: 2001      # leave out if still running

  # books.yaml: a list of books
  - title: Dune
    authors: [frank-herbert]
    publisher: ace
    isbn: 0-441-17271-7
    series: Dune Chronicles
    series_index: 1
    original_year: 1965    # first publication; published_year is your edition
    status: read
    rating: 4.5
    favorite: true
    tags: [sci-fi]
    finished_on: 2023-02-14
    copies:
      - {owner: Demeter, format: physical, location: Study, lent_to: Hecate}
  ```

  Books take the same field names as the CSV columns below, plus
  `original_title`, `original_language`, `original_year` and `translator` for
  translations and later editions, and `url` for books you can read for free
  online (fanfics, say). A book with no
  `copies` is on the wishlist. A book that names an author or publisher id
  missing from `authors.yaml` / `publishers.yaml` is reported and skipped.
  Author and publisher details fill in empty fields only, like book details;
  details for an author with no books are ignored.
- **Goodreads export** (*My Books → Import and export → Export library*).
  Ratings, shelves (as tags, with `favorites` becoming the favorite flag),
  read dates, reviews and *owned copies* are carried over, and series written
  in titles, like `Dune (Dune Chronicles, #1)`, are split out.
- **Any CSV** with a header row (`,`, `;` or tab separated). Column names are
  matched loosely, in English or Spanish: `title`, `author(s)`, `isbn`,
  `publisher`, `year`, `pages`, `language`, `description`, `cover`, `series`,
  `series_index`, `original_title`, `original_language`, `original_year`,
  `translator`, `url`/`link`, `status`, `rating`, `favorite`, `tags`/`genres`, `started`,
  `finished`/`date read`, `review`/`notes`, `owner`, `format`, `location`,
  `owned`/`copies` (a number or yes/no). Separate several authors or tags with `;`.
- **JSON**: a list of objects with the same field names, or a Persephone backup.

Importing again is safe. Books already in the library are matched by ISBN, or
by title plus author, and only get their *missing* details filled in, so edits
you made in the app are kept. Copies are created for `--owner` (default:
`PERSEPHONE_OWNER`) unless the file names an owner.

### Backups (`make export-data` / `make import-data`)

The export is a complete JSON snapshot: book details, status, rating, favorite,
dates, review, tags, characters, copies, quotes and the pages read each day, plus author and
publisher details, author photos, your shelves, your carts and your stories with their comments.
With `OWNER=name` only that person's copies are included (all books are still exported, but not
your stories, shelves or carts) and the file is labelled with their name, which is useful for handing over "your" part of a shared library.

Restoring merges into the current library. Matching books take the file's
personal data (status, rating, favorite, dates, review), have missing details
filled in, gain the file's tags and get any missing copies. Unknown books are
created. The pages read on a day are replaced by the file's, never added up, and
days that are not in the file are kept. A story that is already there is only
replaced, comments included, by a newer version of it; a restored comment gets a
new number if another one has its own, and so do the quotes of it. Carts work like stories, except
that the file's active cart is left out while you have one with books. The copies on the file's
shelves go back to their places, before any others there, and photos replace the ones you have.
These files can also be downloaded and restored from the *Backup* page.
The export keeps each book's cover link but not the image files: run `make covers` after restoring,
or use the full backup instead, which has them.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PERSEPHONE_DB` | `local/persephone.db` | SQLite file |
| `PERSEPHONE_DATABASE_URL` | – | Full SQLAlchemy URL, overrides `PERSEPHONE_DB` |
| `PERSEPHONE_OWNER` | `Me` | Owner of new copies when none is given |
| `PERSEPHONE_OPENLIBRARY` | `1` | `0` disables ISBN lookups and Open Library covers |
| `PERSEPHONE_COVERS` | `covers/` next to the database | Folder for downloaded covers |
| `PERSEPHONE_CURRENCY` | `$` | Symbol shown next to prices in the Budget tab |
| `PERSEPHONE_ALLOWED_HOSTS` | – | More host names to answer to, separated by commas (`*` for any) |

Persephone has no login, so it only answers to this computer's own names (`localhost`,
`127.0.0.1`, `::1`) and its `--host`, and refuses what other web sites ask it for, other than links. To open it
from another device, with `--host 0.0.0.0`, list the names or addresses you'll use in
`PERSEPHONE_ALLOWED_HOSTS`: anyone who can reach it can then read and change your library.

The schema is created automatically on start-up, new tables included, and older
databases are upgraded where needed (for example to make a book's status
optional). For other model changes, export your data, delete the database and
import it back.

## Project layout

```
src/persephone/
  web.py          FastAPI app factory and `python -m persephone.web`
  api.py          JSON API under /api
  services.py     business logic shared by the API and the CLIs
  budget.py       Budget tab: carts, prices and their effect on ownership
  stories.py      Writing tab: stories, comments and their backup
  mentions.py     what comments point to: @author:"…" and #12
  metrics.py      Metrics tab: streaks, reading days, pace and finished books
  covers.py       local copies of the book covers
  photos.py       square author photos (upload checks)
  models.py       SQLAlchemy models (Book, Author, Publisher, Character, Copy, Cart, Story...)
  schemas.py      Pydantic request/response models and validation
  importer.py     info/ importer (YAML, Goodreads, CSV, JSON)
  userdata.py     JSON backup and restore
  backup.py       the zip with everything: downloaded, and saved each day on closing
  seed.py         demo data
  openlibrary.py  ISBN lookup
  isbn.py         ISBN-10/13 validation and normalization
  static/         the frontend (index.html, app.css, app.js, and editor.js: the text editor)
tests/            pytest suite
```

### API overview

`GET/POST /api/books` (filters: `q status favorite owned owner author language tag lent
min_rating`, `sort`, `order`, `limit`, `offset`) ·
`GET /api/books/facets` (owners, languages and tags with their counts, same filters) ·
`GET/PATCH/DELETE /api/books/{id}` · `POST /api/books/{id}/copies` ·
`PATCH/DELETE /api/copies/{id}` · `POST /api/books/{id}/characters` ·
`DELETE /api/books/{id}/characters/{id}` · `GET /api/characters` · `GET/PATCH /api/characters/{id}` ·
`GET/POST /api/stories` · `GET/PATCH/DELETE /api/stories/{id}` ·
`GET/POST /api/stories/{id}/comments` · `PATCH/DELETE /api/comments/{id}` · `GET /api/mentions` · `GET/PATCH /api/authors/{id}` ·
`PUT/DELETE /api/authors/{id}/photo` (the image as the body) ·
`GET /api/authors | /api/publishers | /api/tags |
/api/owners | /api/stats | /api/metrics | /api/config` (authors and publishers include their details) · `GET /api/lookup/isbn/{isbn}` ·
`GET /api/carts | /api/carts/active | /api/carts/{id}` · `POST /api/carts/active/items` ·
`PATCH/DELETE /api/carts/{id}` · `POST /api/carts/{id}/save | buy | edit` ·
`PATCH/DELETE /api/cart-items/{id}` ·
`GET /api/covers` · `POST /api/covers/download` · `GET /api/backup` · `GET /api/export` · `POST /api/import` ·
`POST /api/import/file?name=books.csv` (the CSV file as the body).

## Theme

The palette follows classical paintings of Persephone: laurel green, pomegranate
red and a little gold on parchment, with a deep-green dark mode. All colors are
CSS custom properties at the top of `src/persephone/static/app.css`.

## License

Persephone is free software under the [GNU General Public License v3.0](LICENSE) or any later version.
