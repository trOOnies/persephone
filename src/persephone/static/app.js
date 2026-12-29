// Persephone — a small, dependency-free single page app talking to /api.

import { COLORS, createEditor } from "./editor.js";

// Two statuses: ownership first, then (only for owned books) the reading status.
const OWNERSHIP = { wanted: "Wanted", owned: "Owned" };
const STATUS = { to_read: "To read", reading: "Reading", read: "Read", abandoned: "Abandoned" };
// The kinds of copy: "Owned" is one of these (a fanfic you read on the web is an Online copy).
const FORMATS = { physical: "Physical", pdf: "PDF", epub: "EPUB", online: "Online" };
const FORMAT_ICONS = { physical: "book", pdf: "file", epub: "tablet", online: "globe" };
const SORTS = {
  shelf: { label: "Favorites, owned, A–Z", order: "asc" },
  title: { label: "Title", order: "asc" },
  author: { label: "Author", order: "asc" },
  added: { label: "Recently added", order: "desc" },
  updated: { label: "Recently updated", order: "desc" },
  rating: { label: "Rating", order: "desc" },
  year: { label: "Year published", order: "desc" },
  finished: { label: "Recently finished", order: "desc" },
};
const DEFAULT_SORT = "shelf";
const PAGE_SIZE = 50; // 10 columns x 5 rows on a full-width 1920px window

// localStorage can throw (private windows, blocked storage): it only keeps conveniences.
const storage = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
  },
};

const state = {
  config: { default_owner: "Me", openlibrary: true, version: "", currency: "$" },
  layout: storage.get("persephone.layout") || "grid",
  library: null, // { params, items, total, page, pages }
  writing: null, // the open story
  unsaved: new Map(), // stories with changes to save, by id: also after leaving their page
  commentDrafts: new Map(), // comments left half written, by story
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const view = $("#view");

// ----------------------------------------------------------------- helpers --

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function icon(name) {
  const paths = {
    heart: '<path d="M12 20s-7-4.4-9.2-9A5 5 0 0 1 12 6a5 5 0 0 1 9.2 5c-2.2 4.6-9.2 9-9.2 9z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    door: '<path d="M13 4h3a2 2 0 0 1 2 2v14"/><path d="M2 20h3"/><path d="M13 20h9"/><path d="M10 12v.01"/><path d="M13 4.562v16.157a1 1 0 0 1-1.242.97L5 20V5.562a2 2 0 0 1 1.515-1.94l4-1A2 2 0 0 1 13 4.561z"/>',
    back: '<path d="M15 18l-6-6 6-6"/>',
    next: '<path d="M9 18l6-6-6-6"/>',
    cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a1 1 0 0 0 1 .8h9.6a1 1 0 0 0 1-.8L21 7H6.2"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
    save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h8V3M8 21v-7h8v7"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    book: '<path d="M5 4h10a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4V4z"/><path d="M5 16a4 4 0 0 1 4-4h10"/>',
    tablet: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M11 18h2"/>',
    headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1"/><rect x="17" y="14" width="4" height="6" rx="1"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
    return: '<path d="M9 14l-4-4 4-4"/><path d="M5 10h9a5 5 0 0 1 0 10h-2"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    redo: '<path d="M15 14l4-4-4-4"/><path d="M19 10h-9a5 5 0 0 0 0 10h2"/>',
    comment: '<path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/>',
    quote: '<path d="M10 7H5v6h5V7zM10 13c0 3-1.5 4-4 5M19 7h-5v6h5V7zM19 13c0 3-1.5 4-4 5"/>',
    eraser: '<path d="M8 20l-5-5L14 4l7 7-9 9z"/><path d="M8.5 9.5l7 7M8 20h13"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  };
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ""}</svg>`;
}

function hashString(text) {
  let h = 0;
  for (const ch of String(text)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h;
}

function isoDay(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const today = () => isoDay(new Date());

function formatDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function plural(n, word, many = `${word}s`) {
  return `${n.toLocaleString()} ${n === 1 ? word : many}`;
}

function splitList(text) {
  return String(text || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
}

function debounce(fn, ms) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

// --------------------------------------------------------------------- api --

class ApiError extends Error {}

function describeError(detail, status) {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail.map((d) => {
      const where = (d.loc || []).filter((p) => p !== "body").join(" → ");
      const msg = String(d.msg || "").replace(/^Value error, /, "");
      return where ? `${where}: ${msg}` : msg;
    }).join(" · ");
  }
  return `Request failed (${status})`;
}

// body is sent as JSON; raw (a File or Blob) is sent as it is, e.g. an image.
async function api(path, { method = "GET", body, raw, query } = {}) {
  let url = `/api${path}`;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") qs.set(k, v);
    if ([...qs].length) url += `?${qs}`;
  }
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  } else if (raw !== undefined) {
    options.headers["Content-Type"] = raw.type || "application/octet-stream";
    options.body = raw;
  }
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new ApiError("Cannot reach the Persephone server. Is it running?");
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new ApiError(describeError(data?.detail, response.status)), { status: response.status });
  return data;
}

// ------------------------------------------------------------------- toast --

// A manual popover: in the top layer, so above everything, and only closed by
// its button or the timer. Errors stay until dismissed; other messages hide
// after a moment, but not while the pointer or focus is on the toast.
const toastEl = $("#toast");
let toastTimer;
let toastError = false;
let toastReturnFocus = null;

function scheduleToastHide(ms) {
  clearTimeout(toastTimer);
  if (!toastError) toastTimer = setTimeout(() => toastEl.hidePopover(), ms);
}

function announce(message) {
  if (document.ariaNotify) { document.ariaNotify(message); return; }
  const live = $("#toast-announcer");
  live.textContent = "";
  setTimeout(() => { live.textContent = message; }, 50);
}

function toast(message, { error = false } = {}) {
  // Behind a modal it would be inert and easily missed: wait until it closes.
  const modal = $("dialog[open]");
  if (modal) {
    modal.addEventListener("close", () => toast(message, { error }), { once: true });
    return;
  }
  $(".toast-text", toastEl).textContent = message;
  toastEl.classList.toggle("is-error", error);
  toastError = error;
  if (!toastEl.matches(":popover-open")) toastEl.showPopover();
  announce(error ? `Error: ${message}` : message);
  if (!toastEl.matches(":hover, :focus-within")) scheduleToastHide(2800);
  else clearTimeout(toastTimer);
}

toastEl.addEventListener("mouseenter", () => clearTimeout(toastTimer));
toastEl.addEventListener("mouseleave", () => { if (!toastEl.matches(":focus-within")) scheduleToastHide(2000); });
toastEl.addEventListener("focusin", (event) => {
  if (!toastEl.contains(event.relatedTarget)) toastReturnFocus = event.relatedTarget;
  clearTimeout(toastTimer);
});
toastEl.addEventListener("focusout", (event) => {
  if (!toastEl.contains(event.relatedTarget) && !toastEl.matches(":hover")) scheduleToastHide(2000);
});
// Closing with focus inside (its button): give focus back to where it was.
toastEl.addEventListener("beforetoggle", (event) => {
  if (event.newState !== "closed") return;
  clearTimeout(toastTimer);
  if (toastEl.contains(document.activeElement)) {
    (toastReturnFocus?.isConnected ? toastReturnFocus : view).focus({ preventScroll: true });
  }
  toastReturnFocus = null;
});

// ---------------------------------------------------------------- dialogs --

// Can this browser keep a closing dialog in the top layer while it fades out
// (transitions on overlay and display)? Firefox parses allow-discrete without
// animating display, so probe it. Checked lazily: it needs document.body.
let topLayerExit;
function supportsTopLayerExit() {
  if (topLayerExit !== undefined) return topLayerExit;
  topLayerExit = false;
  if (CSS.supports("overlay", "auto") && CSS.supports("transition-behavior", "allow-discrete")) {
    const probe = document.createElement("div");
    // !important beats the reduced-motion reset; the shorthand is fine in a probe.
    probe.style.cssText = "transition: display 1s allow-discrete !important; display: block;";
    document.body.append(probe);
    getComputedStyle(probe).display;
    probe.style.display = "none";
    topLayerExit = getComputedStyle(probe).display === "block";
    probe.remove();
  }
  return topLayerExit;
}

function openDialog(dialog) {
  dialog.removeAttribute("data-closing"); // reopened while fading out
  if (!dialog.open) dialog.showModal();
}

// Close with the exit fade. Where the browser can't animate it, run the fade
// with [data-closing] while the dialog is still open, then close it.
async function closeDialog(dialog, returnValue) {
  if (!dialog?.open || dialog.hasAttribute("data-closing")) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute("data-closing", "");
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    }
    if (!dialog.hasAttribute("data-closing")) return; // reopened meanwhile
    dialog.removeAttribute("data-closing");
  }
  dialog.close(returnValue);
}

for (const dialog of $$("dialog.dialog")) {
  // Esc (and native light dismiss) go through the same fade.
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeDialog(dialog); });
}

const confirmEl = $("#confirm-dialog");
// Its buttons submit a method="dialog" form, which would close it instantly.
$("form", confirmEl).addEventListener("submit", (event) => {
  event.preventDefault();
  closeDialog(confirmEl, event.submitter?.value ?? "");
});
// closedby="any" light dismiss, for browsers without it (Safari). A backdrop
// click targets the dialog itself, and lands outside its box.
if (!("closedBy" in HTMLDialogElement.prototype)) {
  confirmEl.addEventListener("click", (event) => {
    if (event.target !== confirmEl) return;
    const r = confirmEl.getBoundingClientRect();
    const inside = r.top <= event.clientY && event.clientY <= r.bottom && r.left <= event.clientX && event.clientX <= r.right;
    if (!inside) closeDialog(confirmEl);
  });
}

function confirmDialog(text, okLabel = "Delete") {
  const dialog = $("#confirm-dialog");
  $("#confirm-text", dialog).textContent = text;
  $("#confirm-ok", dialog).textContent = okLabel;
  dialog.returnValue = "";
  openDialog(dialog);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });
  });
}

// ------------------------------------------------------------- rendering --

// lazy: off for covers likely in the first screen; high: the page's main (LCP) cover.
function coverHtml(book, { lazy = true, high = false } = {}) {
  const variant = hashString(book.title) % 6;
  // The downloaded copy first; the online one only until it has been saved.
  const src = book.local_cover
    || book.cover_url
    || (state.config.openlibrary && book.isbn
      ? `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(book.isbn)}-L.jpg?default=false`
      : null);
  return `
    <div class="cover">
      <div class="cover-art v${variant}" aria-hidden="true">
        <div class="cover-title">${esc(book.title)}</div>
        <div class="cover-seed"></div>
        <div class="cover-author">${esc(book.authors[0] || "")}</div>
      </div>
      ${src ? `<img src="${esc(src)}" alt=""${high ? ' fetchpriority="high"' : lazy ? ' loading="lazy"' : ""} decoding="async" data-cover style="position:relative">` : ""}
    </div>`;
}

const STAR_PATH = "M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z";

function starsHtml(value, { size } = {}) {
  const v = Number(value) || 0;
  let html = `<span class="stars"${size ? ` style="--size:${size}"` : ""} aria-hidden="true">`;
  for (let i = 1; i <= 5; i++) {
    const fill = Math.max(0, Math.min(1, v - (i - 1))) * 100;
    html += `<span class="star"><svg viewBox="0 0 24 24"><path class="bg" d="${STAR_PATH}"/></svg>`
      + `<span class="clip" style="width:${fill}%"><svg viewBox="0 0 24 24" style="width:var(--size);height:var(--size)"><path class="fg" d="${STAR_PATH}"/></svg></span></span>`;
  }
  return `${html}</span>`;
}

function ratingText(value) {
  return value ? `${value} out of 5 stars` : "Not rated";
}

function statusPill(status) {
  return `<span class="pill status-${esc(status)}">${esc(STATUS[status] || status)}</span>`;
}

function isLent(book) {
  return book.copies.some((c) => c.lent_to);
}

const EAGER_COVERS = 10; // about the first screen of the grid (one 10-column row) or list

function bookCard(book, index = Infinity) {
  const authors = book.authors.join(", ") || "Unknown author";
  return `
    <article class="card" data-book="${book.id}">
      <a class="card-link" href="#/book/${book.id}">
        ${coverHtml(book, { lazy: index >= EAGER_COVERS })}
        <h3 class="card-title" style="margin-top:10px">${esc(book.title)}</h3>
        <p class="card-authors">${esc(authors)}</p>
      </a>
      <div class="card-meta">
        ${book.rating ? `<span title="${esc(ratingText(book.rating))}">${starsHtml(book.rating, { size: "0.9rem" })}<span class="visually-hidden">${esc(ratingText(book.rating))}</span></span>` : ""}
        ${book.wanted ? wantedPill() : ""}
        ${book.status ? statusPill(book.status) : ""}
        ${isLent(book) ? '<span class="pill lent">Lent</span>' : ""}
      </div>
      ${ownButton(book)}
      ${favButton(book)}
    </article>`;
}

function wantedPill() {
  return '<span class="pill status-wanted">Wanted</span>';
}

// The cover's ownership button loops: nothing -> Wanted -> Owned -> nothing.
const NEXT_OWNERSHIP = { "": "wanted", wanted: "owned", owned: "" };

function ownButton(book) {
  const current = book.ownership || "";
  const next = NEXT_OWNERSHIP[current];
  const now = current ? OWNERSHIP[current] : "Not owned or wanted";
  const label = `${now}. ${next ? `Mark “${book.title}” as ${OWNERSHIP[next].toLowerCase()}` : `Clear the ownership of “${book.title}”`}`;
  return `<button type="button" class="card-btn own-btn" data-own="${book.id}" data-ownership="${current || "none"}" aria-label="${esc(label)}" title="${esc(now)}">${icon(current === "owned" ? "check" : "plus")}</button>`;
}

function favButton(book) {
  const label = book.favorite ? `Remove “${book.title}” from favorites` : `Add “${book.title}” to favorites`;
  return `<button type="button" class="card-btn fav-btn" data-fav="${book.id}" aria-pressed="${book.favorite}" aria-label="${esc(label)}" title="${book.favorite ? "Favorite" : "Mark as favorite"}">${icon("heart")}</button>`;
}

function bookRow(book, index = Infinity) {
  const sub = [book.subtitle, book.series && `${book.series}${book.series_index != null ? ` #${book.series_index}` : ""}`, book.published_year]
    .filter(Boolean).join(" · ");
  return `
    <article class="row" data-book="${book.id}">
      ${coverHtml(book, { lazy: index >= EAGER_COVERS })}
      <div style="min-width:0">
        <a class="row-title" href="#/book/${book.id}">${esc(book.title)}</a>
        ${sub ? `<div class="row-sub">${esc(sub)}</div>` : ""}
      </div>
      <div class="row-authors">${esc(book.authors.join(", "))}</div>
      <div class="row-rating" title="${esc(ratingText(book.rating))}">${book.rating ? starsHtml(book.rating, { size: "0.85rem" }) : ""}</div>
      <div class="card-meta">
        ${book.wanted ? wantedPill() : ""}
        ${book.status ? statusPill(book.status) : ""}
        ${book.owned ? `<span class="pill owned">${plural(book.copies.length, "copy", "copies")}</span>` : ""}
      </div>
      <div class="row-actions">${ownButton(book)}${favButton(book)}</div>
    </article>`;
}

// ------------------------------------------------------------------ router --

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), params: new URLSearchParams(query) };
}

function libraryHref(params) {
  const qs = params.toString();
  return `#/${qs ? `?${qs}` : ""}`;
}

function setNav(section) {
  for (const link of $$("[data-nav]")) {
    if (link.dataset.nav === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function setTitle(text) {
  document.title = text ? `${text} · Persephone` : "Persephone";
}

async function route() {
  const { parts, params } = parseHash();
  const [section = "library", id] = parts;
  if (section !== "writing" || Number(id) !== state.writing?.id) closeStory();
  try {
    if (section === "favorites") {
      // The old Favorites page is now the library's favorites filter.
      params.set("fav", "1");
      history.replaceState(null, "", libraryHref(params));
      await renderLibrary(params);
    } else if (section === "library") {
      await renderLibrary(params);
    } else if (section === "book" && id) {
      await renderBookPage(Number(id));
    } else if (section === "authors") {
      await renderAuthors(params);
    } else if (section === "author" && id) {
      await renderAuthorPage(Number(id));
    } else if (section === "character" && id) {
      await renderCharacterPage(Number(id));
    } else if (section === "writing") {
      if (id) await renderStory(Number(id), params);
      else await renderWriting();
    } else if (section === "shelves") {
      await renderShelves();
    } else if (section === "budget") {
      await renderBudget();
    } else if (section === "stats") {
      await renderStats();
    } else if (section === "metrics") {
      await renderMetrics();
    } else if (section === "data") {
      await renderBackup();
    } else if (section === "help" || section.startsWith("help-")) { // #help-quotes: a link to a part of it
      if (view.dataset.view !== "help") renderHelp();
      document.getElementById(section)?.scrollIntoView();
    } else {
      setNav(null);
      view.dataset.view = "missing";
      view.innerHTML = `<div class="empty"><h2>Nothing grows here</h2><p>This page does not exist.</p><a class="btn btn-primary" href="#/">Back to the library</a></div>`;
    }
  } catch (error) {
    view.dataset.view = "error";
    view.innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${esc(error.message)}</p><a class="btn" href="#/">Back to the library</a></div>`;
  }
}

// -------------------------------------------------------- view transitions --

function coverIn(bookId) {
  return view.dataset.view === "book"
    ? $(".detail-side .cover", view)
    : $(`[data-book="${bookId}"] .cover`, view);
}

// Swap the page (library <-> book, authors <-> author) in a view transition:
// the page cross-fades, and with a bookId that book's cover morphs between the
// card and the book page (with an authorId, the author's photo). The data must
// be fetched already, as the page is frozen during update.
async function swapView(update, { bookId, authorId } = {}) {
  const hadView = Boolean(view.dataset.view); // false on the first load
  const done = () => {
    // The clicked link is gone: move focus to the new page, not the document.
    if (hadView && (!document.activeElement || document.activeElement === document.body)) view.focus({ preventScroll: true });
  };
  if (!document.startViewTransition || !hadView) {
    update();
    done();
    return;
  }
  const find = bookId != null ? () => coverIn(bookId) : authorId != null ? () => avatarIn(authorId) : null;
  const name = (el) => { if (el) el.style.viewTransitionName = bookId != null ? "book-cover" : "author-photo"; return el; };
  const from = find ? name(find()) : null;
  let to = null;
  const transition = document.startViewTransition(() => {
    update(); // replaces `from`, so the name is never on two elements
    if (from) to = name(find());
  });
  transition.ready.catch(() => { /* skipped, e.g. by going to yet another page: the update still ran */ });
  transition.finished.finally(() => {
    if (to) to.style.viewTransitionName = "";
    done();
  });
  await transition.updateCallbackDone;
}

// ----------------------------------------------------------------- library --

async function renderLibrary(params) {
  setNav("library");
  setTitle("Library");
  if (view.dataset.view === "library") {
    // A filter, search or page change: only the results update.
    syncToolbar(params);
    await loadBooks(params);
    return;
  }
  // Arriving from another page: fetch first, then swap in the whole page.
  const fromBook = view.dataset.view === "book" ? state.book?.id : undefined;
  await loadBooks(params, {
    paint: (fill) => swapView(() => {
      view.dataset.view = "library";
      view.innerHTML = libraryShell();
      bindLibraryToolbar();
      syncToolbar(params);
      fill();
    }, { bookId: fromBook }),
  });
}

function libraryShell() {
  return `
    <div class="page-head">
      <div>
        <h1>Library</h1>
        <p class="lede">Every book you own, read, or dream of reading.</p>
        <span class="ornament" aria-hidden="true"></span>
      </div>
      <button type="button" class="btn btn-accent" data-action="add-book" title="Add book (n)">${icon("plus")} Add book</button>
    </div>
    <section class="toolbar" aria-label="Filters">
      <div class="toolbar-row">
        <label class="search">
          <span class="visually-hidden">Search</span>
          ${icon("search")}
          <input type="search" name="q" placeholder="Search title, author, series, ISBN…" autocomplete="off">
        </label>
        <label class="visually-hidden" for="filter-sort">Sort by</label>
        <select id="filter-sort" name="sort" class="select-compact">
          ${Object.entries(SORTS).map(([k, s]) => `<option value="${k}">${esc(s.label)}</option>`).join("")}
        </select>
      </div>
      <div class="toolbar-row">
        <label class="visually-hidden" for="filter-own">Ownership</label>
        <select id="filter-own" name="own" class="select-compact">
          <option value="">Owned or not</option>
          ${Object.entries(OWN_FILTERS).map(([k, label]) => `<option value="${k}">${esc(label)}</option>`).join("")}
        </select>
        <div class="chips" role="group" aria-label="Reading status">
          <button type="button" class="chip" data-status="">All</button>
          ${Object.entries(STATUS).map(([k, label]) => `<button type="button" class="chip" data-status="${k}">${esc(label)}</button>`).join("")}
        </div>
        <button type="button" class="chip chip-fav" data-filter-fav>${icon("heart")} Favorites</button>
        <label class="visually-hidden" for="filter-owner">Owner</label>
        <select id="filter-owner" name="owner" class="select-compact"><option value="">Any owner</option></select>
        <label class="visually-hidden" for="filter-language">Language</label>
        <select id="filter-language" name="language" class="select-compact"><option value="">Any language</option></select>
        <label class="visually-hidden" for="filter-tag">Tag</label>
        <select id="filter-tag" name="tag" class="select-compact"><option value="">Any tag</option></select>
        <span id="author-filter"></span>
      </div>
    </section>
    <div class="result-meta">
      <span id="result-count" aria-live="polite"></span>
      <nav class="pager" data-pager aria-label="Pages, top"></nav>
      <div class="segmented" role="group" aria-label="Layout">
        <button type="button" data-layout="grid">${icon("grid")} Covers</button>
        <button type="button" data-layout="list">${icon("list")} List</button>
      </div>
    </div>
    <div id="results"></div>
    <nav class="pager pager-bottom" data-pager aria-label="Pages, bottom"></nav>`;
}

const OWN_FILTERS = { owned: "Owned", wanted: "Wanted", none: "Neither owned nor wanted", not_owned: "Not owned", lent: "Lent out" };

function ownFilterQuery(own) {
  return {
    owned: own === "owned" || own === "lent" ? true : own === "not_owned" || own === "none" || own === "wanted" ? false : null,
    wanted: own === "wanted" ? true : own === "none" ? false : null,
    lent: own === "lent" ? true : null,
  };
}

function matchesFilters(book, params) {
  // Whether the book still belongs in the list after a change made from it.
  const status = params.get("status");
  const own = ownFilterQuery(params.get("own"));
  return !(params.get("fav") && !book.favorite)
    && !(status && status !== book.status)
    && !(own.owned !== null && own.owned !== book.owned)
    && !(own.wanted !== null && own.wanted !== book.wanted)
    && !(own.lent && !isLent(book));
}

function currentParams() {
  return parseHash().params;
}

function updateParams(changes, { replace = false } = {}) {
  const params = currentParams();
  if (!("page" in changes)) params.delete("page"); // a new search or filter starts at page 1
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === undefined || value === "") params.delete(key);
    else params.set(key, value);
  }
  const href = libraryHref(params);
  if (replace) history.replaceState(null, "", href);
  else history.pushState(null, "", href);
  route();
}

function bindLibraryToolbar() {
  const search = $('input[name="q"]', view);
  search.addEventListener("input", debounce(() => updateParams({ q: search.value.trim() }, { replace: true }), 250));
  $("#filter-sort", view).addEventListener("change", (e) => updateParams({ sort: e.target.value === DEFAULT_SORT ? null : e.target.value, order: null }));
  $("#filter-own", view).addEventListener("change", (e) => updateParams({ own: e.target.value }));
  $("#filter-owner", view).addEventListener("change", (e) => updateParams({ owner: e.target.value }));
  $("#filter-language", view).addEventListener("change", (e) => updateParams({ language: e.target.value }));
  $("#filter-tag", view).addEventListener("change", (e) => updateParams({ tag: e.target.value }));
  for (const chip of $$("[data-status]", view)) {
    chip.addEventListener("click", () => updateParams({ status: chip.dataset.status }));
  }
  $("[data-filter-fav]", view).addEventListener("click", () => updateParams({ fav: currentParams().get("fav") ? null : "1" }));
  for (const button of $$("[data-layout]", view)) {
    button.addEventListener("click", () => {
      state.layout = button.dataset.layout;
      storage.set("persephone.layout", state.layout);
      syncLayoutButtons();
      renderResults();
    });
  }
  $("#author-filter", view).addEventListener("click", (e) => {
    const clear = e.target.closest("[data-clear-filter]");
    if (clear) updateParams({ [clear.dataset.clearFilter]: null });
  });
}

function syncLayoutButtons() {
  for (const button of $$("[data-layout]", view)) {
    button.setAttribute("aria-pressed", String(button.dataset.layout === state.layout));
  }
}

function syncToolbar(params) {
  const search = $('input[name="q"]', view);
  if (document.activeElement !== search) search.value = params.get("q") || "";
  $("#filter-sort", view).value = SORTS[params.get("sort")] ? params.get("sort") : DEFAULT_SORT;
  $("#filter-own", view).value = params.get("own") || "";
  setSelectValue($("#filter-owner", view), params.get("owner") || "");
  setSelectValue($("#filter-language", view), params.get("language") || "");
  setSelectValue($("#filter-tag", view), params.get("tag") || "");
  for (const chip of $$("[data-status]", view)) {
    chip.setAttribute("aria-pressed", String(chip.dataset.status === (params.get("status") || "")));
  }
  $("[data-filter-fav]", view).setAttribute("aria-pressed", String(Boolean(params.get("fav"))));
  // Filters that come from a link, not from a menu.
  $("#author-filter", view).innerHTML = ["author", "series"].filter((key) => params.get(key)).map((key) => {
    const name = esc(params.get(key));
    return `<button type="button" class="chip" aria-pressed="true" data-clear-filter="${key}" aria-label="Stop filtering by ${name}">${name} ${icon("x")}</button>`;
  }).join(" ");
  syncLayoutButtons();
}

function setSelectValue(select, value) {
  if (value && ![...select.options].some((o) => o.value === value)) {
    select.add(new Option(value, value));
  }
  select.value = value;
}

// The filter menus' choices, counted with the other filters applied.
function fetchFacets(params) {
  const { sort, order, limit, offset, ...filters } = apiQuery(params, 0);
  return api("/books/facets", { query: filters }).catch(() => null); // the filters still work without the lists
}

function fillFacets(facets, params) {
  if (!facets) return;
  fillSelect($("#filter-owner", view), "Any owner", facets.owners, params.get("owner"));
  fillSelect($("#filter-language", view), "Any language", facets.languages, params.get("language"));
  fillSelect($("#filter-tag", view), "Any tag", facets.tags, params.get("tag"));
}

function fillSelect(select, emptyLabel, items, selected) {
  if (!select) return;
  // The address may spell the name in another case; with no books left it is not in the list.
  const current = selected && (items.find((i) => i.name === selected)
    || items.find((i) => i.name.toLowerCase() === selected.toLowerCase())
    || { name: selected, count: 0 });
  const shown = current && !items.includes(current) ? [...items, current] : items;
  select.innerHTML = `<option value="">${esc(emptyLabel)}</option>`
    + shown.map((i) => `<option value="${esc(i.name)}">${esc(i.name)} (${i.count})</option>`).join("");
  select.value = current ? current.name : "";
}

function apiQuery(params, offset) {
  const sort = SORTS[params.get("sort")] ? params.get("sort") : DEFAULT_SORT;
  const own = params.get("own");
  return {
    q: params.get("q"),
    status: params.get("status"),
    owner: params.get("owner"),
    language: params.get("language"),
    tag: params.get("tag"),
    author: params.get("author"),
    series: params.get("series"),
    favorite: params.get("fav") ? true : null,
    ...ownFilterQuery(own),
    sort,
    order: params.get("order") || SORTS[sort].order,
    limit: PAGE_SIZE,
    offset,
  };
}

function pageNumber(params) {
  const page = Number.parseInt(params.get("page"), 10);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

let loadToken = 0;
// paint(fill) wraps the results update, e.g. in a page swap.
async function loadBooks(params, { paint = (fill) => fill() } = {}) {
  const token = ++loadToken;
  const page = pageNumber(params);
  const previous = state.library;
  const [result, facets] = await Promise.all([
    api("/books", { query: apiQuery(params, (page - 1) * PAGE_SIZE) }),
    fetchFacets(params),
  ]);
  if (token !== loadToken) return; // a newer request superseded this one
  const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  if (page > pages) {
    // Past the end (e.g. after books were removed): show the last page instead.
    updateParams({ page: pages > 1 ? pages : null }, { replace: true });
    return;
  }
  await paint(() => {
    state.library = { params: params.toString(), items: result.items, total: result.total, page, pages };
    renderResults();
    fillFacets(facets, params);
  });
  const withoutPage = (query) => { const p = new URLSearchParams(query); p.delete("page"); return p.toString(); };
  const turnedPage = previous && previous.page !== page
    && withoutPage(previous.params) === withoutPage(params);
  if (turnedPage) window.scrollTo(0, 0); // like a fresh page load, also for the bottom pager
}

function pageList(page, pages) {
  // 1 … 4 5 [6] 7 8 … 20
  const shown = new Set([1, pages]);
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= pages) shown.add(p);
  const list = [...shown].sort((a, b) => a - b);
  const out = [];
  list.forEach((p, i) => {
    if (i && p - list[i - 1] > 1) out.push(p - list[i - 1] === 2 ? p - 1 : null);
    out.push(p);
  });
  return out;
}

function pagerHtml(params, page, pages) {
  if (pages <= 1) return "";
  const href = (p) => {
    const next = new URLSearchParams(params);
    if (p > 1) next.set("page", p); else next.delete("page");
    return libraryHref(next);
  };
  const step = (p, inner, rel, disabled) => disabled
    ? `<span class="pager-step" aria-disabled="true">${inner}</span>`
    : `<a class="pager-step" href="${href(p)}" rel="${rel}">${inner}</a>`;
  const numbers = pageList(page, pages).map((p) => p === null
    ? '<span class="pager-gap" aria-hidden="true">…</span>'
    : p === page
      ? `<span class="pager-page" aria-current="page">${p}</span>`
      : `<a class="pager-page" href="${href(p)}" aria-label="Page ${p}">${p}</a>`).join("");
  return step(page - 1, `${icon("back")}Previous`, "prev", page === 1)
    + `<span class="pager-pages">${numbers}</span>`
    + step(page + 1, `Next${icon("next")}`, "next", page === pages);
}

function hasFilters(params) {
  return ["q", "status", "fav", "own", "owner", "language", "tag", "author", "series"].some((k) => params.get(k));
}

function renderResults() {
  const results = $("#results", view);
  if (!results || !state.library) return;
  const { items, total, page, pages } = state.library;
  const params = new URLSearchParams(state.library.params);
  const first = (page - 1) * PAGE_SIZE + 1;
  $("#result-count", view).textContent = !total ? ""
    : pages > 1 ? `${plural(total, "book")} · ${first}–${first + items.length - 1}` : plural(total, "book");
  // The same pager above and below the books.
  const pager = pagerHtml(params, page, pages);
  for (const nav of $$("[data-pager]", view)) {
    nav.innerHTML = pager;
    nav.hidden = !pager;
  }

  if (!items.length) {
    if (hasFilters(params)) {
      results.innerHTML = `<div class="empty"><h2>No books match</h2><p>Try a different search or filter.</p>
        <a class="btn" href="${libraryHref(new URLSearchParams())}">Clear filters</a></div>`;
    } else {
      results.innerHTML = `<div class="empty"><h2>Your library is an empty field</h2>
        <p>Plant the first seed: add a book, or bring yours from Goodreads or a spreadsheet on the <a href="#/data">Backup</a> page.</p>
        <button type="button" class="btn btn-accent" data-action="add-book">${icon("plus")} Add your first book</button></div>`;
    }
    return;
  }
  results.innerHTML = state.layout === "list"
    ? `<div class="book-list">${items.map(bookRow).join("")}</div>`
    : `<div class="book-grid">${items.map(bookCard).join("")}</div>`;
}

async function toggleFavorite(button) {
  const next = button.getAttribute("aria-pressed") !== "true";
  await toggleBookFlag(button, Number(button.dataset.fav), { favorite: next },
    (book) => (next ? `“${book.title}” added to favorites` : `“${book.title}” removed from favorites`));
}

async function cycleOwnership(button) {
  const id = Number(button.dataset.own);
  const book = loadedBooks().find((b) => b.id === id);
  if (!book) return;
  const next = NEXT_OWNERSHIP[book.ownership || ""];
  if (!(await confirmLeavingOwned(book, next))) return;
  await toggleBookFlag(button, id, { ownership: next || null }, (updated) => (
    next === "owned" ? `“${updated.title}” is owned: added a copy for ${state.config.default_owner}`
      : next === "wanted" ? `“${updated.title}” marked as wanted` : `“${updated.title}” is no longer owned`));
}

// The books shown as cards on the current page.
function loadedBooks() {
  return view.dataset.view === "author" ? state.authorPage?.books || [] : state.library?.items || [];
}

function isPlainCopy(copy) {
  // The copy "Owned" adds by itself: nothing in it is worth asking about.
  return copy.owner === state.config.default_owner
    && !copy.location && !copy.acquired_on && !copy.lent_to && !copy.notes;
}

async function confirmLeavingOwned(book, next) {
  // Leaving "owned" removes the copies and the reading status: ask only if that loses something.
  if (!book.owned || next === "owned") return true;
  if (!book.status && book.copies.length === 1 && isPlainCopy(book.copies[0])) return true;
  const copies = plural(book.copies.length, "copy", "copies");
  const text = `This removes ${copies} of “${book.title}”${book.status ? ` and its reading status (“${STATUS[book.status]}”)` : ""}.`;
  return confirmDialog(text, "Remove");
}

async function toggleBookFlag(button, id, changes, message) {
  if (button.getAttribute("aria-disabled") === "true") return; // still saving the last click
  // aria-disabled, not disabled: disabling the focused button drops focus to the page.
  button.setAttribute("aria-disabled", "true");
  const hadFocus = document.activeElement === button;
  const selector = button.hasAttribute("data-fav") ? `[data-fav="${id}"]` : `[data-own="${id}"]`;
  try {
    const book = await api(`/books/${id}`, { method: "PATCH", body: changes });
    if (state.library) {
      state.library.items = state.library.items.map((b) => (b.id === id ? book : b));
    }
    if (state.authorPage) {
      state.authorPage.books = state.authorPage.books.map((b) => (b.id === id ? book : b));
    }
    if (view.dataset.view === "author") renderAuthorBooks();
    else if (view.dataset.view === "library") {
      // When the change takes the book out of the filtered list, refill the page.
      const params = currentParams();
      if (!matchesFilters(book, params)) await loadBooks(params);
      else {
        renderResults();
        const token = loadToken;
        fetchFacets(params).then((facets) => { if (token === loadToken) fillFacets(facets, params); });
      }
    } else renderBookDetail(book);
    toast(message(book));
  } catch (error) {
    toast(error.message, { error: true });
  } finally {
    button.removeAttribute("aria-disabled");
    // The update re-rendered the button: keep focus on its replacement, or on
    // the page when the book left the filtered list.
    if (hadFocus && !button.isConnected && !view.contains(document.activeElement)) {
      ($(selector, view) || view).focus({ preventScroll: true });
    }
  }
}

// -------------------------------------------------------------- book page --

async function renderBookPage(id) {
  setNav(null);
  const hash = location.hash;
  let book;
  const quotes = loadQuotesQuietly(id); // never fails: the panel shows the error
  try {
    book = await api(`/books/${id}`); // before the swap, so the cover can morph
    await quotes;
  } catch (error) {
    if (location.hash !== hash) return;
    view.dataset.view = "book";
    view.innerHTML = `<div class="empty"><h2>Book not found</h2><p>${esc(error.message)}</p><a class="btn btn-primary" href="#/">Back to the library</a></div>`;
    return;
  }
  if (location.hash !== hash) return; // went somewhere else meanwhile
  // Back to where the book was opened from: an author's page, or the library.
  if (view.dataset.view === "author" && state.authorPage) {
    const { author } = state.authorPage;
    state.bookBack = { href: authorHref(author.id), label: author.name };
  } else if (view.dataset.view !== "book") state.bookBack = null;
  await swapView(() => {
    view.dataset.view = "book";
    renderBookDetail(book);
    window.scrollTo(0, 0);
  }, { bookId: id });
}

// Fetch a book's quotes without painting: the page shows them as it renders.
async function loadQuotesQuietly(bookId) {
  try {
    state.quotes = { bookId, items: await api(`/books/${bookId}/quotes`) };
  } catch (error) {
    state.quotes = { bookId, items: [], error: error.message };
  }
}

function rememberFocus() {
  const key = document.activeElement?.closest("[data-key]")?.dataset.key;
  return () => {
    if (key) $(`[data-key="${CSS.escape(key)}"]`, view)?.focus();
  };
}

function renderBookDetail(book) {
  if (view.dataset.view !== "book") return;
  state.book = book;
  setTitle(book.title);
  const restoreFocus = rememberFocus();
  const authors = book.authors.length
    ? book.authors.map((a, i) => `<a href="${authorHref(book.author_ids[i])}">${esc(a)}</a>`).join(", ")
    : '<span class="muted">Unknown author</span>';
  const meta = [
    ["Publisher", book.publisher],
    ["Published", book.published_year],
    ["First published", book.original_year !== book.published_year ? book.original_year : null],
    ["Pages", book.pages?.toLocaleString()],
    ["Language", book.language],
    ["Original title", book.original_title],
    ["Original language", book.original_language !== book.language ? book.original_language : null],
    ["Translated by", book.translator],
    ["ISBN", book.isbn],
    ["Added", formatDate(book.created_at.slice(0, 10))],
  ].filter(([, v]) => v !== null && v !== undefined && v !== "");

  view.innerHTML = `
    ${state.bookBack
      ? `<a class="back-link" href="${esc(state.bookBack.href)}">${icon("back")} ${esc(state.bookBack.label)}</a>`
      : `<a class="back-link" href="${esc(state.library ? libraryHref(new URLSearchParams(state.library.params)) : "#/")}">${icon("back")} Library</a>`}
    <div class="detail">
      <aside class="detail-side">
        ${coverHtml(book, { high: true })}
        <div class="actions">
          <button type="button" class="btn fav-toggle" data-key="fav" data-fav="${book.id}" aria-pressed="${book.favorite}">
            ${icon("heart")} ${book.favorite ? "Favorite" : "Add to favorites"}
          </button>
          <button type="button" class="btn" data-key="edit" data-action="edit-book">${icon("edit")} Edit</button>
          ${book.url ? `<a class="btn btn-secondary" href="${esc(book.url)}" target="_blank" rel="noopener noreferrer">${icon("external")} Read online</a>` : ""}
        </div>
      </aside>

      <div class="detail-main">
        <header class="detail-title">
          <h1>${esc(book.title)}</h1>
          ${book.subtitle ? `<p class="subtitle">${esc(book.subtitle)}</p>` : ""}
          <p class="byline">by ${authors}</p>
          ${book.series ? `<p class="series">${esc(book.series)}${book.series_index != null ? `, book ${esc(book.series_index)}` : ""}</p>` : ""}
        </header>
        ${book.series ? `<nav class="series-nav" aria-label="Other books in ${esc(book.series)}">${seriesNavHtml(book)}</nav>` : ""}

        <section class="panel" aria-labelledby="reading-title">
          <div class="section-title"><h2 id="reading-title">Status</h2></div>
          <div class="status-row">
            <span class="status-label" id="ownership-label">Ownership</span>
            <div class="status-picker chips" role="group" aria-labelledby="ownership-label">
              ${ownershipChips(book)}
            </div>
          </div>
          ${book.owned ? `<div class="status-row">
            <span class="status-label" id="status-label">Reading</span>
            <div class="status-picker chips" role="group" aria-labelledby="status-label">
              ${pickerChips(STATUS, book.status, "status")}
            </div>
          </div>` : ""}
          ${book.owned && book.pages ? progressHtml(book) : ""}
          <div class="rating-row" style="margin-top:16px">
            <span class="rating-input" role="slider" tabindex="0" data-key="rating" aria-label="Your rating"
              aria-valuemin="0" aria-valuemax="5" aria-valuenow="${book.rating || 0}" aria-valuetext="${esc(ratingText(book.rating))}">
              ${starsHtml(book.rating, { size: "1.9rem" })}
            </span>
            <span class="rating-value">${book.rating ? `${book.rating} / 5` : "Not rated"}</span>
            ${book.rating ? '<button type="button" class="btn btn-ghost btn-sm" data-key="clear-rating" data-action="clear-rating">Clear</button>' : ""}
          </div>
          <div class="dates">
            <div class="field">
              <label for="d-started">Started</label>
              <input type="date" id="d-started" data-key="started" data-date="started_on" value="${esc(book.started_on || "")}">
            </div>
            <div class="field">
              <label for="d-finished">Finished</label>
              <input type="date" id="d-finished" data-key="finished" data-date="finished_on" value="${esc(book.finished_on || "")}">
            </div>
          </div>
        </section>

        <section class="panel" aria-labelledby="review-title">
          <div class="section-title"><h2 id="review-title">Review &amp; notes</h2></div>
          <form id="review-form" class="field">
            <label class="visually-hidden" for="review">Review</label>
            <textarea id="review" name="review" rows="4" data-key="review" placeholder="What stayed with you?">${esc(book.review || "")}</textarea>
            <div class="actions" style="justify-content:flex-end">
              <button type="submit" class="btn btn-secondary" data-key="save-review">Save notes</button>
            </div>
          </form>
        </section>

        ${charactersPanelHtml(book)}

        ${quotesPanelHtml(book)}

        <section class="panel" aria-labelledby="copies-title">
          <div class="section-title">
            <h2 id="copies-title">Copies</h2>
            <button type="button" class="btn btn-secondary btn-sm" data-key="add-copy" data-action="add-copy">${icon("plus")} Add copy</button>
          </div>
          ${book.copies.length
            ? `<div class="copies">${book.copies.map(copyHtml).join("")}</div>`
            : '<p class="muted" style="margin:0;color:var(--ink-muted)">Nobody owns this one yet.</p>'}
        </section>

        <section class="panel" aria-labelledby="about-title">
          <div class="section-title"><h2 id="about-title">About the book</h2></div>
          ${meta.length ? `<dl class="meta-grid">${meta.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
          ${book.tags.length ? `<div class="chips" style="margin-top:14px">${book.tags.map((t) => `<a class="tag" href="#/?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join("")}</div>` : ""}
          ${book.description ? `<p class="description" style="margin-top:14px">${esc(book.description)}</p>` : ""}
          ${!meta.length && !book.tags.length && !book.description ? '<p style="margin:0;color:var(--ink-muted)">No details yet. Use “Edit” to add some.</p>' : ""}
        </section>

        ${book.author_ids.length ? '<section class="panel book-authors" hidden></section>' : ""}

        <div class="danger-zone">
          <button type="button" class="btn btn-danger" data-action="delete-book">${icon("trash")} Delete book</button>
        </div>
      </div>
    </div>`;
  bindRating($(".rating-input", view), book);
  if (book.series && state.seriesNav?.key !== seriesKey(book)) loadSeriesNav(book);
  const authorsBox = $(".book-authors", view);
  if (authorsBox) {
    fillBookAuthors(authorsBox, book);
    if (state.bookAuthors?.key !== book.author_ids.join(",")) loadBookAuthors(book);
  }
  if (!quotesFor(book)) loadQuotes(book.id);
  restoreFocus();
}

// ------------------------------------------------- series: previous / next --

function seriesKey(book) {
  return `${book.id}|${book.series}|${book.series_index}`;
}

function seriesNavHtml(book) {
  const nav = state.seriesNav?.key === seriesKey(book) ? state.seriesNav : null;
  if (!nav) return "";
  const link = (other, rel) => {
    if (!other) return '<span aria-hidden="true"></span>';
    const number = other.series_index != null ? `Book ${other.series_index}` : rel === "prev" ? "Previous" : "Next";
    return `<a class="series-link series-${rel}" href="#/book/${other.id}" rel="${rel}">
      ${rel === "prev" ? icon("back") : ""}<span><small>${esc(number)}</small>${esc(other.title)}</span>${rel === "next" ? icon("next") : ""}</a>`;
  };
  return link(nav.prev, "prev") + link(nav.next, "next");
}

async function loadSeriesNav(book) {
  const key = seriesKey(book);
  let items;
  try {
    ({ items } = await api("/books", { query: { series: book.series, sort: "title", limit: 500 } }));
  } catch { return; /* the page works without the links */ }
  // Series order: by number (unnumbered ones last), then by title.
  const rank = (b) => b.series_index ?? Number.MAX_VALUE;
  items.sort((a, b) => rank(a) - rank(b)); // stable: equal numbers keep A-Z order
  const at = items.findIndex((b) => b.id === book.id);
  state.seriesNav = { key, prev: items[at - 1] || null, next: items[at + 1] || null };
  const nav = $(".series-nav", view);
  if (nav && state.book?.id === book.id) nav.innerHTML = seriesNavHtml(state.book);
}

const NONE_LABEL = "—";

function pickerChips(options, current, kind) {
  // Nothing pressed means no value; pressing the pressed chip again clears it.
  return Object.entries(options).map(([k, label]) => `<button type="button" class="chip" data-key="${kind}-${k}"
    data-set-${kind}="${k}" aria-pressed="${current === k}">${esc(label)}</button>`).join("");
}

// ---------------------------------------------------------- pages progress --

// Books marked read before progress was tracked count as finished.
function pagesRead(book) {
  return book.pages_read ?? (book.status === "read" ? book.pages : 0);
}

function progressHtml(book) {
  const read = Math.min(pagesRead(book), book.pages);
  const pct = Math.round((read / book.pages) * 100);
  const text = `${read.toLocaleString()} of ${plural(book.pages, "page")}`;
  return `
    <div class="status-row progress-row">
      <span class="status-label" id="progress-label">Pages</span>
      <div class="progress-main">
        <div class="progress${read >= book.pages ? " is-done" : ""}" role="progressbar" aria-labelledby="progress-label"
          aria-valuemin="0" aria-valuemax="${book.pages}" aria-valuenow="${read}" aria-valuetext="${esc(`${text}, ${pct}%`)}">
          <span class="progress-fill" style="width:${pct}%"></span>
        </div>
        <form class="progress-form" id="progress-form">
          <label for="d-pages-read">Pages read</label>
          <input type="number" id="d-pages-read" name="pages_read" data-key="pages-read" min="0" step="1"
            inputmode="numeric" value="${read}" required>
          <span class="progress-of">of ${book.pages.toLocaleString()} · <strong>${pct}%</strong></span>
          <button type="submit" class="btn btn-secondary btn-sm" data-key="save-progress">Update</button>
        </form>
      </div>
    </div>`;
}

async function saveProgress(form) {
  const book = state.book;
  const input = form.elements.pages_read;
  const value = Number(input.value);
  if (input.value === "" || !Number.isInteger(value) || value < 0) {
    toast("Type the number of pages you have read, like 120.", { error: true });
    input.focus();
    return;
  }
  const wasRead = book.status === "read";
  const updated = await patchBook({ pages_read: value });
  if (!updated) return;
  const capped = value > updated.pages ? ` (the book has ${plural(updated.pages, "page")})` : "";
  if (updated.status === "read" && !wasRead) {
    toast(`Finished “${updated.title}”! Marked as read${capped}. ✨`);
    sparkle($(".progress", view));
  } else if (updated.status === "reading" && book.status !== "reading") {
    toast(`Page ${updated.pages_read} of ${updated.pages}: marked as reading`);
  } else {
    toast(`Progress saved: ${plural(updated.pages_read, "page")}${capped}`);
  }
}

// A burst of sparkles over an element, to celebrate finishing a book.
function sparkle(target) {
  if (!target || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const rect = target.getBoundingClientRect();
  const burst = document.createElement("div");
  burst.className = "sparkles";
  burst.setAttribute("aria-hidden", "true");
  burst.style.left = `${rect.left + rect.width / 2}px`;
  burst.style.top = `${rect.top + rect.height / 2}px`;
  const colors = ["var(--gold)", "var(--accent)", "var(--primary)", "#fff4c2"];
  for (let i = 0; i < 36; i++) {
    const spark = document.createElement("span");
    const angle = (i / 36) * Math.PI * 2 + Math.random() * 0.4;
    const reach = 50 + Math.random() * Math.max(80, rect.width / 2.2);
    spark.style.cssText = `--dx:${Math.cos(angle) * reach}px;--dy:${Math.sin(angle) * reach * 0.6 - 20}px;`
      + `--size:${8 + Math.random() * 12}px;--delay:${Math.random() * 180}ms;--spin:${Math.random() * 180 - 90}deg;color:${colors[i % colors.length]}`;
    burst.append(spark);
  }
  document.body.append(burst);
  target.classList.add("is-celebrating");
  setTimeout(() => { burst.remove(); target.classList.remove("is-celebrating"); }, 1600);
}

// Wanted, or owned as one or more kinds of copy: each kind pressed has a copy.
function ownershipChips(book) {
  const kinds = new Set(book.copies.map((c) => c.format));
  const chip = (key, label, pressed) => `<button type="button" class="chip" data-key="ownership-${key}"
    data-set-ownership="${key}" aria-pressed="${pressed}">${esc(label)}</button>`;
  return chip("wanted", OWNERSHIP.wanted, book.wanted)
    + '<span class="chips-divider" aria-hidden="true"></span>'
    + Object.entries(FORMATS).map(([k, label]) => chip(k, label, kinds.has(k))).join("");
}

function copyHtml(copy) {
  const iconName = FORMAT_ICONS[copy.format] || "book";
  const details = [copy.location, copy.acquired_on && `acquired ${formatDate(copy.acquired_on)}`].filter(Boolean).join(" · ");
  return `
    <div class="copy">
      <span class="copy-icon">${icon(iconName)}</span>
      <div class="copy-main">
        <div><strong>${esc(FORMATS[copy.format] || copy.format)}</strong> · ${esc(copy.owner)}
          ${copy.lent_to ? `<span class="pill lent">Lent to ${esc(copy.lent_to)}</span>` : ""}</div>
        ${details ? `<div class="muted">${esc(details)}</div>` : ""}
        ${copy.shelf_label ? `<div class="muted">On the shelf: <a href="#/shelves">${esc(copy.shelf_label)}</a></div>` : ""}
        ${copy.notes ? `<div class="muted">${esc(copy.notes)}</div>` : ""}
      </div>
      <div class="copy-actions">
        ${copy.lent_to ? `<button type="button" class="btn btn-ghost btn-icon" data-key="return-${copy.id}" data-return-copy="${copy.id}" aria-label="Mark as returned" title="Mark as returned">${icon("return")}</button>` : ""}
        <button type="button" class="btn btn-ghost btn-icon" data-key="edit-copy-${copy.id}" data-edit-copy="${copy.id}" aria-label="Edit copy" title="Edit copy">${icon("edit")}</button>
        <button type="button" class="btn btn-ghost btn-icon" data-delete-copy="${copy.id}" aria-label="Delete copy" title="Delete copy">${icon("trash")}</button>
      </div>
    </div>`;
}

async function patchBook(changes, successMessage) {
  const book = state.book;
  try {
    const updated = await api(`/books/${book.id}`, { method: "PATCH", body: changes });
    renderBookDetail(updated);
    if (successMessage) toast(successMessage);
    return updated;
  } catch (error) {
    toast(error.message, { error: true });
    renderBookDetail(book); // put the controls back the way they were
    return null;
  }
}

async function chooseOwnership(choice) {
  const book = state.book;
  if (choice === "wanted") { setOwnership(book.wanted ? "" : "wanted"); return; }
  const ofKind = book.copies.filter((c) => c.format === choice);
  const label = FORMATS[choice];
  try {
    if (!ofKind.length) {
      await api(`/books/${book.id}/copies`, { method: "POST", body: { format: choice } });
      toast(book.owned ? `Added a ${label} copy` : `Owned as ${label}. Edit the copy under Copies.`);
    } else if (ofKind.length === book.copies.length) {
      setOwnership(""); // its last kind of copy: no longer owned
      return;
    } else {
      if (!ofKind.every(isPlainCopy)
        && !(await confirmDialog(`Remove the ${label} ${ofKind.length > 1 ? "copies" : "copy"} of “${book.title}”?`, "Remove"))) return;
      for (const copy of ofKind) await api(`/copies/${copy.id}`, { method: "DELETE" });
      toast(`${label} ${ofKind.length > 1 ? "copies" : "copy"} removed`);
    }
    renderBookDetail(await api(`/books/${book.id}`));
  } catch (error) {
    toast(error.message, { error: true });
    renderBookDetail(await api(`/books/${book.id}`).catch(() => book));
  }
}

async function setOwnership(ownership) {
  const book = state.book;
  if ((book.ownership || "") === ownership) return;
  if (!(await confirmLeavingOwned(book, ownership))) return;
  const message = ownership === "owned" ? `Added a copy owned by ${state.config.default_owner}. Edit it under Copies.`
    : ownership === "wanted" ? "Marked as wanted" : "Ownership cleared";
  patchBook({ ownership: ownership || null }, message);
}

function setStatus(status) {
  const book = state.book;
  const changes = { status };
  if (status === "reading" && !book.started_on) changes.started_on = today();
  if (status === "read" && !book.finished_on) changes.finished_on = today();
  patchBook(changes, status ? `Marked as “${STATUS[status]}”` : "Status cleared");
}

function bindRating(el, book) {
  const stars = $$(".star", el);
  let preview = null;
  const paint = (value) => {
    stars.forEach((star, i) => {
      const fill = Math.max(0, Math.min(1, value - i)) * 100;
      $(".clip", star).style.width = `${fill}%`;
    });
  };
  const valueAt = (event) => {
    const star = event.target.closest(".star");
    if (!star) return null;
    const index = stars.indexOf(star);
    const rect = star.getBoundingClientRect();
    return index + (event.clientX - rect.left < rect.width / 2 ? 0.5 : 1);
  };
  const commit = (value) => patchBook({ rating: value || null }, value ? `Rated ${value} / 5` : "Rating cleared");
  const commitSoon = debounce(commit, 450);

  el.addEventListener("mousemove", (e) => {
    const v = valueAt(e);
    if (v !== null && v !== preview) { preview = v; paint(v); }
  });
  el.addEventListener("mouseleave", () => { preview = null; paint(book.rating || 0); });
  el.addEventListener("click", (e) => {
    const v = valueAt(e);
    if (v !== null) commit(v === book.rating ? null : v);
  });
  el.addEventListener("keydown", (e) => {
    let value = Number(el.getAttribute("aria-valuenow")) || 0;
    if (["ArrowRight", "ArrowUp"].includes(e.key)) value = Math.min(5, value + 0.5);
    else if (["ArrowLeft", "ArrowDown"].includes(e.key)) value = Math.max(0, value - 0.5);
    else if (e.key === "End") value = 5;
    else if (["Home", "Delete", "Backspace"].includes(e.key)) value = 0;
    else return;
    e.preventDefault();
    el.setAttribute("aria-valuenow", String(value));
    el.setAttribute("aria-valuetext", ratingText(value));
    paint(value);
    commitSoon(value);
  });
}

// ----------------------------------------------------------------- authors --

const AUTHOR_SORTS = { name: "Name", books: "Most books", born: "Year of birth" };

function initials(name) {
  const words = String(name).split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const picked = words.length > 1 ? [words[0], words.at(-1)] : words;
  return picked.map((w) => w.match(/\p{L}/u)[0]).join("").toUpperCase() || "?";
}

// Photos are square, so the circle never crops them unevenly; without one, initials.
function avatarHtml(author, { size = "md", lazy = true } = {}) {
  const variant = hashString(author.name) % 6;
  return `<span class="avatar avatar-${size} v${variant}" aria-hidden="true">
      <span class="avatar-initials">${esc(initials(author.name))}</span>
      ${author.photo ? `<img src="${esc(author.photo)}" alt=""${lazy ? ' loading="lazy"' : ' fetchpriority="high"'} decoding="async" data-photo>` : ""}
    </span>`;
}

// "AD" only where it matters: a life that started BC and ended AD.
function yearText(year, { ad = false } = {}) {
  return year < 0 ? `${-year} BC` : ad ? `AD ${year}` : String(year);
}

function deathText(author) {
  return yearText(author.year_deceased, { ad: author.year_born < 0 });
}

function lifeText(author) {
  const { year_born: born, year_deceased: died } = author;
  if (born == null && died == null) return "";
  if (died == null) return `born ${yearText(born)}`;
  return `${born != null ? yearText(born) : "?"}–${deathText(author)}`;
}

function ageText(author) {
  if (author.age == null) return "";
  return author.year_deceased != null ? `died at ${author.age}` : `${author.age} years old`;
}

function capitalize(text) {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function authorHref(id) {
  return `#/author/${id}`;
}

function authorsHref() {
  return `#/authors${state.authorsQuery ? `?${state.authorsQuery}` : ""}`;
}

function avatarIn(authorId) {
  return view.dataset.view === "author"
    ? $(".author-hero .avatar", view)
    : $(`[data-author="${authorId}"] .avatar`, view);
}

// For search: case and accents don't matter ("zafon" finds "Zafón").
function fold(text) {
  return String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

async function renderAuthors(params) {
  setNav("authors");
  setTitle("Authors");
  const authors = await api("/authors");
  state.authors = authors;
  const fromAuthor = view.dataset.view === "author" ? state.authorPage?.author.id : undefined;
  await swapView(() => {
    view.dataset.view = "authors";
    view.innerHTML = authorsShell();
    const search = $('input[name="q"]', view);
    const sort = $("#author-sort", view);
    search.value = params.get("q") || "";
    sort.value = AUTHOR_SORTS[params.get("sort")] ? params.get("sort") : "name";
    const update = () => {
      const next = new URLSearchParams();
      if (search.value.trim()) next.set("q", search.value.trim());
      if (sort.value !== "name") next.set("sort", sort.value);
      state.authorsQuery = next.toString();
      history.replaceState(null, "", authorsHref()); // no reload: the list filters itself
      renderAuthorResults();
    };
    search.addEventListener("input", debounce(update, 150));
    sort.addEventListener("change", update);
    state.authorsQuery = params.toString();
    renderAuthorResults();
  }, { authorId: fromAuthor });
}

function authorsShell() {
  return `
    <div class="page-head">
      <div>
        <h1>Authors</h1>
        <p class="lede">The people behind your books.</p>
        <span class="ornament" aria-hidden="true"></span>
      </div>
    </div>
    <section class="toolbar" aria-label="Filters">
      <div class="toolbar-row">
        <label class="search">
          <span class="visually-hidden">Search authors</span>
          ${icon("search")}
          <input type="search" name="q" placeholder="Search name, nationality, language, genre…" autocomplete="off">
        </label>
        <label class="visually-hidden" for="author-sort">Sort by</label>
        <select id="author-sort" class="select-compact">
          ${Object.entries(AUTHOR_SORTS).map(([k, label]) => `<option value="${k}">${esc(label)}</option>`).join("")}
        </select>
      </div>
    </section>
    <div class="result-meta"><span id="result-count" aria-live="polite"></span></div>
    <div id="author-results"></div>`;
}

function renderAuthorResults() {
  const results = $("#author-results", view);
  if (!results) return;
  const q = fold($('input[name="q"]', view).value.trim());
  const sort = $("#author-sort", view).value;
  let items = state.authors.filter((a) => !q
    || [a.name, a.origin, ...a.languages, ...a.genres].some((text) => fold(text).includes(q)));
  const byName = (a, b) => a.name.localeCompare(b.name);
  if (sort === "books") items = items.toSorted((a, b) => b.count - a.count || byName(a, b));
  else if (sort === "born") {
    const born = (a) => a.year_born ?? Number.MAX_VALUE; // unknown last
    items = items.toSorted((a, b) => born(a) - born(b) || byName(a, b));
  }
  $("#result-count", view).textContent = items.length ? plural(items.length, "author") : "";
  if (!items.length) {
    results.innerHTML = state.authors.length
      ? '<div class="empty"><h2>No authors match</h2><p>Try a different search.</p></div>'
      : '<div class="empty"><h2>No authors yet</h2><p>Authors appear here as you add their books.</p></div>';
    return;
  }
  results.innerHTML = `<div class="author-grid">${items.map(authorCard).join("")}</div>`;
}

function authorCard(author) {
  const facts = [author.origin, lifeText(author)].filter(Boolean).join(" · ");
  return `
    <a class="author-card" href="${authorHref(author.id)}" data-author="${author.id}">
      ${avatarHtml(author)}
      <span class="author-card-name">${esc(author.name)}</span>
      ${facts ? `<span class="author-card-facts">${esc(facts)}</span>` : ""}
      <span class="author-card-count">${plural(author.count, "book")}</span>
    </a>`;
}

// First published (or this edition's year) order: their work as it came out.
function chronological(books) {
  const year = (b) => b.original_year ?? b.published_year ?? Number.MAX_VALUE;
  return books.toSorted((a, b) => year(a) - year(b) || a.title.localeCompare(b.title));
}

async function fetchAuthorPage(id) {
  const author = await api(`/authors/${id}`);
  const { items } = await api("/books", { query: { author: author.name, sort: "title", limit: 500 } });
  return { author, books: chronological(items) };
}

async function renderAuthorPage(id) {
  setNav("authors");
  const hash = location.hash;
  let page;
  try {
    page = await fetchAuthorPage(id);
  } catch (error) {
    if (location.hash !== hash) return;
    view.dataset.view = "author";
    view.innerHTML = `<div class="empty"><h2>Author not found</h2><p>${esc(error.message)}</p><a class="btn btn-primary" href="#/authors">All authors</a></div>`;
    return;
  }
  if (location.hash !== hash) return; // went somewhere else meanwhile
  await swapView(() => {
    view.dataset.view = "author";
    renderAuthorDetail(page);
    window.scrollTo(0, 0);
  }, { authorId: id });
}

function renderAuthorDetail(page) {
  state.authorPage = page;
  const { author, books } = page;
  setTitle(author.name);
  const restoreFocus = rememberFocus();
  const facts = [author.origin, lifeText(author), ageText(author)].filter(Boolean).join(" · ");
  const read = books.filter((b) => b.status === "read").length;
  const rated = books.filter((b) => b.rating);
  const average = rated.length ? rated.reduce((sum, b) => sum + b.rating, 0) / rated.length : null;
  const stats = [
    plural(books.length, "book"),
    read ? `${read.toLocaleString()} read` : null,
    average ? `${average.toFixed(1)} ★ on average` : null,
  ].filter(Boolean).join(" · ");
  const dead = author.year_deceased != null;
  const meta = [
    ["Nationality", author.origin],
    [author.languages.length > 1 ? "Languages" : "Language", author.languages.join(", ")],
    ["Gender", capitalize(author.gender)],
    ["Born", author.year_born != null ? yearText(author.year_born) : null],
    ["Died", dead ? deathText(author) : null],
    [dead ? "Age at death" : "Age", author.age],
  ].filter(([, v]) => v !== null && v !== undefined && v !== "");

  view.innerHTML = `
    <a class="back-link" href="${esc(authorsHref())}">${icon("back")} Authors</a>
    <header class="author-hero">
      ${avatarHtml(author, { size: "xl", lazy: false })}
      <div class="author-hero-text">
        <h1>${esc(author.name)}</h1>
        ${facts ? `<p class="author-facts">${esc(facts)}</p>` : ""}
        <p class="author-stats">${esc(stats)}</p>
        <div class="actions">
          <button type="button" class="btn" data-key="edit-author" data-action="edit-author">${icon("edit")} Edit author</button>
          <a class="btn btn-ghost" href="${libraryHref(new URLSearchParams({ author: author.name }))}">${icon("grid")} Show in the library</a>
        </div>
      </div>
    </header>

    <section class="panel author-about" aria-labelledby="author-about-title">
      <div class="section-title"><h2 id="author-about-title">About</h2></div>
      ${meta.length ? `<dl class="meta-grid">${meta.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
      ${author.genres.length ? `<div class="author-genres"><span class="status-label">Genres</span><div class="chips">${author.genres.map((t) => `<a class="tag" href="#/?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join("")}</div></div>` : ""}
      ${author.description ? `<p class="description">${esc(author.description)}</p>` : ""}
      ${!meta.length && !author.description ? '<p class="muted" style="margin:0;color:var(--ink-muted)">Nothing about them yet. Use “Edit author” to add a photo, their nationality, languages, years and more.</p>' : ""}
    </section>

    <section aria-labelledby="author-books-title">
      <div class="section-title">
        <h2 id="author-books-title">Books</h2>
        <span class="muted" style="color:var(--ink-muted)">In the order they first came out</span>
      </div>
      <div id="author-books"></div>
    </section>`;
  renderAuthorBooks();
  restoreFocus();
}

function renderAuthorBooks() {
  const box = $("#author-books", view);
  if (!box || !state.authorPage) return;
  box.innerHTML = `<div class="book-grid">${state.authorPage.books.map(bookCard).join("")}</div>`;
}

// ------------------------------------------------- authors on a book page --

async function loadBookAuthors(book) {
  const key = book.author_ids.join(",");
  let items;
  try {
    items = await Promise.all(book.author_ids.map((id) => api(`/authors/${id}`)));
  } catch { return; /* the page works without them */ }
  state.bookAuthors = { key, items };
  const box = $(".book-authors", view);
  if (box && state.book?.id === book.id) fillBookAuthors(box, state.book);
}

function fillBookAuthors(box, book) {
  const cached = state.bookAuthors?.key === book.author_ids.join(",") ? state.bookAuthors.items : null;
  box.hidden = !cached;
  if (!cached) return;
  box.innerHTML = `
    <div class="section-title"><h2>About the ${cached.length > 1 ? "authors" : "author"}</h2></div>
    <div class="book-author-list">${cached.map((a) => {
      const facts = [a.origin, lifeText(a)].filter(Boolean).join(" · ");
      return `<a class="book-author" href="${authorHref(a.id)}" data-author="${a.id}">
        ${avatarHtml(a, { size: "lg" })}
        <span class="book-author-text">
          <strong>${esc(a.name)}</strong>
          ${facts ? `<span class="author-card-facts">${esc(facts)}</span>` : ""}
          ${a.description ? `<span class="book-author-bio">${esc(a.description)}</span>` : `<span class="author-card-facts">${plural(a.count, "book")} in your library</span>`}
        </span>
      </a>`;
    }).join("")}</div>`;
}

// ---------------------------------------------------------- author dialog --

const authorDialog = $("#author-dialog");
const authorForm = $("#author-form");
const photoEdit = { file: null, remove: false, url: null }; // the photo change waiting for Save

function setPhotoHint(text, isError = false) {
  const hint = $("#a-photo-hint");
  hint.textContent = text;
  hint.classList.toggle("is-error", isError);
}

const PHOTO_HINT = "Square images only (same width and height). They are shown as a circle.";

function showPhotoPreview(author, src) {
  $("#a-photo-preview").innerHTML = avatarHtml({ name: authorForm.elements.name.value || author.name, photo: src }, { size: "lg", lazy: false });
  $("#a-photo-remove").hidden = !src;
}

function dropPhotoUrl() {
  if (photoEdit.url) URL.revokeObjectURL(photoEdit.url);
  photoEdit.url = null;
}

function openAuthorDialog(author) {
  authorForm.reset();
  showFormError(authorForm, "");
  dropPhotoUrl();
  Object.assign(photoEdit, { file: null, remove: false });
  authorForm.dataset.authorId = author.id;
  const els = authorForm.elements;
  for (const name of ["name", "gender", "origin", "year_born", "year_deceased", "description"]) {
    els[name].value = author[name] ?? "";
  }
  els.languages.value = author.languages.join(", ");
  setPhotoHint(PHOTO_HINT);
  showPhotoPreview(author, author.photo);
  openDialog(authorDialog);
  $("#a-name").focus();
}

async function imageSize(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function choosePhoto(input) {
  const file = input.files[0];
  if (!file) return;
  const author = state.authorPage.author;
  let size;
  try {
    size = await imageSize(file);
  } catch {
    size = null;
  }
  if (!size) {
    setPhotoHint("That file is not an image this browser can show.", true);
    input.value = "";
    return;
  }
  const [width, height] = size;
  if (width !== height) {
    setPhotoHint(`The photo must be square, and this one is ${width} × ${height} pixels. Crop it and try again.`, true);
    input.value = "";
    return;
  }
  dropPhotoUrl();
  photoEdit.url = URL.createObjectURL(file);
  Object.assign(photoEdit, { file, remove: false });
  setPhotoHint(`${width} × ${height} pixels. It is saved with the author.`);
  showPhotoPreview(author, photoEdit.url);
}

function removePhoto() {
  dropPhotoUrl();
  Object.assign(photoEdit, { file: null, remove: true });
  $("#a-photo").value = "";
  setPhotoHint(PHOTO_HINT);
  showPhotoPreview(state.authorPage.author, null);
  $("#a-photo").focus();
}

function authorPayload() {
  const els = authorForm.elements;
  return {
    name: els.name.value.trim(),
    gender: els.gender.value.trim() || null,
    origin: els.origin.value.trim() || null,
    languages: splitList(els.languages.value),
    year_born: numberOrNull(els.year_born.value),
    year_deceased: numberOrNull(els.year_deceased.value),
    description: els.description.value.trim() || null,
  };
}

async function submitAuthor(event) {
  event.preventDefault();
  const id = authorForm.dataset.authorId;
  const payload = authorPayload();
  if (!payload.name) {
    showFormError(authorForm, "An author needs a name.");
    $("#a-name").focus();
    return;
  }
  const submit = $('button[type="submit"]', authorForm);
  submit.disabled = true;
  try {
    await api(`/authors/${id}`, { method: "PATCH", body: payload });
    if (photoEdit.file) await api(`/authors/${id}/photo`, { method: "PUT", raw: photoEdit.file });
    else if (photoEdit.remove) await api(`/authors/${id}/photo`, { method: "DELETE" });
    closeDialog(authorDialog);
    state.bookAuthors = null;
    state.library = null; // book cards show the author's name
    if (view.dataset.view === "author") renderAuthorDetail(await fetchAuthorPage(id));
    toast("Author updated");
  } catch (error) {
    showFormError(authorForm, error.message);
  } finally {
    submit.disabled = false;
  }
}

authorDialog.addEventListener("close", dropPhotoUrl);
authorForm.addEventListener("submit", submitAuthor);
$("#a-photo").addEventListener("change", (e) => choosePhoto(e.target));
$("#a-photo-remove").addEventListener("click", removePhoto);

// ------------------------------------------------------------ book dialog --

const bookDialog = $("#book-dialog");
const bookForm = $("#book-form");

function fillOptions(select, options, selected) {
  select.innerHTML = Object.entries(options).map(([k, label]) => `<option value="${k}">${esc(label)}</option>`).join("");
  select.value = selected;
}

function showFormError(form, message) {
  const box = $(".form-error", form);
  box.textContent = message || "";
  box.hidden = !message;
}

async function openBookDialog(book = null) {
  bookForm.reset();
  showFormError(bookForm, "");
  bookForm.dataset.bookId = book ? book.id : "";
  $("#book-dialog-title").textContent = book ? "Edit book" : "Add a book";
  $(".new-only", bookForm).hidden = Boolean(book);
  fillOptions($("#f-ownership"), {
    "": NONE_LABEL,
    wanted: OWNERSHIP.wanted,
    ...Object.fromEntries(Object.entries(FORMATS).map(([k, label]) => [k, `Owned: ${label}`])),
  }, "");
  fillOptions($("#f-status"), { "": NONE_LABEL, ...STATUS }, "");
  syncOwnedFields();
  $("#isbn-lookup").hidden = !state.config.openlibrary;
  setIsbnHint(state.config.openlibrary ? "Type an ISBN and look it up to fill in the details." : "");
  if (book) {
    for (const name of ["isbn", "title", "subtitle", "series", "series_index", "publisher", "published_year", "pages", "language", "original_title", "original_language", "original_year", "translator", "url", "cover_url", "description"]) {
      bookForm.elements[name].value = book[name] ?? "";
    }
    bookForm.elements.authors.value = book.authors.join(", ");
    bookForm.elements.tags.value = book.tags.join(", ");
  }
  openDialog(bookDialog);
  (book ? $("#f-title") : $("#f-isbn")).focus();
  try {
    const authors = await api("/authors");
    $("#authors-list").innerHTML = authors.map((a) => `<option value="${esc(a.name)}"></option>`).join("");
  } catch { /* suggestions are optional */ }
}

function syncOwnedFields() {
  const kind = $("#f-ownership").value;
  for (const el of $$(".owned-only", bookForm)) el.hidden = !FORMATS[kind];
  $("#f-location").closest(".field").hidden = kind !== "physical"; // a shelf only holds physical books
}

function setIsbnHint(text, isError = false) {
  const hint = $("#isbn-hint");
  hint.textContent = text;
  hint.hidden = !text;
  hint.classList.toggle("is-error", isError);
}

async function lookupIsbn() {
  const isbn = bookForm.elements.isbn.value.trim();
  if (!isbn) { setIsbnHint("Type an ISBN first.", true); return; }
  const button = $("#isbn-lookup");
  button.disabled = true;
  setIsbnHint("Asking Open Library…");
  try {
    const found = await api(`/lookup/isbn/${encodeURIComponent(isbn)}`);
    const els = bookForm.elements;
    let filled = 0;
    const fill = (name, value) => {
      if (value !== null && value !== undefined && value !== "" && !els[name].value) { els[name].value = value; filled++; }
    };
    els.isbn.value = found.isbn;
    for (const name of ["title", "subtitle", "publisher", "published_year", "pages", "cover_url"]) fill(name, found[name]);
    fill("authors", found.authors.join(", "));
    setIsbnHint(filled ? `Found “${found.title}”. Check the details below.` : "Found it, but your fields were already filled.");
  } catch (error) {
    setIsbnHint(error.message, true);
  } finally {
    button.disabled = false;
  }
}

function numberOrNull(value) {
  return value === "" || value === null ? null : Number(value);
}

function bookPayload(isNew) {
  const els = bookForm.elements;
  const payload = {
    title: els.title.value.trim(),
    subtitle: els.subtitle.value.trim() || null,
    authors: splitList(els.authors.value),
    tags: splitList(els.tags.value),
    isbn: els.isbn.value.trim() || null,
    series: els.series.value.trim() || null,
    series_index: numberOrNull(els.series_index.value),
    publisher: els.publisher.value.trim() || null,
    published_year: numberOrNull(els.published_year.value),
    pages: numberOrNull(els.pages.value),
    language: els.language.value.trim() || null,
    original_title: els.original_title.value.trim() || null,
    original_language: els.original_language.value.trim() || null,
    original_year: numberOrNull(els.original_year.value),
    translator: els.translator.value.trim() || null,
    url: els.url.value.trim() || null,
    cover_url: els.cover_url.value.trim() || null,
    description: els.description.value.trim() || null,
  };
  if (isNew) {
    const owned = Boolean(FORMATS[els.ownership.value]);
    payload.favorite = els.favorite.checked;
    payload.wanted = els.ownership.value === "wanted";
    payload.status = owned ? els.status.value || null : null;
    if (payload.status === "read") payload.finished_on = today();
    if (payload.status === "reading") payload.started_on = today();
    payload.copies = owned
      ? [{ format: els.ownership.value, location: els.location.value.trim() || null }]
      : [];
  }
  return payload;
}

async function submitBook(event) {
  event.preventDefault();
  const id = bookForm.dataset.bookId;
  const payload = bookPayload(!id);
  if (!payload.title) {
    showFormError(bookForm, "A book needs at least a title.");
    $("#f-title").focus();
    return;
  }
  const submit = $('button[type="submit"]', bookForm);
  submit.disabled = true;
  try {
    const book = id
      ? await api(`/books/${id}`, { method: "PATCH", body: payload })
      : await api("/books", { method: "POST", body: payload });
    closeDialog(bookDialog);
    toast(id ? "Book updated" : `“${book.title}” added to the library`);
    if (id && view.dataset.view === "book") renderBookDetail(book);
    else location.hash = `#/book/${book.id}`;
  } catch (error) {
    showFormError(bookForm, error.message);
  } finally {
    submit.disabled = false;
  }
}

// ------------------------------------------------------------ copy dialog --

const copyDialog = $("#copy-dialog");
const copyForm = $("#copy-form");

async function openCopyDialog(copy = null) {
  copyForm.reset();
  showFormError(copyForm, "");
  copyForm.dataset.copyId = copy ? copy.id : "";
  $("#copy-dialog-title").textContent = copy ? "Edit copy" : "Add a copy";
  fillOptions($("#c-format"), FORMATS, copy?.format || "physical");
  const els = copyForm.elements;
  els.owner.value = copy?.owner || state.config.default_owner;
  els.location.value = copy?.location || "";
  els.acquired_on.value = copy?.acquired_on || "";
  els.lent_to.value = copy?.lent_to || "";
  els.notes.value = copy?.notes || "";
  openDialog(copyDialog);
  try {
    const owners = await api("/owners");
    $("#owners-list").innerHTML = owners.map((o) => `<option value="${esc(o.name)}"></option>`).join("");
  } catch { /* optional */ }
}

async function submitCopy(event) {
  event.preventDefault();
  const els = copyForm.elements;
  const payload = {
    owner: els.owner.value.trim(),
    format: els.format.value,
    location: els.location.value.trim() || null,
    acquired_on: els.acquired_on.value || null,
    lent_to: els.lent_to.value.trim() || null,
    notes: els.notes.value.trim() || null,
  };
  if (!payload.owner) { showFormError(copyForm, "Who owns this copy?"); return; }
  const id = copyForm.dataset.copyId;
  try {
    if (id) await api(`/copies/${id}`, { method: "PATCH", body: payload });
    else await api(`/books/${state.book.id}/copies`, { method: "POST", body: payload });
    closeDialog(copyDialog);
    toast(id ? "Copy updated" : "Copy added");
    renderBookDetail(await api(`/books/${state.book.id}`));
  } catch (error) {
    showFormError(copyForm, error.message);
  }
}

// ------------------------------------------------------------------ quotes --

function quotesFor(book) {
  return state.quotes?.bookId === book.id ? state.quotes.items : null;
}

async function loadQuotes(bookId) {
  try {
    state.quotes = { bookId, items: await api(`/books/${bookId}/quotes`) };
  } catch (error) {
    state.quotes = { bookId, items: [], error: error.message };
  }
  if (state.book?.id === bookId) renderBookDetail(state.book);
}

function quotesPanelHtml(book) {
  const quotes = quotesFor(book);
  let body;
  if (!quotes) body = '<p class="muted-text">Gathering the quotes…</p>';
  else if (state.quotes.error) body = `<p class="muted-text">${esc(state.quotes.error)}</p>`;
  else if (!quotes.length) body = '<p class="muted-text">No quotes yet. Keep the lines that stayed with you.</p>';
  else body = `<div class="quotes">${quotes.map(quoteHtml).join("")}</div>`;
  return `
    <section class="panel" aria-labelledby="quotes-title">
      <div class="section-title">
        <h2 id="quotes-title">Quotes${quotes?.length ? ` <span class="count">${quotes.length}</span>` : ""}</h2>
        <button type="button" class="btn btn-secondary btn-sm" data-key="add-quote" data-action="add-quote">${icon("plus")} Add quote</button>
      </div>
      ${body}
    </section>`;
}

function quoteHtml(quote) {
  const source = [quote.speaker, `p. ${quote.page.toLocaleString()}`].filter(Boolean);
  return `
    <figure class="quote">
      <blockquote>${esc(quote.text)}</blockquote>
      <figcaption>— ${quote.speaker ? `<cite>${esc(quote.speaker)}</cite>, ` : ""}page ${esc(quote.page.toLocaleString())}</figcaption>
      <div class="quote-actions">
        <button type="button" class="btn btn-ghost btn-icon" data-key="edit-quote-${quote.id}" data-edit-quote="${quote.id}" aria-label="Edit the quote from ${esc(source.join(", "))}" title="Edit quote">${icon("edit")}</button>
        <button type="button" class="btn btn-ghost btn-icon" data-delete-quote="${quote.id}" aria-label="Delete the quote from ${esc(source.join(", "))}" title="Delete quote">${icon("trash")}</button>
      </div>
    </figure>`;
}

const quoteDialog = $("#quote-dialog");
const quoteForm = $("#quote-form");

function openQuoteDialog(quote = null) {
  quoteForm.reset();
  showFormError(quoteForm, "");
  quoteForm.dataset.quoteId = quote ? quote.id : "";
  $("#quote-dialog-title").textContent = quote ? "Edit quote" : "Add a quote";
  const els = quoteForm.elements;
  els.text.value = quote?.text || "";
  els.page.value = quote?.page ?? "";
  els.speaker.value = quote?.speaker || "";
  if (state.book?.pages) els.page.max = state.book.pages;
  else els.page.max = 100000;
  openDialog(quoteDialog);
  els.text.focus();
}

async function submitQuote(event) {
  event.preventDefault();
  const els = quoteForm.elements;
  const payload = {
    text: els.text.value.trim(),
    page: numberOrNull(els.page.value),
    speaker: els.speaker.value.trim() || null,
  };
  if (!payload.text) { showFormError(quoteForm, "Type the quote first."); els.text.focus(); return; }
  if (!payload.page || !Number.isInteger(payload.page) || payload.page < 1) {
    showFormError(quoteForm, "Which page is it on? Use a whole number from 1.");
    els.page.focus();
    return;
  }
  const id = quoteForm.dataset.quoteId;
  const book = state.book;
  const submit = $('button[type="submit"]', quoteForm);
  submit.disabled = true;
  try {
    if (id) await api(`/quotes/${id}`, { method: "PATCH", body: payload });
    else await api(`/books/${book.id}/quotes`, { method: "POST", body: payload });
    closeDialog(quoteDialog);
    toast(id ? "Quote updated" : "Quote saved");
    await loadQuotes(book.id);
  } catch (error) {
    showFormError(quoteForm, error.message);
  } finally {
    submit.disabled = false;
  }
}

async function deleteQuote(id) {
  if (!(await confirmDialog("Delete this quote? This cannot be undone."))) return;
  const book = state.book;
  try {
    await api(`/quotes/${id}`, { method: "DELETE" });
    toast("Quote deleted");
    await loadQuotes(book.id);
  } catch (error) { toast(error.message, { error: true }); }
}

// -------------------------------------------------------------- characters --

function characterHref(id) {
  return `#/character/${id}`;
}

function charactersPanelHtml(book) {
  const { characters } = book;
  return `
    <section class="panel" aria-labelledby="characters-title">
      <div class="section-title">
        <h2 id="characters-title">Characters${characters.length ? ` <span class="count">${characters.length}</span>` : ""}</h2>
        <button type="button" class="btn btn-secondary btn-sm" data-key="add-character" data-action="add-character">${icon("plus")} Add character</button>
      </div>
      ${characters.length
        ? `<ul class="characters">${characters.map(characterHtml).join("")}</ul>`
        : '<p class="muted-text">Nobody yet. Add who appears in this book, also if they come from another one.</p>'}
    </section>`;
}

function characterHtml(character) {
  return `
    <li class="character">
      ${avatarHtml(character, { size: "sm" })}
      <div class="character-text">
        <a href="${characterHref(character.id)}">${esc(character.name)}</a>
        ${character.description ? `<p>${esc(character.description)}</p>` : ""}
      </div>
      <button type="button" class="btn btn-ghost btn-icon" data-key="edit-character-${character.id}" data-edit-character="${character.id}" aria-label="Edit ${esc(character.name)}" title="Edit">${icon("edit")}</button>
      <button type="button" class="btn btn-ghost btn-icon" data-remove-character="${character.id}" aria-label="Remove ${esc(character.name)} from this book" title="Remove from this book">${icon("x")}</button>
    </li>`;
}

const characterDialog = $("#character-dialog");
const characterForm = $("#character-form");

async function openCharacterDialog(character = null) {
  characterForm.reset();
  showFormError(characterForm, "");
  characterForm.dataset.characterId = character ? character.id : "";
  $("#character-dialog-title").textContent = character ? "Edit character" : "Add a character";
  $("#ch-rename-hint").hidden = !character;
  characterForm.elements.name.value = character?.name || "";
  characterForm.elements.description.value = character?.description || "";
  state.otherCharacters = [];
  syncCharacterMatches();
  openDialog(characterDialog);
  characterForm.elements.name.focus();
  if (character) return;
  const book = state.book;
  try {
    const all = await api("/characters");
    // Those already in this book cannot be added again.
    state.otherCharacters = all.filter((c) => !c.books.some((b) => b.id === book.id));
    syncCharacterMatches();
  } catch { /* new characters can still be added */ }
}

// While typing a name, offer the characters of other books that match it.
function syncCharacterMatches() {
  const box = $("#character-matches");
  const typed = fold(characterForm.elements.name.value.trim());
  const matches = typed ? state.otherCharacters.filter((c) => fold(c.name).includes(typed)).slice(0, 6) : [];
  const picked = $("input:checked", box)?.value;
  const same = matches.find((c) => fold(c.name) === typed);
  const choice = matches.some((c) => String(c.id) === picked) ? picked : same && picked === undefined ? String(same.id) : "";
  box.hidden = !matches.length;
  $(".character-options", box).innerHTML = !matches.length ? "" : [
    ...matches.map((c) => ({ value: String(c.id), name: c.name, detail: `In ${c.books.map((b) => b.title).join(", ")}` })),
    { value: "", name: "Somebody new", detail: "Not in any of your books yet" },
  ].map((option) => `
    <label class="shelve-option">
      <input type="radio" name="character" value="${option.value}"${option.value === choice ? " checked" : ""}>
      <span><strong>${esc(option.name)}</strong><small>${esc(option.detail)}</small></span>
    </label>`).join("");
  syncCharacterFields();
}

function syncCharacterFields() {
  const existing = Boolean($('input[name="character"]:checked', characterForm)?.value);
  $("#ch-description").closest(".field").hidden = existing; // they already have theirs
}

async function submitCharacter(event) {
  event.preventDefault();
  const els = characterForm.elements;
  const id = characterForm.dataset.characterId;
  const existing = $('input[name="character"]:checked', characterForm)?.value;
  const body = { name: els.name.value.trim(), description: els.description.value.trim() || null };
  if (!body.name) { showFormError(characterForm, "Who is it? Type their name."); els.name.focus(); return; }
  const submit = $('button[type="submit"]', characterForm);
  submit.disabled = true;
  try {
    const saved = id
      ? await api(`/characters/${id}`, { method: "PATCH", body })
      : await api(`/books/${state.book.id}/characters`, { method: "POST", body: existing ? { character_id: Number(existing) } : body });
    closeDialog(characterDialog);
    toast(id ? "Character updated" : `${saved.name} added`);
    if (view.dataset.view === "character") await renderCharacterPage(saved.id);
    else renderBookDetail(await api(`/books/${state.book.id}`));
  } catch (error) {
    showFormError(characterForm, error.message);
  } finally {
    submit.disabled = false;
  }
}

async function removeCharacter(id) {
  const book = state.book;
  try {
    const character = await api(`/characters/${id}`);
    const others = character.books.length - 1;
    const text = others
      ? `Remove ${character.name} from “${book.title}”? They stay in ${plural(others, "other book")}.`
      : `Remove ${character.name}? They are in no other book, so this deletes them. This cannot be undone.`;
    if (!(await confirmDialog(text, "Remove"))) return;
    await api(`/books/${book.id}/characters/${id}`, { method: "DELETE" });
    toast(`${character.name} removed`);
    renderBookDetail(await api(`/books/${book.id}`));
  } catch (error) { toast(error.message, { error: true }); }
}

async function renderCharacterPage(id) {
  setNav(null);
  const hash = location.hash;
  let character;
  let books;
  try {
    character = await api(`/characters/${id}`);
    books = await Promise.all(character.books.map((b) => api(`/books/${b.id}`)));
  } catch (error) {
    if (location.hash !== hash) return;
    view.dataset.view = "character";
    view.innerHTML = `<div class="empty"><h2>Character not found</h2><p>${esc(error.message)}</p><a class="btn btn-primary" href="#/">Back to the library</a></div>`;
    return;
  }
  if (location.hash !== hash) return; // went somewhere else meanwhile
  await swapView(() => {
    view.dataset.view = "character";
    state.character = character;
    setTitle(character.name);
    view.innerHTML = `
      <a class="back-link" href="#/book/${books[0].id}">${icon("back")} ${esc(books[0].title)}</a>
      <header class="author-hero">
        ${avatarHtml(character, { size: "xl" })}
        <div class="author-hero-text">
          <h1>${esc(character.name)}</h1>
          <p class="author-facts">Character in ${plural(books.length, "book")}</p>
          ${character.description ? `<p class="description">${esc(character.description)}</p>` : ""}
          <div class="actions">
            <button type="button" class="btn" data-action="edit-character">${icon("edit")} Edit character</button>
          </div>
        </div>
      </header>
      <section aria-labelledby="character-books-title">
        <div class="section-title"><h2 id="character-books-title">Books</h2></div>
        <div class="book-grid">${chronological(books).map(bookCard).join("")}</div>
      </section>`;
  });
}

// ----------------------------------------------------------------- shelves --

const MAX_BOOKCASES = 10;

function coverSrc(book) {
  return book.local_cover
    || book.cover_url
    || (state.config.openlibrary && book.isbn
      ? `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(book.isbn)}-L.jpg?default=false`
      : null);
}

function spineSize(book) {
  // Thicker for longer books; a little height variety, steady for each title.
  const hash = hashString(book.title);
  const width = book.pages ? Math.round(Math.min(54, Math.max(16, 12 + book.pages / 16))) : 24 + (hash % 9);
  const height = 0.8 + ((hash >>> 4) % 17) / 100;
  return { width, height };
}

function spineHtml(book, inserting = -1) {
  const { width, height } = spineSize(book);
  const src = coverSrc(book);
  const variant = hashString(book.title) % 6;
  const by = book.authors.length ? ` by ${book.authors.join(", ")}` : "";
  const lent = book.lent_to ? ` (lent to ${book.lent_to})` : "";
  const img = src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" data-cover>` : "";
  // While it goes in, the book also has its front cover, to turn it towards the shelf.
  const cover = inserting >= 0
    ? `<span class="spine-cover cover-art v${variant}" aria-hidden="true"><span class="cover-title">${esc(book.title)}</span>${img}</span>`
    : "";
  return `
    <li class="spine-slot" data-slot="${book.copy_id}">
      <button type="button" class="spine v${variant}${book.lent_to ? " is-lent" : ""}${inserting >= 0 ? " is-inserting" : ""}"
        draggable="true" data-spine="${book.copy_id}" data-key="spine-${book.copy_id}"
        style="--w:${width}px;--h:${height}${inserting >= 0 ? `;--delay:${inserting * 90}ms` : ""}"
        aria-label="${esc(book.title + by + lent)}" title="${esc(book.title + by + lent)}">
        <span class="spine-face">${img}<span class="spine-title">${esc(book.title)}</span></span>
        ${cover}
      </button>
    </li>`;
}

function shelfName(bookcase, shelf) {
  return `${bookcase.name}, shelf ${shelf.position + 1}`;
}

function shelfHtml(bookcase, shelf) {
  const inserted = state.inserted || new Map();
  return `
    <div class="shelf" data-shelf="${shelf.id}">
      <ol class="shelf-books" aria-label="${esc(`${shelfName(bookcase, shelf)}: ${plural(shelf.books.length, "book")}`)}">
        ${shelf.books.map((b) => spineHtml(b, inserted.has(b.copy_id) ? inserted.get(b.copy_id) : -1)).join("")}
        <li class="shelf-add-slot">
          <button type="button" class="shelf-add" data-shelve="${shelf.id}" data-key="shelve-${shelf.id}"
            aria-label="${esc(`Put books on ${shelfName(bookcase, shelf)}`)}" title="Put books on this shelf">${icon("plus")}</button>
        </li>
      </ol>
    </div>`;
}

function bookcaseHtml(bookcase) {
  const count = bookcase.shelves.reduce((n, s) => n + s.books.length, 0);
  return `
    <section class="bookcase" data-bookcase="${bookcase.id}" aria-labelledby="bookcase-${bookcase.id}">
      <header class="bookcase-head">
        <div>
          <h2 id="bookcase-${bookcase.id}">${esc(bookcase.name)}</h2>
          <p class="muted-text">${plural(bookcase.shelves.length, "shelf", "shelves")} · ${plural(count, "book")}</p>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-sm" data-key="edit-bookcase-${bookcase.id}" data-edit-bookcase="${bookcase.id}">${icon("edit")} Edit</button>
          <button type="button" class="btn btn-sm btn-danger" data-delete-bookcase="${bookcase.id}">${icon("trash")} Delete</button>
        </div>
      </header>
      <div class="bookcase-frame">
        ${bookcase.shelves.map((shelf) => shelfHtml(bookcase, shelf)).join("")}
      </div>
    </section>`;
}

async function renderShelves() {
  setNav("shelves");
  setTitle("Shelves");
  const bookcases = await api("/bookcases");
  if (parseHash().parts[0] !== "shelves") return; // went somewhere else meanwhile
  view.dataset.view = "shelves";
  paintShelves(bookcases);
}

function paintShelves(bookcases) {
  state.bookcases = bookcases;
  if (view.dataset.view !== "shelves") return;
  const restoreFocus = rememberFocus();
  const full = bookcases.length >= MAX_BOOKCASES;
  view.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Shelves</h1>
        <p class="lede">Your physical libraries, spine by spine.</p>
        <span class="ornament" aria-hidden="true"></span>
      </div>
      ${bookcases.length ? `<div class="page-head-actions">
        ${full ? `<span class="muted-text">That's ${MAX_BOOKCASES} libraries, the most there can be.</span>` : ""}
        <button type="button" class="btn btn-accent" data-key="new-bookcase" data-action="new-bookcase"${full ? " disabled" : ""}>${icon("plus")} New library</button>
      </div>` : ""}
    </div>
    ${bookcases.length
      ? `<div class="bookcases">${bookcases.map(bookcaseHtml).join("")}</div>
         <p class="hint shelves-hint">Drag a book to move it, or click it for more options. The <strong>+</strong> at the end of a shelf puts physical books you own on it.</p>`
      : `<div class="empty"><h2>No shelves yet</h2>
          <p>Build a physical library (up to ${MAX_BOOKCASES}, with 1 to 5 shelves each) and put the books you own on it.</p>
          <button type="button" class="btn btn-accent" data-key="new-bookcase" data-action="new-bookcase">${icon("plus")} Build your first library</button></div>`}`;
  state.inserted = null; // the books go in once
  restoreFocus();
}

function findSpine(copyId) {
  for (const bookcase of state.bookcases || []) {
    for (const shelf of bookcase.shelves) {
      const index = shelf.books.findIndex((b) => b.copy_id === copyId);
      if (index >= 0) return { bookcase, shelf, index, book: shelf.books[index] };
    }
  }
  return null;
}

async function shelfChange(request, { inserted = [], message } = {}) {
  try {
    const bookcases = await request();
    state.inserted = new Map(inserted.map((id, i) => [id, i]));
    paintShelves(bookcases);
    if (message) toast(message);
    return true;
  } catch (error) {
    toast(error.message, { error: true });
    return false;
  }
}

function placeCopies(shelfId, copyIds, position = null, options = {}) {
  return shelfChange(() => api(`/shelves/${shelfId}/copies`, {
    method: "POST", body: { copy_ids: copyIds, position },
  }), options);
}

// --- physical library dialog

const bookcaseDialog = $("#bookcase-dialog");
const bookcaseForm = $("#bookcase-form");

function openBookcaseDialog(bookcase = null) {
  bookcaseForm.reset();
  showFormError(bookcaseForm, "");
  bookcaseForm.dataset.bookcaseId = bookcase ? bookcase.id : "";
  $("#bookcase-dialog-title").textContent = bookcase ? `Edit “${bookcase.name}”` : "New library";
  bookcaseForm.elements.name.value = bookcase?.name || "";
  bookcaseForm.elements.shelves.value = String(bookcase ? bookcase.shelves.length : 3);
  syncShelvesHint();
  openDialog(bookcaseDialog);
  bookcaseForm.elements.name.focus();
}

function syncShelvesHint() {
  const hint = $("#bc-shelves-hint");
  const bookcase = state.bookcases?.find((b) => String(b.id) === bookcaseForm.dataset.bookcaseId);
  const wanted = Number(bookcaseForm.elements.shelves.value);
  const removed = bookcase ? bookcase.shelves.slice(wanted) : [];
  const moving = removed.reduce((n, s) => n + s.books.length, 0);
  hint.hidden = !moving;
  if (moving) {
    const which = removed.length === 1 ? `Shelf ${wanted + 1} holds` : `Shelves ${wanted + 1}–${bookcase.shelves.length} hold`;
    hint.textContent = `${which} ${plural(moving, "book")}: ${moving === 1 ? "it moves" : "they move"} to the end of shelf ${wanted}.`;
  }
}

async function submitBookcase(event) {
  event.preventDefault();
  const id = bookcaseForm.dataset.bookcaseId;
  const body = {
    name: bookcaseForm.elements.name.value.trim() || null,
    shelves: Number(bookcaseForm.elements.shelves.value),
  };
  const submit = $('button[type="submit"]', bookcaseForm);
  submit.disabled = true;
  try {
    const bookcases = id
      ? await api(`/bookcases/${id}`, { method: "PATCH", body })
      : await api("/bookcases", { method: "POST", body });
    closeDialog(bookcaseDialog);
    paintShelves(bookcases);
    const name = id ? bookcases.find((b) => String(b.id) === id)?.name : bookcases.at(-1)?.name;
    toast(id ? `“${name}” updated` : `“${name}” is ready for books`);
  } catch (error) {
    showFormError(bookcaseForm, error.message);
  } finally {
    submit.disabled = false;
  }
}

async function deleteBookcase(id) {
  const bookcase = state.bookcases.find((b) => b.id === id);
  if (!bookcase) return;
  const count = bookcase.shelves.reduce((n, s) => n + s.books.length, 0);
  const text = `Delete “${bookcase.name}”?${count ? ` Its ${plural(count, "book")} come off the shelves, but stay in your collection.` : ""}`;
  if (!(await confirmDialog(text))) return;
  shelfChange(() => api(`/bookcases/${id}`, { method: "DELETE" }), { message: `“${bookcase.name}” deleted` });
}

// --- put books on a shelf

const shelveDialog = $("#shelve-dialog");
const shelveForm = $("#shelve-form");

async function openShelveDialog(shelfId) {
  const bookcase = state.bookcases.find((b) => b.shelves.some((s) => s.id === shelfId));
  const shelf = bookcase.shelves.find((s) => s.id === shelfId);
  shelveForm.dataset.shelfId = shelfId;
  showFormError(shelveForm, "");
  $("#shelve-dialog-title").textContent = `Put books on ${shelfName(bookcase, shelf)}`;
  const filter = $("#shelve-filter");
  filter.value = "";
  const list = $("#shelve-list");
  const legend = $("legend", list).outerHTML;
  list.innerHTML = `${legend}<p class="muted-text">Looking for books…</p>`;
  const submit = $("#shelve-submit");
  submit.disabled = true;
  openDialog(shelveDialog);
  let copies;
  try {
    copies = await api("/shelves/available");
  } catch (error) {
    list.innerHTML = legend;
    showFormError(shelveForm, error.message);
    return;
  }
  filter.hidden = copies.length < 8;
  list.innerHTML = legend + (copies.length
    ? copies.map((c) => `
      <label class="shelve-option" data-filter-text="${esc(`${c.title} ${c.authors.join(" ")}`.toLowerCase())}">
        <input type="checkbox" name="copy" value="${c.copy_id}">
        <span><strong>${esc(c.title)}</strong>
          <small>${esc([c.authors.join(", "), FORMATS[c.format], c.owner].filter(Boolean).join(" · "))}</small></span>
      </label>`).join("")
    : `<p class="muted-text">Every physical book you own is already on a shelf.
        Mark a book as owned, or add a physical copy to one, to shelve it.</p>`);
  syncShelveSubmit();
  (copies.length ? (filter.hidden ? $("input", list) : filter) : $("[data-close]", shelveForm)).focus();
}

function syncShelveSubmit() {
  const checked = $$('input[name="copy"]:checked', shelveForm).length;
  const submit = $("#shelve-submit");
  submit.disabled = !checked;
  submit.textContent = checked > 1 ? `Put ${checked} books on the shelf` : "Put on the shelf";
}

async function submitShelve(event) {
  event.preventDefault();
  const ids = $$('input[name="copy"]:checked', shelveForm).map((input) => Number(input.value));
  if (!ids.length) return;
  closeDialog(shelveDialog);
  await placeCopies(Number(shelveForm.dataset.shelfId), ids, null, {
    inserted: ids,
    message: ids.length === 1 ? "Book shelved" : `${plural(ids.length, "book")} shelved`,
  });
}

// --- one book on a shelf

const spineDialog = $("#spine-dialog");

function ordinal(n) {
  const rules = new Intl.PluralRules("en", { type: "ordinal" });
  const suffix = { one: "st", two: "nd", few: "rd", other: "th" }[rules.select(n)];
  return `${n}${suffix}`;
}

function openSpineDialog(copyId) {
  const found = findSpine(copyId);
  if (!found) return;
  spineDialog.dataset.copyId = copyId;
  syncSpineDialog();
  openDialog(spineDialog);
  $("#spine-open").focus();
}

function syncSpineDialog() {
  const found = findSpine(Number(spineDialog.dataset.copyId));
  if (!found) { closeDialog(spineDialog); return; }
  const { bookcase, shelf, index, book } = found;
  $("#spine-dialog-title").textContent = book.title;
  const owner = [FORMATS[book.format], book.owner, book.lent_to && `lent to ${book.lent_to}`].filter(Boolean).join(" · ");
  $("#spine-where").textContent = `${shelfName(bookcase, shelf)}, ${ordinal(index + 1)} from the left. ${owner}.`;
  $("#spine-open").href = `#/book/${book.book_id}`;
  $('[data-spine-action="left"]', spineDialog).disabled = index === 0;
  $('[data-spine-action="right"]', spineDialog).disabled = index === shelf.books.length - 1;
  const select = $("#spine-shelf");
  select.innerHTML = state.bookcases.map((bc) => `<optgroup label="${esc(bc.name)}">${bc.shelves.map((s) => `
    <option value="${s.id}"${s.id === shelf.id ? " disabled" : ""}>Shelf ${s.position + 1} (${plural(s.books.length, "book")})${s.id === shelf.id ? ", here" : ""}</option>`).join("")}</optgroup>`).join("");
  const other = $("option:not([disabled])", select);
  select.value = other ? other.value : "";
  select.disabled = !other;
  $('[data-spine-action="move"]', spineDialog).disabled = !other;
}

spineDialog.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-spine-action]");
  if (!button || button.disabled) return;
  const copyId = Number(spineDialog.dataset.copyId);
  const found = findSpine(copyId);
  if (!found) return;
  const action = button.dataset.spineAction;
  if (action === "left" || action === "right") {
    const position = found.index + (action === "left" ? -1 : 1);
    if (await placeCopies(found.shelf.id, [copyId], position)) syncSpineDialog();
    button.disabled ? $("#spine-open").focus() : button.focus();
  } else if (action === "move") {
    const shelfId = Number($("#spine-shelf").value);
    closeDialog(spineDialog);
    await placeCopies(shelfId, [copyId], null, { inserted: [copyId], message: `Moved “${found.book.title}”` });
  } else if (action === "remove") {
    closeDialog(spineDialog);
    await shelfChange(() => api(`/copies/${copyId}/shelf`, { method: "DELETE" }), {
      message: `“${found.book.title}” is off the shelf`,
    });
  }
});

// --- drag and drop

let draggedCopy = null;

function clearDropMarks() {
  for (const el of $$(".is-drop-target, .drop-before", view)) el.classList.remove("is-drop-target", "drop-before");
}

// Where a drop at clientX lands on the shelf: the index among the other books.
function dropIndex(list, clientX) {
  const slots = $$(".spine-slot", list).filter((slot) => Number(slot.dataset.slot) !== draggedCopy);
  const at = slots.findIndex((slot) => {
    const r = slot.getBoundingClientRect();
    return clientX < r.left + r.width / 2;
  });
  return { index: at < 0 ? slots.length : at, before: at < 0 ? $(".shelf-add-slot", list) : slots[at] };
}

view.addEventListener("dragstart", (event) => {
  const spine = event.target.closest?.("[data-spine]");
  if (!spine) return;
  draggedCopy = Number(spine.dataset.spine);
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", spine.getAttribute("aria-label"));
  spine.closest(".spine-slot").classList.add("is-dragging");
});

view.addEventListener("dragover", (event) => {
  const list = draggedCopy !== null && event.target.closest?.(".shelf-books");
  if (!list) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  const { before } = dropIndex(list, event.clientX);
  if (!before.classList.contains("drop-before") || !list.classList.contains("is-drop-target")) {
    clearDropMarks();
    list.classList.add("is-drop-target");
    before.classList.add("drop-before");
  }
});

view.addEventListener("dragleave", (event) => {
  const list = event.target.closest?.(".shelf-books");
  if (list && !list.contains(event.relatedTarget)) clearDropMarks();
});

view.addEventListener("drop", async (event) => {
  const list = draggedCopy !== null && event.target.closest?.(".shelf-books");
  if (!list) return;
  event.preventDefault();
  const copyId = draggedCopy;
  const shelfId = Number(list.closest("[data-shelf]").dataset.shelf);
  const { index } = dropIndex(list, event.clientX);
  clearDropMarks();
  const from = findSpine(copyId);
  if (from && from.shelf.id === shelfId && from.index === index) return; // put back where it was
  await placeCopies(shelfId, [copyId], index, { inserted: from?.shelf.id === shelfId ? [] : [copyId] });
});

view.addEventListener("dragend", () => {
  draggedCopy = null;
  clearDropMarks();
  for (const el of $$(".is-dragging", view)) el.classList.remove("is-dragging");
});

// ------------------------------------------------------------------ budget --

function money(amount) {
  const number = (amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const symbol = state.config.currency || "$";
  return symbol.length > 1 ? `${symbol} ${number}` : `${symbol}${number}`;
}

function moneyOrZero(value) {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

async function allBooks() {
  const books = [];
  for (let offset = 0; ; offset += 500) {
    const page = await api("/books", { query: { limit: 500, offset, sort: "title" } });
    books.push(...page.items);
    if (books.length >= page.total || !page.items.length) return books;
  }
}

const ALREADY_OWNED = "You already own this book. You can still add it, but saving the cart marks it as not owned (wishlist) until the cart is bought.";

async function renderBudget() {
  setNav("budget");
  setTitle("Budget");
  view.dataset.view = "budget";
  const [cart, carts, books] = await Promise.all([api("/carts/active"), api("/carts"), allBooks()]);
  const inCart = new Set((cart?.items || []).map((item) => item.book_id));
  const groups = [
    ["Not owned (wishlist)", books.filter((b) => !b.owned)],
    ["Owned", books.filter((b) => b.owned && !isLent(b))],
    ["Owned, lent out", books.filter((b) => b.owned && isLent(b))],
  ].filter(([, list]) => list.length);
  const option = (b) => `<option value="${b.id}" ${inCart.has(b.id) ? "disabled" : ""}>${esc(b.title)}${b.authors.length ? ` · ${esc(b.authors.join(", "))}` : ""}${inCart.has(b.id) ? " (in cart)" : ""}</option>`;

  view.innerHTML = `
    <div class="page-head"><div><h1>Budget</h1><p class="lede">Plan what to buy next and keep track of what you spent.</p><span class="ornament" aria-hidden="true"></span></div></div>
    <div class="budget-grid">
      <section class="panel" aria-labelledby="cart-title">
        <div class="section-title"><h2 id="cart-title">${icon("cart")} Active cart</h2></div>
        ${activeCartHtml(cart)}
      </section>
      <section class="panel" aria-labelledby="add-cart-title">
        <div class="section-title"><h2 id="add-cart-title">${icon("plus")} Add book to cart</h2></div>
        <form id="cart-form" class="cart-form" novalidate>
          <div class="field">
            <label for="cart-book">Book</label>
            <select id="cart-book" name="book" required>
              <option value="">Choose a book…</option>
              ${groups.map(([label, list]) => `<optgroup label="${esc(label)}">${list.map(option).join("")}</optgroup>`).join("")}
            </select>
          </div>
          <p class="cart-warning" id="cart-book-warning" role="status" hidden>${icon("alert")} ${esc(ALREADY_OWNED)}</p>
          <div class="cart-form-amounts">
            <div class="field">
              <label for="cart-price">Price</label>
              <input id="cart-price" name="price" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00" required>
            </div>
            <div class="field">
              <label for="cart-discount">Discount <span class="optional">(optional)</span></label>
              <input id="cart-discount" name="discount" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00">
            </div>
          </div>
          <p class="form-error" hidden></p>
          <div><button class="btn btn-primary" type="submit">${icon("plus")} Add to cart</button></div>
          ${books.length ? "" : '<p class="hint">Your library is empty. Add some books first.</p>'}
        </form>
      </section>
    </div>
    <section class="panel cart-history" aria-labelledby="history-title">
      <div class="section-title"><h2 id="history-title">Cart history</h2></div>
      ${carts.length ? carts.map(historyCartHtml).join("") : '<p class="hint">Saved and bought carts show up here.</p>'}
    </section>`;

  bindBudget(cart, books);
}

function cartStatusPill(cart) {
  return cart.status === "bought"
    ? `<span class="pill status-read">Bought ${esc(formatDate(cart.bought_on))}</span>`
    : `<span class="pill">Saved ${esc(formatDate(cart.saved_at?.slice(0, 10)))}</span>`;
}

function cartTotalsHtml(cart, { editableShipping = false } = {}) {
  const shipping = editableShipping
    ? `<input id="cart-shipping" type="number" min="0" step="0.01" inputmode="decimal" value="${cart.shipping || ""}" placeholder="0.00" aria-label="Shipping">`
    : esc(money(cart.shipping));
  return `
    <dl class="cart-totals">
      <dt>Subtotal</dt><dd>${esc(money(cart.subtotal))}</dd>
      <dt>Discounts</dt><dd>${cart.discount ? `−${esc(money(cart.discount))}` : esc(money(0))}</dd>
      <dt>${editableShipping ? '<label for="cart-shipping">Shipping <span class="optional">(optional)</span></label>' : "Shipping"}</dt><dd>${shipping}</dd>
      <dt class="cart-total">Total</dt><dd class="cart-total">${esc(money(cart.total))}</dd>
    </dl>`;
}

function activeCartHtml(cart) {
  if (!cart || !cart.items.length) {
    return `<p class="hint">The cart is empty. Add a book with the form${cart ? "" : " to start one"}.</p>
      ${cart && cart.saved_at ? `<div class="cart-actions"><button type="button" class="btn btn-danger btn-sm" data-cart-action="delete" data-cart="${cart.id}">${icon("trash")} Delete cart</button></div>` : ""}`;
  }
  const rows = cart.items.map((item) => `
    <tr data-item="${item.id}">
      <td class="cart-book">
        <a href="#/book/${item.book_id}">${esc(item.title)}</a>
        ${item.authors.length ? `<span class="row-sub">${esc(item.authors.join(", "))}</span>` : ""}
        ${item.owned ? `<span class="pill warn" title="${esc(ALREADY_OWNED)}">${icon("alert")} Already owned</span>` : ""}
      </td>
      <td data-label="Price"><input type="number" min="0" step="0.01" inputmode="decimal" value="${item.price}" data-item-field="price" aria-label="Price of ${esc(item.title)}"></td>
      <td data-label="Discount"><input type="number" min="0" step="0.01" inputmode="decimal" value="${item.discount || ""}" placeholder="0.00" data-item-field="discount" aria-label="Discount on ${esc(item.title)}"></td>
      <td class="money" data-label="Total">${esc(money(item.total))}</td>
      <td><button type="button" class="btn btn-icon btn-sm" data-remove-item="${item.id}" aria-label="Remove ${esc(item.title)} from the cart" title="Remove">${icon("trash")}</button></td>
    </tr>`).join("");
  return `
    ${cart.saved_at ? `<p class="hint">Editing cart #${cart.id}, saved ${esc(formatDate(cart.saved_at.slice(0, 10)))}.</p>` : ""}
    <div class="table-scroll">
      <table class="cart-table">
        <thead><tr><th scope="col">Book</th><th scope="col">Price</th><th scope="col">Discount</th><th scope="col">Total</th><th scope="col"><span class="visually-hidden">Remove</span></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${cartTotalsHtml(cart, { editableShipping: true })}
    <div class="cart-actions">
      <button type="button" class="btn btn-primary" data-cart-action="save" data-cart="${cart.id}">${icon("save")} Save cart</button>
      <button type="button" class="btn btn-secondary" data-cart-action="buy" data-cart="${cart.id}">${icon("cart")} Buy</button>
      <button type="button" class="btn btn-danger" data-cart-action="delete" data-cart="${cart.id}">${icon("trash")} Delete cart</button>
    </div>`;
}

function historyCartHtml(cart) {
  const items = cart.items.map((item) => `
    <li><a href="#/book/${item.book_id}">${esc(item.title)}</a>
      <span class="money">${esc(money(item.price))}${item.discount ? ` − ${esc(money(item.discount))}` : ""}</span></li>`).join("");
  const actions = cart.status === "saved"
    ? `<button type="button" class="btn btn-sm" data-cart-action="edit" data-cart="${cart.id}">${icon("edit")} Edit</button>
       <button type="button" class="btn btn-sm btn-secondary" data-cart-action="buy" data-cart="${cart.id}">${icon("cart")} Buy</button>`
    : "";
  return `
    <article class="history-cart" data-history-cart="${cart.id}">
      <details>
        <summary>
          <strong>Cart #${cart.id}</strong> ${cartStatusPill(cart)}
          <span class="row-sub">${esc(plural(cart.items.length, "book"))}</span>
          <span class="money cart-total">${esc(money(cart.total))}</span>
        </summary>
        ${cart.items.length ? `<ul class="history-items">${items}</ul>` : '<p class="hint">These books were deleted from the library.</p>'}
        ${cartTotalsHtml(cart)}
      </details>
      <div class="cart-actions">
        ${actions}
        <button type="button" class="btn btn-sm btn-danger" data-cart-action="delete" data-cart="${cart.id}">${icon("trash")} Delete</button>
      </div>
    </article>`;
}

function bindBudget(cart, books) {
  const form = $("#cart-form", view);
  const select = $("#cart-book", form);
  const warning = $("#cart-book-warning", form);
  const byId = new Map(books.map((b) => [String(b.id), b]));
  select.addEventListener("change", () => {
    warning.hidden = !byId.get(select.value)?.owned;
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    showFormError(form, "");
    if (!select.value) { showFormError(form, "Choose a book."); select.focus(); return; }
    const priceInput = $("#cart-price", form);
    if (priceInput.value === "" || !priceInput.checkValidity()) {
      showFormError(form, "Enter a price of 0 or more.");
      priceInput.focus();
      return;
    }
    try {
      await api("/carts/active/items", {
        method: "POST",
        body: {
          book_id: Number(select.value),
          price: Number.parseFloat(priceInput.value),
          discount: moneyOrZero($("#cart-discount", form).value),
        },
      });
      toast(`Added “${byId.get(select.value).title}” to the cart`);
      await renderBudget();
      $("#cart-book", view)?.focus();
    } catch (error) {
      showFormError(form, error.message);
    }
  });

  for (const input of $$("[data-item-field]", view)) {
    input.addEventListener("change", async () => {
      const id = input.closest("[data-item]").dataset.item;
      try {
        await api(`/cart-items/${id}`, { method: "PATCH", body: { [input.dataset.itemField]: moneyOrZero(input.value) } });
        await renderBudget();
      } catch (error) {
        toast(error.message, { error: true });
        await renderBudget();
      }
    });
  }
  $("#cart-shipping", view)?.addEventListener("change", async (event) => {
    try {
      await api(`/carts/${cart.id}`, { method: "PATCH", body: { shipping: moneyOrZero(event.target.value) } });
    } catch (error) {
      toast(error.message, { error: true });
    }
    await renderBudget();
  });

  view.addEventListener("click", budgetClick); // the same function is only added once
}

async function budgetClick(event) {
  if (view.dataset.view !== "budget") return;
  const remove = event.target.closest("[data-remove-item]");
  if (remove) {
    try {
      await api(`/cart-items/${remove.dataset.removeItem}`, { method: "DELETE" });
      await renderBudget();
    } catch (error) { toast(error.message, { error: true }); }
    return;
  }
  const button = event.target.closest("[data-cart-action]");
  if (!button) return;
  const id = button.dataset.cart;
  const action = button.dataset.cartAction;
  let cart;
  try { cart = await api(`/carts/${id}`); } catch (error) { toast(error.message, { error: true }); return; }
  const owned = cart.items.filter((item) => item.owned).length;

  if (action === "save") {
    if (owned && !(await confirmDialog(
      `${plural(owned, "book in this cart is", "books in this cart are")} already owned. Saving marks every book in the cart as not owned (wishlist), removing their copies.`,
      "Save cart",
    ))) return;
  } else if (action === "buy") {
    if (!(await confirmDialog(`Mark cart #${id} as bought? Its books become owned, and the cart stays in the history.`, "Buy"))) return;
  } else if (action === "delete") {
    const text = cart.saved_at
      ? `Delete cart #${id}? Its ${plural(cart.items.length, "book")} will be marked as not owned (wishlist)${owned ? ", removing their copies" : ""}.`
      : `Delete the active cart? Its books are left as they are.`;
    if (!(await confirmDialog(text))) return;
  }

  try {
    if (action === "delete") await api(`/carts/${id}`, { method: "DELETE" });
    else await api(`/carts/${id}/${action}`, { method: "POST" });
    toast({ save: "Cart saved", buy: "Cart bought", edit: `Editing cart #${id}`, delete: "Cart deleted" }[action]);
    await renderBudget();
    if (action === "edit") $("#cart-title", view)?.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    toast(error.message, { error: true });
  }
}

async function renderStats() {
  setNav("stats");
  setTitle("Stats");
  view.dataset.view = "stats";
  view.innerHTML = '<p class="loading">Counting the seeds…</p>';
  const s = await api("/stats");
  if (!s.total_books) {
    view.innerHTML = `<div class="page-head"><div><h1>Stats</h1><span class="ornament"></span></div></div>
      <div class="empty"><h2>Nothing to count yet</h2><p>Stats appear once your library has some books.</p></div>`;
    return;
  }
  const tiles = [
    ["Books", s.total_books, ""],
    ["Owned", s.owned_books, ""],
    ["Copies", s.total_copies, ""],
    ["Favorites", s.favorites, "accent"],
    ["Wanted", s.wanted_books, "gold"],
    ["Average rating", s.average_rating ?? "–", "gold"],
    ["Pages read", s.pages_read.toLocaleString(), ""],
    ["Pages this month", (s.pages_per_month.at(-1)?.pages ?? 0).toLocaleString(), "gold"],
    ["Lent out", s.lent_out, "accent"],
  ];
  const ratingBars = Object.entries(s.rating_distribution).map(([k, count]) => ({
    label: Number(k) % 1 === 0 ? `${k}★` : "",
    tip: `${k} stars: ${plural(count, "book")}`,
    value: count,
  }));
  let yearBars = [];
  if (s.read_per_year.length) {
    const counts = Object.fromEntries(s.read_per_year.map((y) => [y.year, y.count]));
    const first = s.read_per_year[0].year;
    const last = s.read_per_year[s.read_per_year.length - 1].year;
    const every = Math.ceil((last - first + 1) / 10);
    for (let y = first; y <= last; y++) {
      yearBars.push({ label: (y - first) % every === 0 || y === last ? String(y) : "", tip: `${y}: ${plural(counts[y] || 0, "book")}`, value: counts[y] || 0 });
    }
  }
  const monthName = (key, style) => new Date(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1)
    .toLocaleDateString(undefined, style);
  const monthBars = s.pages_per_month.map((m) => ({
    label: monthName(m.month, { month: "short" }),
    tip: `${monthName(m.month, { month: "long", year: "numeric" })}: ${plural(m.pages, "page")}`,
    value: m.pages,
  }));
  const formats = Object.entries(s.copies_by_format)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => ({ name: FORMATS[k] || k, count: n }));

  view.innerHTML = `
    <div class="page-head"><div><h1>Stats</h1><p class="lede">A harvest of your reading.</p><span class="ornament" aria-hidden="true"></span></div></div>
    <div class="tiles">
      ${tiles.map(([label, value, tone]) => `<div class="tile ${tone}"><div class="tile-value">${esc(value)}</div><div class="tile-label">${esc(label)}</div></div>`).join("")}
    </div>
    <div class="stats-grid">
      <section class="panel">
        <h2>By status</h2>
        <div class="status-tiles">
          ${Object.entries(STATUS).map(([k, label]) => `<a class="status-tile" href="#/?status=${k}"><span>${esc(label)}</span><strong>${s.by_status[k] || 0}</strong></a>`).join("")}
        </div>
      </section>
      <section class="panel">
        <h2>Pages read per month</h2>
        ${monthBars.some((m) => m.value)
          ? `<p class="chart-note">${plural(monthBars.reduce((sum, m) => sum + m.value, 0), "page")} in the last 12 months.</p>${vbarsHtml(monthBars, "Pages read per month")}`
          : '<p class="chart-note">Update the pages you have read on a book\'s page, and they add up here month by month.</p>'}
      </section>
      <section class="panel">
        <h2>Reading now</h2>
        ${s.reading_now.length ? `<ul class="reading-now">${s.reading_now.map(readingNowHtml).join("")}</ul>` : '<p class="chart-note">No book is marked “Reading” right now.</p>'}
      </section>
      <section class="panel">
        <h2>Ratings</h2>
        <p class="chart-note">${plural(s.rated, "rated book")}, from half a star to five.</p>
        ${vbarsHtml(ratingBars, "Number of books by rating")}
      </section>
      <section class="panel">
        <h2>Books finished per year</h2>
        ${yearBars.length ? vbarsHtml(yearBars, "Books finished per year") : '<p class="chart-note">Set a “Finished” date on the books you read to see this chart.</p>'}
      </section>
      <section class="panel">
        <h2>Top authors</h2>
        ${hbarsHtml(s.top_authors, (name) => `#/?author=${encodeURIComponent(name)}`)}
      </section>
      <section class="panel">
        <h2>Top tags</h2>
        ${s.top_tags.length ? hbarsHtml(s.top_tags, (name) => `#/?tag=${encodeURIComponent(name)}`) : '<p class="chart-note">No tags yet.</p>'}
      </section>
      <section class="panel">
        <h2>Copies by owner</h2>
        ${s.copies_by_owner.length ? hbarsHtml(s.copies_by_owner, (name) => `#/?owner=${encodeURIComponent(name)}`) : '<p class="chart-note">No copies recorded yet.</p>'}
        ${formats.length ? `<h3 style="margin-top:18px">Copies by format</h3>${hbarsHtml(formats)}` : ""}
      </section>
    </div>`;
}

function readingNowHtml(book, note = "") {
  const read = book.pages_read || 0;
  const pct = book.pages ? Math.min(100, Math.round((read / book.pages) * 100)) : null;
  return `
    <li>
      <a href="#/book/${book.id}">${esc(book.title)}</a>
      ${book.authors.length ? `<span class="muted"> · ${esc(book.authors.join(", "))}</span>` : ""}
      ${pct === null
        ? '<div class="chart-note">No page count: add one with “Edit” to track it.</div>'
        : `<div class="reading-now-bar">
            <span class="progress" role="progressbar" aria-label="${esc(book.title)}" aria-valuemin="0" aria-valuemax="${book.pages}"
              aria-valuenow="${read}" aria-valuetext="${esc(`${read} of ${book.pages} pages`)}"><span class="progress-fill" style="width:${pct}%"></span></span>
            <span class="hbar-value">${pct}%</span>
          </div>`}
      ${note ? `<div class="chart-note pace">${esc(note)}</div>` : ""}
    </li>`;
}

function vbarsHtml(bars, label) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return `
    <div class="vbars" role="list" aria-label="${esc(label)}">
      ${bars.map((b) => {
        const pct = (b.value / max) * 100;
        return `<div class="vbar" role="listitem" tabindex="0" aria-label="${esc(b.tip)}" style="--fill:${pct / 100}">
          <span class="vbar-tip">${esc(b.tip)}</span>
          <span class="vbar-fill"></span>
          <span class="vbar-label" aria-hidden="true">${esc(b.label)}</span>
        </div>`;
      }).join("")}
    </div>
    <div class="chart-gap"></div>`;
}

function hbarsHtml(items, hrefFor = null) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return `<ul class="hbars">${items.map((i) => `
    <li class="hbar">
      <span class="hbar-name" title="${esc(i.name)}">${hrefFor ? `<a href="${hrefFor(i.name)}">${esc(i.name)}</a>` : esc(i.name)}</span>
      <span class="hbar-track"><span class="hbar-fill" style="display:block;width:${(i.count / max) * 100}%"></span></span>
      <span class="hbar-value">${i.count}</span>
    </li>`).join("")}</ul>`;
}

// ----------------------------------------------------------------- metrics --

const localDay = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

const weekdayName = (n, style) => new Date(2024, 0, 1 + n).toLocaleDateString(undefined, { weekday: style }); // a Monday

async function renderMetrics() {
  setNav("metrics");
  setTitle("Metrics");
  view.dataset.view = "metrics";
  view.innerHTML = '<p class="loading">Turning the pages…</p>';
  const m = await api("/metrics");
  const head = `<div class="page-head"><div><h1>Metrics</h1><p class="lede">When, how much and how steadily you read.</p><span class="ornament" aria-hidden="true"></span></div></div>`;
  const tracked = Boolean(m.tracked_since);
  const everFinished = m.recently_finished.length > 0;
  if (!tracked && !everFinished && !m.reading.length) {
    view.innerHTML = `${head}
      <div class="empty"><h2>No reading to measure yet</h2><p>Open a book you own and save the pages you have read. Your habits and progress show up here.</p>
      <a class="btn btn-primary" href="#/">Go to the library</a></div>`;
    return;
  }

  const change = m.pages_before === null ? null : m.pages - m.pages_before;
  const tiles = [
    ["Current streak", tracked ? plural(m.current_streak, "day") : "–", tracked ? `Longest: ${plural(m.longest_streak, "day")}` : "", "accent"],
    ["Reading days", tracked ? m.reading_days : "–", "Of the last 30", ""],
    ["Pages read", tracked ? m.pages.toLocaleString() : "–",
      `In the last 30 days${change === null ? "" : change === 0 ? ", same as the 30 before" : `, ${Math.abs(change).toLocaleString()} ${change > 0 ? "more" : "fewer"} than the 30 before`}`, ""],
    ["Pages per reading day", m.reading_days ? Math.round(m.pages / m.reading_days).toLocaleString() : "–", "In the last 30 days", ""],
    ["Finished this year", m.finished_this_year, "", "gold"],
    ["Usual time per book", m.median_days_to_finish === null ? "–" : plural(Math.round(m.median_days_to_finish), "day"),
      m.median_days_to_finish === null ? "Needs start and finish dates" : "Median, start to finish", "gold"],
  ];

  const weekBars = m.weeks.map((w, i) => {
    const start = localDay(w.start);
    return {
      label: i % 2 ? start.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "",
      tip: `Week of ${start.toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${plural(w.pages, "page")}`,
      value: w.pages,
    };
  });
  const dayBars = m.weekdays.map((d) => ({
    label: weekdayName(d.weekday, "short"),
    tip: `${weekdayName(d.weekday, "long")}: ${plural(Math.round(d.average), "page")}`,
    value: d.average,
  }));
  const topDay = m.weekdays.reduce((best, d) => (d.average > best.average ? d : best));
  const monthBars = m.finished_per_month.map(({ month, count }) => {
    const date = localDay(`${month}-01`);
    return {
      label: date.toLocaleDateString(undefined, { month: "short" }),
      tip: `${date.toLocaleDateString(undefined, { month: "long", year: "numeric" })}: ${plural(count, "book")}`,
      value: count,
    };
  });
  const finishedLately = monthBars.reduce((sum, b) => sum + b.value, 0);
  const noPages = '<p class="chart-note">Save the pages you have read on a book\'s page, day by day, and this fills in.</p>';

  view.innerHTML = `${head}
    <div class="tiles metric-tiles">
      ${tiles.map(([label, value, note, tone]) => `<div class="tile ${tone}"><div class="tile-label">${esc(label)}</div><div class="tile-value">${esc(value)}</div>${note ? `<div class="tile-note">${esc(note)}</div>` : ""}</div>`).join("")}
    </div>
    <div class="stats-grid">
      <section class="panel panel-wide">
        <h2>Reading calendar</h2>
        ${m.calendar.length ? calendarHtml(m) : noPages}
      </section>
      <section class="panel panel-wide">
        <h2>Books in progress</h2>
        ${m.reading.length ? `<ul class="reading-now">${m.reading.map((book) => readingNowHtml(book, paceText(book, m.today))).join("")}</ul>` : '<p class="chart-note">No book is marked “Reading” right now.</p>'}
      </section>
      <section class="panel">
        <h2>Pages per week</h2>
        ${weekBars.some((b) => b.value)
          ? `<p class="chart-note">The last 12 weeks. This week so far: ${plural(m.weeks.at(-1).pages, "page")}.</p>${vbarsHtml(weekBars, "Pages read per week")}`
          : tracked ? '<p class="chart-note">No pages saved in the last 12 weeks.</p>' : noPages}
      </section>
      <section class="panel">
        <h2>Days of the week</h2>
        ${topDay.average
          ? `<p class="chart-note">Average pages over the last 12 weeks. Your best day is ${esc(weekdayName(topDay.weekday, "long"))}, with ${Math.round(topDay.average).toLocaleString()}.</p>${vbarsHtml(dayBars, "Average pages by day of the week")}`
          : tracked ? '<p class="chart-note">No pages saved in the last 12 weeks.</p>' : noPages}
      </section>
      <section class="panel">
        <h2>Books finished per month</h2>
        ${finishedLately
          ? `<p class="chart-note">${plural(finishedLately, "book")} in the last 12 months.</p>${vbarsHtml(monthBars, "Books finished per month")}`
          : '<p class="chart-note">No books with a “Finished” date in the last 12 months.</p>'}
      </section>
      <section class="panel panel-wide">
        <h2>Recently finished</h2>
        ${everFinished ? finishedHtml(m.recently_finished) : '<p class="chart-note">Books show up here once they have a “Finished” date.</p>'}
      </section>
    </div>`;
  if (m.calendar.length) bindCalendar();
}

function paceText(book, now) {
  if (!book.last_read_on) return "No reading days recorded yet.";
  const last = `Last read ${book.last_read_on === now ? "today" : formatDate(book.last_read_on)}`;
  if (book.pages_per_day === null) return `${last}.`;
  const pace = book.pages_per_day < 1 ? "Less than a page a day" : `${plural(Math.round(book.pages_per_day), "page")} a day`;
  return [pace, book.days_left && `about ${plural(book.days_left, "day")} left`, last.replace("Last", "last")]
    .filter(Boolean).join(" · ");
}

// A year of days, one column per week. Darker is more pages, up to a very good day:
// one marathon must not wash out all the others.
function calendarHtml(m) {
  const pages = new Map(m.calendar.map((d) => [d.day, d.pages]));
  const sorted = [...pages.values()].sort((a, b) => a - b);
  const top = sorted[Math.floor((sorted.length - 1) * 0.9)];
  const best = m.calendar.reduce((a, b) => (b.pages > a.pages ? b : a));
  const cells = [];
  const months = [];
  const date = localDay(m.calendar_start);
  for (let i = 0; isoDay(date) <= m.today; i++, date.setDate(date.getDate() + 1)) {
    const n = pages.get(isoDay(date)) || 0;
    if (date.getDate() === 1 || i === 0) {
      const column = Math.floor(i / 7) + 1;
      if (months.length && column - months.at(-1).column < 3) months.pop(); // no room for both names
      months.push({ column, name: date.toLocaleDateString(undefined, { month: "short" }) });
    }
    const label = `${date.toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" })}: ${n ? plural(n, "page") : "no pages"}`;
    cells.push(`<span class="day" role="img" tabindex="-1" data-level="${n && Math.min(4, Math.ceil((n / top) * 4))}" aria-label="${esc(label)}"></span>`);
  }
  return `
    <div class="calendar-scroll">
      <div class="calendar">
        ${months.map((x) => `<span class="calendar-month" style="grid-column:${x.column + 1}" aria-hidden="true">${esc(x.name)}</span>`).join("")}
        ${[0, 2, 4].map((n) => `<span class="calendar-weekday" style="grid-row:${n + 2}" aria-hidden="true">${esc(weekdayName(n, "short"))}</span>`).join("")}
        <div class="calendar-days" role="group" aria-label="Pages read each day of the last year. Use the arrow keys to move between days.">${cells.join("")}</div>
      </div>
    </div>
    <div class="calendar-foot">
      <p class="calendar-readout">Best day: ${esc(formatDate(best.day))}, ${plural(best.pages, "page")}</p>
      <p class="calendar-legend" aria-hidden="true">Fewer pages ${[0, 1, 2, 3, 4].map((n) => `<span class="day" data-level="${n}"></span>`).join("")} More</p>
    </div>
    <details class="calendar-table">
      <summary>Show as a table</summary>
      <div class="calendar-table-scroll" tabindex="0" role="region" aria-label="Reading days">
        <table class="metrics-table">
          <thead><tr><th scope="col">Day</th><th scope="col" class="num">Pages</th></tr></thead>
          <tbody>${m.calendar.toReversed().map((d) => `<tr><td>${esc(formatDate(d.day))}</td><td class="num">${d.pages.toLocaleString()}</td></tr>`).join("")}</tbody>
        </table>
      </div>
    </details>`;
}

// The day under the pointer, or focused, is spelled out below the calendar.
function bindCalendar() {
  const scroll = $(".calendar-scroll", view);
  const grid = $(".calendar-days", view);
  const readout = $(".calendar-readout", view);
  const days = $$(".day", grid);
  const summary = readout.textContent;
  scroll.scrollLeft = scroll.scrollWidth; // the latest weeks, when they don't all fit
  days.at(-1).tabIndex = 0; // one tab stop, then the arrow keys
  const show = (event) => {
    const day = event.target.closest(".day");
    if (day) readout.textContent = day.getAttribute("aria-label");
  };
  const reset = () => { readout.textContent = summary; };
  grid.addEventListener("pointerover", show);
  grid.addEventListener("pointerleave", reset);
  grid.addEventListener("focusin", (event) => {
    for (const day of days) day.tabIndex = day === event.target ? 0 : -1;
    show(event);
  });
  grid.addEventListener("focusout", reset);
  grid.addEventListener("keydown", (event) => {
    const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
    const to = event.key === "Home" ? 0 : event.key === "End" ? days.length - 1 : step && days.indexOf(event.target) + step;
    if (to === undefined) return;
    event.preventDefault();
    days[to]?.focus();
  });
}

function finishedHtml(books) {
  return `
    <table class="metrics-table">
      <thead><tr><th scope="col">Book</th><th scope="col">Finished</th><th scope="col" class="num">Days</th><th scope="col" class="num">Pages a day</th></tr></thead>
      <tbody>${books.map((b) => `
        <tr>
          <td><a href="#/book/${b.id}">${esc(b.title)}</a></td>
          <td>${esc(formatDate(b.finished_on))}</td>
          <td class="num">${b.days ?? "–"}</td>
          <td class="num">${b.pages_per_day === null ? "–" : Math.round(b.pages_per_day).toLocaleString()}</td>
        </tr>`).join("")}
      </tbody>
    </table>
    ${books.some((b) => b.days === null) ? '<p class="chart-note table-note">Add a “Started” date to a book to see how long it took.</p>' : ""}`;
}

// ----------------------------------------------------------------- writing --

const COMMENT_FILTERS = { none: "None", notes: "Comments (No TODOs)", all: "All" };
const FILTER_KEY = "persephone.comments";
const MENTIONS = {
  author: { label: "Author", icon: "edit", href: (part) => authorHref(part.id) },
  book: { label: "Book", icon: "book", href: (part) => `#/book/${part.id}` },
  character: { label: "Character", icon: "person", href: (part) => characterHref(part.id) },
  series: { label: "Series", icon: "layers", href: (part) => libraryHref(new URLSearchParams({ series: part.text })) },
};
const SAVE_DELAY = 800;
const SUGGESTIONS = 8;
const besideText = matchMedia("(min-width: 1000px)"); // as in app.css: comments next to the text, or below it

// Dates from the server are in UTC, without saying so.
function formatMoment(iso) {
  return new Date(`${iso}Z`).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function commentCounts(story) {
  return [
    story.comments ? plural(story.comments, "comment") : null,
    story.todos ? `${story.todos_done} of ${plural(story.todos, "TODO")} done` : null,
  ].filter(Boolean).join(" · ");
}

async function renderWriting() {
  setNav("writing");
  setTitle("Writing");
  const hash = location.hash;
  await Promise.all([...state.unsaved.values()].map(saveStory)); // so the list is up to date
  const stories = await api("/stories");
  if (location.hash !== hash) return;
  await swapView(() => {
    view.dataset.view = "writing";
    view.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Writing</h1>
          <p class="lede">Your own stories, with notes in the margin.</p>
          <span class="ornament" aria-hidden="true"></span>
        </div>
        ${stories.length ? `<button type="button" class="btn btn-accent" data-action="new-story">${icon("plus")} New story</button>` : ""}
      </div>
      ${stories.length ? `<div class="story-list">${stories.map((story) => `
        <a class="panel story-card" href="#/writing/${story.id}">
          <h2>${esc(story.title)}</h2>
          <p>${plural(story.words, "word")}</p>
          <p>${esc(commentCounts(story))}</p>
          <p class="story-card-date">Changed ${esc(formatMoment(story.updated_at))}</p>
        </a>`).join("")}</div>`
        : `<div class="empty"><h2>A blank page</h2><p>Every book in your library started like this.</p>
          <button type="button" class="btn btn-accent" data-action="new-story">${icon("plus")} Start your first story</button></div>`}`;
  });
}

async function newStory() {
  try {
    const story = await api("/stories", { method: "POST", body: {} });
    location.hash = `#/writing/${story.id}`;
  } catch (error) { toast(error.message, { error: true }); }
}

// --- the page of a story

const TOOLBAR = [
  ["History", [
    { tool: "undo", label: "Undo", key: "Ctrl+Z", icon: "return" },
    { tool: "redo", label: "Redo", key: "Ctrl+Y", icon: "redo" },
  ]],
  ["Style", [
    { tool: "bold", label: "Bold", key: "Ctrl+B", html: "<b>B</b>" },
    { tool: "italic", label: "Italic", key: "Ctrl+I", html: "<i>I</i>" },
    { tool: "underline", label: "Underline", key: "Ctrl+U", html: "<u>U</u>" },
    { tool: "strike", label: "Strikethrough", key: "Ctrl+Shift+X", html: "<s>S</s>" },
  ]],
  ["Highlight", Object.entries(COLORS).map(([color, name]) => (
    { tool: "highlight", value: color, label: `Highlight in ${name.toLowerCase()}`, html: `<span class="swatch" data-color="${color}"></span>` }))],
  ["Paragraph", [
    { tool: "type", value: "heading", label: "Chapter title", text: "Chapter" },
    { tool: "type", value: "subheading", label: "Heading", text: "Heading" },
    { tool: "type", value: "quote", label: "Quote", text: "Quote" },
    { tool: "break", label: "Scene break", text: "⁂" },
  ]],
  ["Clean up", [{ tool: "clear", label: "Clear formatting", icon: "eraser" }]],
  ["Comment", [{ tool: "comment", label: "Add a comment", key: "Ctrl+Alt+M", icon: "comment", text: "Comment" }]],
];
const ACTIONS = new Set(["undo", "redo", "break", "clear", "comment"]); // the rest stay pressed

function toolHtml({ tool, value = "", label, key, html = "", text = "", icon: name }) {
  const title = key ? `${label} (${key})` : label;
  return `<button type="button" class="tool" data-tool="${tool}" data-value="${value}" aria-label="${esc(label)}" title="${esc(title)}"${ACTIONS.has(tool) ? "" : ' aria-pressed="false"'}>${name ? icon(name) : ""}${html}${text ? `<span class="tool-text">${esc(text)}</span>` : ""}</button>`;
}

function storyShell(w) {
  return `
    <a class="back-link" href="#/writing">${icon("back")} Writing</a>
    <div class="story">
      <header class="story-head">
        <label class="visually-hidden" for="story-title">Title</label>
        <input id="story-title" class="story-title" maxlength="500" autocomplete="off" placeholder="Untitled story" value="${esc(w.title)}">
        <p class="story-facts"><span id="story-words"></span></p>
      </header>
      <div class="story-bar">
        <div class="story-tools" role="toolbar" focusgroup="toolbar wrap" aria-label="Text formatting" aria-controls="story-text">
          ${TOOLBAR.map(([name, tools]) => `<div class="tool-group" role="group" aria-label="${name}">${tools.map(toolHtml).join("")}</div>`)
            .join('<span class="tool-line" role="separator" aria-orientation="vertical"></span>')}
        </div>
        <div class="story-view">
          <select id="story-chapters" class="select-compact" aria-label="Go to a chapter" hidden></select>
          <span class="status-label" id="comment-filter-label">Show comments</span>
          <div class="segmented" role="group" aria-labelledby="comment-filter-label">
            ${Object.entries(COMMENT_FILTERS).map(([key, label]) => `<button type="button" data-comment-filter="${key}" aria-pressed="false">${esc(label)}</button>`).join("")}
          </div>
        </div>
        <span id="story-saved" role="status"></span>
        <div class="story-conflict" role="alert" hidden></div>
      </div>
      <div class="story-desk">
        <div class="story-page">
          <div id="story-text" class="story-text" role="textbox" aria-multiline="true" aria-label="Story text" data-placeholder="Once upon a time…" spellcheck="true"></div>
        </div>
        <aside class="story-comments" aria-label="Comments"></aside>
      </div>
      <div class="danger-zone">
        <button type="button" class="btn btn-danger" data-action="delete-story">${icon("trash")} Delete story</button>
      </div>
    </div>`;
}

async function renderStory(id, params) {
  setNav("writing");
  const open = state.writing;
  const wanted = Number(params.get("comment")) || null;
  if (open?.id === id) { // only a link to one of its comments
    if (wanted) showComment(open, wanted);
    return;
  }
  const hash = location.hash;
  const unsaved = state.unsaved.get(id);
  if (unsaved) await saveStory(unsaved);
  let story;
  let comments;
  let targets;
  try {
    [story, comments, targets] = await Promise.all([api(`/stories/${id}`), api(`/stories/${id}/comments`), api("/mentions")]);
  } catch (error) {
    if (location.hash !== hash) return;
    view.dataset.view = "story";
    view.innerHTML = `<div class="empty"><h2>Story not found</h2><p>${esc(error.message)}</p><a class="btn btn-primary" href="#/writing">All stories</a></div>`;
    return;
  }
  if (location.hash !== hash) return; // went somewhere else meanwhile
  const kept = state.unsaved.get(id); // it could not be saved: go on with the text we have
  const w = {
    id,
    title: kept ? kept.title : story.title,
    revision: kept ? kept.revision : story.revision,
    comments,
    targets,
    filter: COMMENT_FILTERS[storage.get(FILTER_KEY)] ? storage.get(FILTER_KEY) : "all",
    active: null,
    composer: null,
    color: "yellow",
    changes: new Set(kept?.changes), // "title" and "content", when they have to be saved
    conflict: Boolean(kept?.conflict),
  };
  await swapView(() => {
    if (location.hash !== hash) return; // left while the page was turning
    state.writing = w;
    view.dataset.view = "story";
    view.innerHTML = storyShell(w);
    setTitle(w.title);
    bindStory(w, kept ? kept.editor.content() : story.content);
    window.scrollTo(0, 0);
  });
  if (state.writing !== w) return;
  if (w.changes.size) storyChanged(w, null);
  const draft = state.commentDrafts.get(id);
  if (draft) {
    state.commentDrafts.delete(id);
    openComposer(w, { ...draft, anchored: false });
  }
  if (wanted) showComment(w, wanted);
}

function bindStory(w, content) {
  w.root = $("#story-text", view);
  w.aside = $(".story-comments", view);
  w.toolbar = $(".story-tools", view);
  w.editor = createEditor(w.root, {
    content,
    onChange: () => storyChanged(w, "content"),
    onSelect: (now) => syncTools(w, now),
    onShortcut: (name) => (name === "comment" ? openComposer(w) : w.editor.toggleHighlight(w.color)),
    decorate: (ids) => anchorClass(w, ids),
    isKnown: (id) => w.comments.some((c) => c.id === id),
  });

  const title = $("#story-title", view);
  title.addEventListener("input", () => {
    w.title = title.value.trim();
    setTitle(w.title || "Untitled story");
    storyChanged(w, "title");
  });
  title.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    w.root.focus();
  });

  // The text keeps its selection while a tool is clicked.
  w.toolbar.addEventListener("mousedown", (event) => event.preventDefault());
  w.toolbar.addEventListener("click", (event) => {
    const button = event.target.closest("[data-tool]");
    if (button && button.getAttribute("aria-disabled") !== "true") useTool(w, button.dataset.tool, button.dataset.value);
  });
  bindRovingFocus(w.toolbar);

  $("#story-chapters", view).addEventListener("change", (event) => {
    const block = Number(event.target.value);
    event.target.value = "";
    w.editor.goTo(block);
  });
  for (const button of $$("[data-comment-filter]", view)) {
    button.addEventListener("click", () => setCommentFilter(w, button.dataset.commentFilter));
  }
  w.root.addEventListener("click", (event) => {
    const ids = event.target.closest("[data-comments]")?.dataset.comments.split(" ").map(Number) || [];
    const id = ids.findLast((one) => isCommentShown(w, one));
    if (id) activateComment(w, id, { reveal: "card" });
    else activateComment(w, null);
  });
  bindComments(w);
  $(".story-conflict", view).addEventListener("click", (event) => {
    const choice = event.target.closest("[data-conflict]")?.dataset.conflict;
    if (choice) resolveConflict(w, choice);
  });

  w.resizes = new ResizeObserver(() => layoutCommentsSoon(w));
  w.resizes.observe(w.root);
  syncCommentFilter(w);
  renderComments(w);
  syncStoryFacts(w);
  syncConflict(w);
}

// The arrow keys move inside a toolbar, which is one stop for Tab. Chrome does it by
// itself with the focusgroup attribute; this is for Firefox and Safari.
function bindRovingFocus(bar) {
  if ("focusGroup" in HTMLElement.prototype) return;
  const items = $$("button", bar);
  items.forEach((item, i) => { item.tabIndex = i ? -1 : 0; });
  bar.addEventListener("focusin", (event) => {
    if (items.includes(event.target)) for (const item of items) item.tabIndex = item === event.target ? 0 : -1;
  });
  bar.addEventListener("keydown", (event) => {
    const at = items.indexOf(event.target);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    items.at(to % items.length).focus();
  });
}

function useTool(w, tool, value) {
  const { editor } = w;
  if (tool === "highlight") { w.color = value; editor.toggleHighlight(value); }
  else if (tool === "type") editor.setType(value);
  else if (tool === "break") editor.insertBreak();
  else if (tool === "clear") editor.clearFormatting();
  else if (tool === "undo") editor.undo();
  else if (tool === "redo") editor.redo();
  else if (tool === "comment") openComposer(w);
  else editor.toggle(tool);
}

function syncTools(w, now) {
  for (const button of $$("[data-tool]", w.toolbar)) {
    const { tool, value } = button.dataset;
    if (tool === "undo" || tool === "redo") button.setAttribute("aria-disabled", String(!(tool === "undo" ? now.canUndo : now.canRedo)));
    else if (!ACTIONS.has(tool)) button.setAttribute("aria-pressed", String(tool === "highlight" ? now.highlight === value : tool === "type" ? now.type === value : now[tool]));
  }
}

function syncStoryFacts(w) {
  const words = w.editor.words();
  $("#story-words", view).textContent = `${plural(words, "word")}${words ? ` · ${plural(Math.max(1, Math.round(words / 230)), "minute")} to read` : ""}`;
  const headings = w.editor.headings();
  const html = `<option value="">Go to…</option>${headings.map((h) => `<option value="${h.block}">${h.type === "subheading" ? "&nbsp;&nbsp;&nbsp;" : ""}${esc(h.text)}</option>`).join("")}`;
  const select = $("#story-chapters", view);
  select.hidden = !headings.length;
  if (w.chapters !== html) { select.innerHTML = html; w.chapters = html; }
}

// --- saving, a moment after each change

function storyChanged(w, what) {
  if (what) w.changes.add(what);
  state.unsaved.set(w.id, w);
  clearTimeout(w.timer);
  w.timer = setTimeout(() => saveStory(w), SAVE_DELAY);
  if (state.writing !== w || !w.editor) return;
  if (!w.conflict) setSaved(w, "Saving…");
  syncStoryFacts(w);
  const anchors = anchoredIds(w).join();
  if (anchors !== w.anchors) renderComments(w); // some text lost or got back its comment
  else layoutCommentsSoon(w);
}

function setSaved(w, text, isError = false) {
  if (state.writing !== w) return;
  const box = $("#story-saved", view);
  if (box.textContent !== text) box.textContent = text;
  box.classList.toggle("is-error", isError);
}

// Returns whether everything is saved. One request at a time, until nothing is left.
function saveStory(w) {
  clearTimeout(w.timer);
  w.saving ??= saveChanges(w).finally(() => { w.saving = null; });
  return w.saving;
}

async function saveChanges(w) {
  while (w.changes.size && !w.conflict) {
    const saving = [...w.changes];
    const body = {};
    if (w.changes.has("title")) body.title = w.title || "Untitled story";
    if (w.changes.has("content")) Object.assign(body, { content: w.editor.content(), revision: w.revision });
    w.changes.clear();
    try {
      w.revision = (await api(`/stories/${w.id}`, { method: "PATCH", body })).revision;
    } catch (error) {
      for (const what of saving) w.changes.add(what);
      if (error.status === 409) {
        w.conflict = true;
        syncConflict(w);
      } else if (error.status === 404) { // deleted in another tab
        w.gone = true;
        setSaved(w, "This story was deleted, so it cannot be saved. Copy your text first if you want to keep it.", true);
      } else {
        setSaved(w, `Not saved yet. ${error.message}`, true);
        w.timer = setTimeout(() => saveStory(w), 5000);
      }
      return false;
    }
  }
  if (w.changes.size) return false;
  state.unsaved.delete(w.id);
  setSaved(w, "Saved");
  return true;
}

function syncConflict(w) {
  if (state.writing !== w) return;
  const box = $(".story-conflict", view);
  box.hidden = !w.conflict;
  box.innerHTML = w.conflict ? `
    <p><strong>This story was also changed somewhere else</strong>, maybe in another tab. Which text do you want to keep?</p>
    <div class="actions">
      <button type="button" class="btn btn-sm" data-conflict="mine">Keep the one on this page</button>
      <button type="button" class="btn btn-sm" data-conflict="other">Load the other one</button>
    </div>` : "";
  if (w.conflict) setSaved(w, "Not saved", true);
}

async function resolveConflict(w, choice) {
  try {
    if (choice === "mine") w.revision = (await api(`/stories/${w.id}`)).revision;
  } catch (error) { toast(error.message, { error: true }); return; }
  w.conflict = false;
  if (choice === "mine") {
    syncConflict(w);
    saveStory(w);
    return;
  }
  w.changes.clear();
  closeStory();
  route();
}

// Leaving its page. What is left to save is saved in the background.
function closeStory() {
  const w = state.writing;
  if (!w) return;
  state.writing = null;
  w.editor.destroy();
  w.resizes.disconnect();
  const { composer } = w;
  if (composer && !composer.editing && composer.area.value.trim()) {
    state.commentDrafts.set(w.id, { text: composer.area.value, todo: composer.todo.checked });
  }
  if (w.changes.size && !w.gone) saveStory(w);
  else if (!w.saving) state.unsaved.delete(w.id);
}

async function deleteStory(w) {
  const name = w.title || "Untitled story";
  const { length } = w.comments;
  if (!(await confirmDialog(`Delete “${name}”${length ? ` and its ${plural(length, "comment")}` : ""}? This cannot be undone.`))) return;
  try {
    await w.saving;
    w.changes.clear();
    clearTimeout(w.timer);
    await api(`/stories/${w.id}`, { method: "DELETE" });
    state.unsaved.delete(w.id);
    toast(`“${name}” deleted`);
    location.hash = "#/writing";
  } catch (error) { toast(error.message, { error: true }); }
}

// --- comments beside the text

function isCommentShown(w, id) {
  if (id === 0 || w.composer?.editing === id) return true; // being written
  const comment = w.comments.find((c) => c.id === id);
  return Boolean(comment) && (w.filter === "all" || (w.filter === "notes" && !comment.todo));
}

function anchorClass(w, ids) {
  const shown = ids.filter((id) => isCommentShown(w, id));
  if (!shown.length) return "";
  const comments = shown.map((id) => w.comments.find((c) => c.id === id)).filter(Boolean);
  return [
    "anchor",
    comments.length && comments.every((c) => c.done) ? "is-done" : comments.some((c) => c.todo && !c.done) ? "is-todo" : "",
    shown.includes(0) || shown.includes(w.active) ? "is-active" : "",
  ].filter(Boolean).join(" ");
}

function anchoredIds(w) { // in the order of the text
  return [...new Set($$("[data-comments]", w.root).flatMap((el) => el.dataset.comments.split(" ").map(Number)))];
}

function commentPartHtml(w, part) {
  if (part.type === "text") return esc(part.text);
  if (part.type === "comment") {
    if (part.id === null) return `<span class="mention is-missing" title="This comment does not exist any more">${esc(part.text)}</span>`;
    return `<a class="mention" href="#/writing/${part.story_id}?comment=${part.id}" data-quoted="${part.id}" title="${esc(part.preview)}">${esc(part.text)}</a>`;
  }
  const kind = MENTIONS[part.kind];
  const inner = `${icon(kind.icon)}${esc(part.text)}`;
  return part.id === null
    ? `<span class="mention is-missing" title="${kind.label}, not in your library any more">${inner}</span>`
    : `<a class="mention" href="${esc(kind.href(part))}" title="${kind.label}">${inner}</a>`;
}

function commentHtml(w, comment, anchored) {
  const name = `${comment.todo ? "TODO" : "comment"} #${comment.id}`;
  return `
    <article class="comment${comment.todo ? " is-todo" : ""}${comment.done ? " is-done" : ""}" data-comment="${comment.id}" aria-label="${name}" tabindex="-1">
      <header class="comment-head">
        <button type="button" class="comment-id" data-key="comment-${comment.id}" data-comment-action="show" title="${anchored ? "Show its text" : "Its text was deleted, or it never had one"}">#${comment.id}</button>
        ${comment.todo ? '<span class="pill">TODO</span>' : ""}
        ${anchored ? "" : '<span class="comment-loose">On no text</span>'}
        <span class="comment-tools">
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-comment-action="quote" aria-label="Quote ${name}" title="Quote it in another comment">${icon("quote")}</button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-key="edit-comment-${comment.id}" data-comment-action="edit" aria-label="Edit ${name}" title="Edit">${icon("edit")}</button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-comment-action="delete" aria-label="Delete ${name}" title="Delete">${icon("trash")}</button>
        </span>
      </header>
      <p class="comment-text">${comment.parts.map((part) => commentPartHtml(w, part)).join("")}</p>
      <footer class="comment-foot">
        ${comment.todo ? `<label class="check"><input type="checkbox" data-key="done-${comment.id}" data-comment-action="done"${comment.done ? " checked" : ""}> Done</label>` : ""}
        <time datetime="${comment.created_at}Z">${esc(formatMoment(comment.created_at))}</time>
      </footer>
    </article>`;
}

function renderComments(w) {
  const anchored = anchoredIds(w);
  w.anchors = anchored.join();
  // Those on no text first, then in the order of the text.
  const place = (id) => anchored.indexOf(id);
  const shown = w.comments.filter((c) => isCommentShown(w, c.id)).sort((a, b) => place(a.id) - place(b.id) || a.id - b.id);
  const { composer } = w;
  const typing = composer?.form.contains(document.activeElement);
  const focused = document.activeElement;
  const restoreFocus = rememberFocus();
  const cards = shown.map((c) => {
    if (composer?.editing === c.id) return composer.form;
    const holder = document.createElement("div");
    holder.innerHTML = commentHtml(w, c, place(c.id) >= 0);
    return holder.firstElementChild;
  });
  if (composer && !composer.editing) {
    // After the comments on the same text, or on top if it has none.
    const at = shown.findIndex((c) => place(c.id) > place(0));
    cards.splice(place(0) < 0 ? 0 : at < 0 ? cards.length : at, 0, composer.form);
  }
  w.resizes.disconnect();
  w.aside.replaceChildren(...cards);
  w.aside.hidden = w.filter === "none" && !composer;
  if (!cards.length) {
    const hidden = w.comments.length;
    w.aside.innerHTML = `<p class="muted-text comments-empty">${hidden
      ? `${plural(hidden, "TODO")} hidden.`
      : "No comments yet. Select some text and press Comment."}</p>`;
  }
  for (const card of cards) w.resizes.observe(card);
  w.resizes.observe(w.root);
  if (typing) focused.focus({ preventScroll: true });
  else restoreFocus();
  markActive(w);
  w.editor.redecorate();
  layoutComments(w);
}

function layoutCommentsSoon(w) {
  w.layout ??= requestAnimationFrame(() => { w.layout = null; if (state.writing === w) layoutComments(w); });
}

// Each comment next to its text. Where they don't fit, the active one keeps its place.
function layoutComments(w) {
  const cards = [...w.aside.children].filter((card) => card.matches(".comment"));
  if (!besideText.matches || w.aside.hidden) {
    for (const card of cards) card.style.top = "";
    w.aside.style.minHeight = "";
    return;
  }
  const gap = 10;
  const base = w.aside.getBoundingClientRect().top;
  const places = cards.map((card) => {
    const id = Number(card.dataset.comment);
    const rect = w.editor.anchor(id)?.getClientRects()[0];
    return { id, wanted: rect ? Math.max(0, rect.top - base) : 0, height: card.offsetHeight, top: 0 };
  });
  const down = (from) => {
    for (let i = from; i < places.length; i++) {
      const above = places[i - 1];
      places[i].top = Math.max(places[i].wanted, above ? above.top + above.height + gap : 0);
    }
  };
  down(0);
  const main = places.findIndex((p) => (w.composer ? p.id === (w.composer.editing || 0) : p.id === w.active));
  if (main > 0) {
    const needed = places.slice(0, main).reduce((sum, p) => sum + p.height + gap, 0);
    places[main].top = Math.max(places[main].wanted, needed);
    for (let i = main - 1; i >= 0; i--) places[i].top = Math.min(places[i].top, places[i + 1].top - places[i].height - gap);
    down(main + 1);
  }
  cards.forEach((card, i) => { card.style.top = `${places[i].top}px`; });
  const last = places.at(-1);
  w.aside.style.minHeight = last ? `${last.top + last.height}px` : "";
}

function markActive(w) {
  for (const card of $$("[data-comment]", w.aside)) card.classList.toggle("is-active", Number(card.dataset.comment) === w.active);
}

function activateComment(w, id, { reveal } = {}) {
  if (w.active !== id) {
    w.active = id;
    markActive(w);
    w.editor.redecorate();
    layoutComments(w);
  }
  const target = reveal === "card" ? $(`[data-comment="${id}"]`, w.aside) : reveal === "text" ? w.editor.anchor(id) : null;
  if (reveal === "card" && besideText.matches) return; // it is already next to its text
  target?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// From a link: whatever is needed to see that comment.
function showComment(w, id) {
  const comment = w.comments.find((c) => c.id === id);
  if (!comment) { toast(`There is no comment #${id} in this story`, { error: true }); return; }
  if (!isCommentShown(w, id)) setCommentFilter(w, comment.todo ? "all" : "notes");
  activateComment(w, id, { reveal: w.editor.anchor(id) && besideText.matches ? "text" : null });
  const card = $(`[data-comment="${id}"]`, w.aside);
  card.focus({ preventScroll: true });
  if (!w.editor.anchor(id) || !besideText.matches) card.scrollIntoView({ block: "center" });
}

function syncCommentFilter(w) {
  for (const button of $$("[data-comment-filter]", view)) button.setAttribute("aria-pressed", String(button.dataset.commentFilter === w.filter));
  $(".story-desk", view).dataset.filter = w.filter;
}

function setCommentFilter(w, filter) {
  w.filter = filter;
  storage.set(FILTER_KEY, filter);
  syncCommentFilter(w);
  renderComments(w);
}

async function reloadComments(w) {
  w.comments = await api(`/stories/${w.id}/comments`); // all: quotes show the comments they quote
  if (state.writing === w) renderComments(w);
}

function bindComments(w) {
  w.aside.addEventListener("click", async (event) => {
    const quoted = event.target.closest("[data-quoted]");
    if (quoted && w.comments.some((c) => c.id === Number(quoted.dataset.quoted))) {
      event.preventDefault();
      showComment(w, Number(quoted.dataset.quoted));
      return;
    }
    const id = Number(event.target.closest("[data-comment]")?.dataset.comment);
    const comment = w.comments.find((c) => c.id === id);
    if (!comment || event.target.closest("a")) return;
    const action = event.target.closest("[data-comment-action]")?.dataset.commentAction;
    if (action === "quote") openComposer(w, { text: `#${id} `, quoting: id });
    else if (action === "edit") openComposer(w, { editing: comment, text: comment.text, todo: comment.todo });
    else if (action === "delete") deleteComment(w, comment);
    else if (action === "done") {
      try {
        await api(`/comments/${id}`, { method: "PATCH", body: { done: event.target.checked } });
        await reloadComments(w);
      } catch (error) {
        toast(error.message, { error: true });
        renderComments(w);
      }
    } else if (!event.target.closest("label")) activateComment(w, id, { reveal: action === "show" ? "text" : null });
  });
}

async function deleteComment(w, comment) {
  if (!(await confirmDialog(`Delete ${comment.todo ? "TODO" : "comment"} #${comment.id}? This cannot be undone.`))) return;
  try {
    await api(`/comments/${comment.id}`, { method: "DELETE" });
    w.editor.removeAnchor(comment.id);
    await reloadComments(w);
  } catch (error) { toast(error.message, { error: true }); }
}

// --- writing a comment

function openComposer(w, { editing = null, text = "", todo = false, quoting = null, anchored = true } = {}) {
  if (w.composer) {
    // One at a time. Quoting while writing puts the number in the text.
    const { area } = w.composer;
    if (quoting) area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
    else if (!area.value.trim() && editing) { closeComposer(w); openComposer(w, { editing, text, todo }); return; }
    area.focus();
    return;
  }
  const form = document.createElement("form");
  form.className = "comment comment-form";
  form.dataset.comment = editing ? editing.id : 0;
  form.noValidate = true;
  form.innerHTML = `
    <label class="visually-hidden" for="comment-text">${editing ? `Edit #${editing.id}` : "New comment"}</label>
    <div class="comment-area">
    <textarea id="comment-text" rows="3" maxlength="10000" placeholder="Write a comment…" autocomplete="off"
      aria-describedby="comment-hint" aria-autocomplete="list" aria-controls="comment-suggestions"></textarea>
    <ul id="comment-suggestions" class="suggestions" role="listbox" aria-label="Suggestions" hidden></ul>
    </div>
    <p class="hint" id="comment-hint"><kbd>@</kbd> mentions an author, book, character or series. <kbd>#</kbd> quotes a comment.</p>
    <label class="check"><input type="checkbox" name="todo"> It's a TODO</label>
    <p class="form-error" role="alert" hidden></p>
    <div class="comment-buttons">
      <button type="button" class="btn btn-ghost btn-sm" data-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary btn-sm">${editing ? "Save" : "Add comment"}</button>
    </div>`;
  const area = $("textarea", form);
  area.value = text;
  w.composer = { editing: editing?.id || null, form, area, todo: form.elements.todo };
  form.elements.todo.checked = todo;
  bindSuggestions(w, area, $(".suggestions", form));
  form.addEventListener("submit", (event) => { event.preventDefault(); submitComment(w); });
  $("[data-cancel]", form).addEventListener("click", () => closeComposer(w, { toText: true }));
  form.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); submitComment(w); }
    else if (event.key === "Escape" && area.value === text) closeComposer(w, { toText: true });
  });

  w.active = editing?.id ?? null;
  if (!editing && quoting) w.editor.copyAnchor(quoting, 0); // on the same text
  else if (!editing && anchored) w.editor.addAnchor(0);
  if (w.filter === "none") setCommentFilter(w, "notes");
  else renderComments(w);
  area.focus({ preventScroll: true });
  area.setSelectionRange(area.value.length, area.value.length);
  form.scrollIntoView({ block: "nearest" });
}

function closeComposer(w, { toText = false } = {}) {
  const { editing } = w.composer;
  w.composer = null;
  if (!editing) w.editor.removeAnchor(0);
  renderComments(w);
  if (toText) w.root.focus({ preventScroll: true });
}

async function submitComment(w) {
  const { editing, form, area, todo } = w.composer;
  const body = { text: area.value.trim(), todo: todo.checked };
  if (!body.text) { showFormError(form, "Type the comment first."); area.focus(); return; }
  const submit = $('button[type="submit"]', form);
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const saved = editing
      ? await api(`/comments/${editing}`, { method: "PATCH", body })
      : await api(`/stories/${w.id}/comments`, { method: "POST", body });
    if (!editing) w.editor.renameAnchor(0, saved.id);
    w.composer = null;
    w.active = saved.id;
    // Never hide what was just written.
    if (saved.todo && w.filter === "notes") { w.filter = "all"; storage.set(FILTER_KEY, "all"); }
    w.comments = [...w.comments.filter((c) => c.id !== saved.id), saved];
    if (state.writing !== w) { saveStory(w); return; }
    syncCommentFilter(w);
    await reloadComments(w);
    announce(editing ? `Comment #${saved.id} saved` : `Comment #${saved.id} added`);
    if (state.writing === w) $(`[data-comment="${saved.id}"]`, w.aside)?.focus({ preventScroll: true });
  } catch (error) {
    showFormError(form, error.message);
    submit.disabled = false;
  }
}

// --- @mentions and #quotes while typing

function matchRank(name, query) { // 0 is best; null doesn't match
  const at = fold(name).indexOf(query);
  return at < 0 ? null : at === 0 ? 0 : /\w/.test(fold(name)[at - 1]) ? 2 : 1;
}

// What to offer for the text before the caret: { from, options }, or null.
function suggest(w, text) {
  const hash = text.match(/(?:^|[^\w&#/])#([^\n#@]{0,40})$/);
  if (hash && !/^\d+\W/.test(hash[1])) {
    const query = fold(hash[1].trim());
    const plain = (c) => c.parts.map((part) => part.text).join("");
    const options = w.comments
      .filter((c) => c.id !== w.composer?.editing && (/^\d+$/.test(query) ? String(c.id).startsWith(query) : fold(plain(c)).includes(query)))
      .toReversed().slice(0, SUGGESTIONS)
      .map((c) => ({ insert: `#${c.id} `, name: `#${c.id}`, detail: plain(c), icon: "comment" }));
    return options.length ? { from: text.length - hash[1].length - 1, options } : null;
  }
  const at = text.match(/(?:^|[^\w])@([^\n@"]{0,60})$/);
  if (!at) return null;
  const from = text.length - at[1].length - 1;
  const [, kind, name] = at[1].match(/^(author|book|character|series):\s?(.*)$/i) || [null, null, at[1]];
  const query = fold(name.trimStart());
  const kinds = kind ? [] : Object.entries(MENTIONS).filter(([key]) => key.startsWith(query))
    .map(([key, { label, icon: iconName }]) => ({ insert: `@${key}:`, name: `@${key}:`, detail: `${label}…`, icon: iconName, more: true }));
  const names = !query && !kind ? [] : w.targets
    .filter((target) => !kind || target.kind === kind.toLowerCase())
    .map((target) => ({ target, rank: matchRank(target.name, query) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => a.rank - b.rank || a.target.name.localeCompare(b.target.name))
    .slice(0, SUGGESTIONS)
    .map(({ target }) => ({
      insert: `@${target.kind}:"${target.name.replace(/["\\]/g, "\\$&")}" `,
      name: target.name,
      detail: [MENTIONS[target.kind].label, target.detail].filter(Boolean).join(" · "),
      icon: MENTIONS[target.kind].icon,
    }));
  const options = [...kinds, ...names];
  return options.length ? { from, options } : null;
}

function bindSuggestions(w, area, list) {
  let found = null;
  let picked = 0;

  const paint = () => {
    list.hidden = !found;
    list.innerHTML = found ? found.options.map((option, i) => `
      <li id="suggestion-${i}" role="option" aria-selected="${i === picked}" data-option="${i}">
        ${icon(option.icon)}<span><strong>${esc(option.name)}</strong><small>${esc(option.detail)}</small></span>
      </li>`).join("") : "";
    if (found) {
      area.setAttribute("aria-activedescendant", `suggestion-${picked}`);
      $(`[data-option="${picked}"]`, list).scrollIntoView({ block: "nearest" });
    } else area.removeAttribute("aria-activedescendant");
  };
  const update = () => {
    found = area.selectionStart === area.selectionEnd ? suggest(w, area.value.slice(0, area.selectionStart)) : null;
    picked = 0;
    paint();
  };
  const choose = (option) => {
    area.setRangeText(option.insert, found.from, area.selectionStart, "end");
    area.focus();
    if (option.more) update();
    else { found = null; paint(); }
  };

  area.addEventListener("input", update);
  area.addEventListener("click", update);
  area.addEventListener("blur", () => { found = null; paint(); });
  area.addEventListener("keydown", (event) => {
    if (!found || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      picked = (picked + step + found.options.length) % found.options.length;
      paint();
    } else if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) choose(found.options[picked]);
    else if (event.key === "Escape") { found = null; paint(); }
    else return;
    event.preventDefault();
  });
  list.addEventListener("mousedown", (event) => event.preventDefault()); // keep the focus in the text
  list.addEventListener("click", (event) => {
    const option = event.target.closest("[data-option]");
    if (option) choose(found.options[Number(option.dataset.option)]);
  });
}

// -------------------------------------------------------------------- help --

function renderHelp() {
  setNav("help");
  setTitle("Help");
  view.dataset.view = "help";
  view.innerHTML = `
    <div class="help">
      <header class="help-hero panel">
        <img class="help-logo" src="/static/favicon.svg" alt="" width="72" height="72">
        <div>
          <h1>Welcome to Persephone 🌿</h1>
          <p class="lede">Your personal home for <mark>every book you own, read, or dream of reading</mark>.
          No accounts, no fuss: everything stays on your computer.</p>
          <span class="ornament" aria-hidden="true"></span>
        </div>
      </header>

      <nav class="help-toc panel" aria-label="On this page">
        <strong>Jump to:</strong>
        <a href="#help-start">🚀 Getting started</a>
        <a href="#help-reading">📖 Tracking your reading</a>
        <a href="#help-copies">📚 Copies &amp; lending</a>
        <a href="#help-characters">🎭 Characters</a>
        <a href="#help-quotes">💬 Quotes</a>
        <a href="#help-shelves">🪵 Shelves</a>
        <a href="#help-writing">🖋️ Writing</a>
        <a href="#help-find">🔎 Finding books</a>
        <a href="#help-authors">✍️ Authors</a>
        <a href="#help-budget">💰 Budget</a>
        <a href="#help-stats">📊 Stats</a>
        <a href="#help-metrics">📈 Metrics</a>
        <a href="#help-backup">💾 Backups</a>
        <a href="#help-tips">✨ Handy tricks</a>
      </nav>

      <section class="help-section panel" id="help-start">
        <h2>🚀 Getting started: add your first book</h2>
        <ol class="help-steps">
          <li>In the library, click the <span class="help-btn">＋ Add book</span> button at the top right of the page.</li>
          <li>Got the book nearby? Type the <strong>ISBN</strong> (the number above the barcode) and press
            <span class="help-btn">Look up</span>. ✨ The title, author, cover and more <mark>fill themselves in</mark>.</li>
          <li>No ISBN? No problem. Just type the <strong>title</strong>. It's the only thing you <em>must</em> fill in.</li>
          <li>Set <strong>Ownership</strong> to how you own it (<span class="pill">Physical</span>, <span class="pill">PDF</span>,
            <span class="pill">EPUB</span> or <span class="pill">Online</span>), or
            <span class="pill status-wanted">Wanted</span> if you'd like to get it, then press <span class="help-btn">Save book</span>. 🎉</li>
        </ol>
        <p class="help-callout tip">💡 <strong>Tip:</strong> in the library, tap the <strong>＋</strong> on a cover
          to mark a book you don't own as <mark>Wanted</mark>. Perfect for “I want to buy this one”.</p>
      </section>

      <section class="help-section panel" id="help-reading">
        <h2>📖 Tracking your reading</h2>
        <p>Click any book to open its page. There you can:</p>
        <ul class="help-list">
          <li>📦 Pick its <strong>ownership</strong>: <span class="pill status-wanted">Wanted</span>, or owned as
            <span class="pill">Physical</span>, <span class="pill">PDF</span>, <span class="pill">EPUB</span> or
            <span class="pill">Online</span> (a fanfic you read on the web is an Online book). Each kind you pick adds a copy
            of that kind; unpicking it removes them (it asks first if you'd lose anything).</li>
          <li>🏷️ Owned books also get a <strong>reading status</strong>:
            <span class="pill">To read</span> <span class="pill status-reading">Reading</span>
            <span class="pill status-read">Read</span> <span class="pill status-abandoned">Abandoned</span>.
            Books start with none of these. Click a selected one again to unselect it.
            The <mark>start and finish dates are filled in for you</mark> when you start or finish a book.</li>
          <li>📏 Books with a page count get a <strong>progress bar</strong>: type the pages you've read and press
            <span class="help-btn">Update</span>. Reach the last page and the book is <mark>marked as read</mark>, with sparkles. ✨
            Typing more pages than the book has just counts as finishing it.</li>
          <li>⭐ Give it a <strong>rating</strong> by clicking the stars. Half stars work too: click the left half of a star.</li>
          <li>❤️ Press <span class="help-btn">Add to favorites</span> (or tap the heart on its cover in the library). The <span class="help-btn">Favorites</span> filter shows only those.</li>
          <li>➕ The round button in a cover's top left corner cycles its ownership: plain <strong>＋</strong> (nothing),
            green <strong>＋</strong> (<span class="pill status-wanted">Wanted</span>), green <strong>✓</strong> (<span class="pill">Owned</span>), and round again.</li>
          <li>📝 Write a <strong>review or notes</strong>, then press <span class="help-btn">Save notes</span>.</li>
          <li>✏️ Fix any detail (title, tags, cover…) with <span class="help-btn">Edit</span>.</li>
          <li>🖼️ Covers are <strong>saved on your computer</strong>, so they don't disappear if a website removes them.</li>
        </ul>
      </section>

      <section class="help-section panel" id="help-copies">
        <h2>📚 Copies &amp; lending</h2>
        <p>Sharing a home library? Each book can have <mark>several copies, each with its own owner</mark>:
          your paperback, someone else's EPUB, a fanfic you read online…</p>
        <ul class="help-list">
          <li>➕ On a book's page, press <span class="help-btn">Add copy</span> and choose who owns it,
            the format and where it's kept (“living room shelf”, “Kindle”…).</li>
          <li>🤝 Lent a book to a friend? Edit the copy and fill in <strong>“Lent to”</strong>.
            It gets a <span class="pill lent">Lent</span> badge, so you'll <mark>never forget who has it</mark>.</li>
          <li>↩️ When it comes back, press the <strong>return</strong> arrow next to the copy.</li>
        </ul>
      </section>

      <section class="help-section panel" id="help-characters">
        <h2>🎭 Characters</h2>
        <p>On a book's page, press <span class="help-btn">＋ Add character</span> and type their name. If somebody in
          another book has a similar name, Persephone asks <mark>whether it's the same one</mark>: that way Sherlock Holmes
          is a single character in all his books, and two unrelated Johns stay apart. Click a character to see all their books.</p>
      </section>

      <section class="help-section panel" id="help-quotes">
        <h2>💬 Quotes</h2>
        <p>Found a line worth keeping? On the book's page, press <span class="help-btn">＋ Add quote</span>,
          type (or paste) the passage, its <strong>page</strong> and, if you like, <strong>who said it</strong>:
          a character, the narrator… Quotes are listed <mark>in page order</mark> and are part of your backups.</p>
      </section>

      <section class="help-section panel" id="help-shelves">
        <h2>🪵 Shelves: your physical libraries</h2>
        <ul class="help-list">
          <li>🏗️ Open the <strong>Shelves</strong> tab and press <span class="help-btn">＋ New library</span>.
            Give it a name (“Living room”) and pick <strong>1 to 5 shelves</strong>. You can have up to <mark>10 libraries</mark>.</li>
          <li>📕 Press the <strong>＋</strong> at the end of a shelf and tick the books to put there.
            Only <strong>physical books you own</strong> can go on a shelf, each copy on one shelf at a time.</li>
          <li>🔄 Each book <mark>turns and slides in</mark>, showing its spine: a slice from the middle of its cover,
            or its colors when it has no cover. Thicker books (more pages) get wider spines.</li>
          <li>✋ <strong>Drag</strong> a spine to reorder it or move it to another shelf. Or click it to move it left or right,
            send it to another shelf, open its page, or take it off the shelf.</li>
          <li>🧭 A book's page tells you <strong>where it stands</strong>, under Copies.</li>
        </ul>
      </section>

      <section class="help-section panel" id="help-writing">
        <h2>🖋️ Writing: your own stories</h2>
        <ul class="help-list">
          <li>📄 Open the <strong>Writing</strong> tab and press <span class="help-btn">＋ New story</span>. Everything is
            <mark>saved as you type</mark>.</li>
          <li>🎨 Select some text to make it <strong>bold</strong>, <em>italic</em>, underlined or struck through, or to
            <strong>highlight</strong> it in one of five colors. Press the same button again to take it off.</li>
          <li>📚 <span class="help-btn">Chapter</span> and <span class="help-btn">Heading</span> make titles, and
            <span class="help-btn">Go to…</span> jumps between them. Type <kbd>***</kbd> on its own line and press <kbd>Enter</kbd> for a scene break.</li>
          <li>💬 Select some text and press <span class="help-btn">Comment</span> to leave a <mark>note beside it</mark>.
            With nothing selected, the note is about the whole paragraph.</li>
          <li>#️⃣ Every comment has its own number. Write <kbd>#12</kbd> in another comment to quote it.</li>
          <li>🔗 Type <kbd>@</kbd> to mention an <strong>author, book, character or series</strong> of your library and pick it from the list.
            To see only one kind, type it first: <kbd>@author:</kbd>. If you rename something later, its mentions follow.</li>
          <li>☑️ Tick <strong>It's a TODO</strong> for things you still have to do, and <strong>Done</strong> once you did them.</li>
          <li>👁️ <strong>Show comments</strong> has three positions: <span class="help-btn">None</span> to write in peace,
            <span class="help-btn">Comments (No TODOs)</span> or <span class="help-btn">All</span>.</li>
        </ul>
      </section>

      <section class="help-section panel" id="help-find">
        <h2>🔎 Finding books</h2>
        <ul class="help-list">
          <li>🔤 The <strong>search box</strong> looks through titles, authors, series, publishers and ISBNs.</li>
          <li>🔢 Books are listed with your <strong>favorites first</strong>, then the ones you own, then the rest, each in A–Z order. Pick another order in the menu next to the search box.</li>
          <li>🎛️ Narrow the list by <strong>status</strong>, <strong>favorites</strong>, <strong>owned / wanted / lent out</strong>,
            <strong>owner</strong>, <strong>language</strong> or <strong>tag</strong>.</li>
          <li>↕️ Change the <strong>order</strong>: title, author, rating, year, recently added…</li>
          <li>🖼️ Switch between <span class="help-btn">Covers</span> and <span class="help-btn">List</span> views.</li>
          <li>👤 Click a tag to see <mark>all its books</mark>, or an author's name to open their page.</li>
        </ul>
        <p class="help-callout">🔖 Your filters are part of the page address, so you can <strong>bookmark</strong>
          a search (say, “unread fantasy”) and come back to it any time.</p>
      </section>

      <section class="help-section panel" id="help-authors">
        <h2>✍️ Authors</h2>
        <p>The <strong>Authors</strong> tab lists everyone who wrote one of your books. Search them by name,
          nationality, language or genre.</p>
        <ul class="help-list">
          <li>📄 Open an author to see <mark>all their books</mark>, oldest first, with their details: nationality,
            languages, gender, years and age.</li>
          <li>🖼️ Press <span class="help-btn">Edit author</span> to add a <strong>photo</strong>. It must be
            <strong>square</strong> (same width and height), and is shown in a circle.</li>
          <li>🏷️ Their <strong>genres</strong> come from the tags of their books, so tag your books and they fill in by themselves.</li>
          <li>📖 Every book page has an <strong>About the author</strong> box that takes you to them.</li>
        </ul>
      </section>

      <section class="help-section panel" id="help-budget">
        <h2>💰 Budget: plan your next books</h2>
        <ul class="help-list">
          <li>🛒 Open the <strong>Budget</strong> tab. Pick a book in <strong>Add book to cart</strong>, type its <strong>price</strong>
            and, if you got one, a <strong>discount</strong>. Books you don't own yet are listed first.</li>
          <li>📦 Add the <strong>shipping</strong> for the whole cart below the list. The total adds it all up for you.</li>
          <li>💾 <span class="help-btn">Save cart</span> keeps it in the <strong>Cart history</strong> and puts its books on your wishlist.
            You can <span class="help-btn">Edit</span> a saved cart later.</li>
          <li>✅ <span class="help-btn">Buy</span> marks its books as <mark>owned</mark>. The cart stays in the history so you can see what you spent.</li>
          <li>🗑️ Deleting a saved or bought cart puts its books back on the wishlist.</li>
        </ul>
        <p class="help-callout warn">⚠️ If you add a book you <strong>already own</strong>, Persephone warns you. You can still add it,
          but saving the cart marks it as not owned until you buy it.</p>
      </section>

      <section class="help-section panel" id="help-stats">
        <h2>📊 Stats</h2>
        <p>The <strong>Stats</strong> tab shows your reading life at a glance: how many books you've read,
          <mark>books finished per year</mark>, <mark>pages read per month</mark>, the books you're reading now and how far along
          you are, how you rate them, your top authors and tags, and who owns what.</p>
      </section>

      <section class="help-section panel" id="help-metrics">
        <h2>📈 Metrics</h2>
        <p>The <strong>Metrics</strong> tab is about your <mark>reading habits</mark>: a calendar of the days you read,
          your streak, your pages per week, the days of the week you read most, and how long each book takes you.</p>
        <ul class="help-list">
          <li>📖 It learns from the <strong>pages you save</strong> on each book's page, so save them <mark>on the day you read</mark>.</li>
          <li>⏳ After saving progress on two different days, a book you're reading also shows your pace and <mark>about how many days are left</mark>.</li>
          <li>📅 Give your books a <strong>Started</strong> and a <strong>Finished</strong> date to see how long they took.</li>
          <li>🗂️ Marking a book you read long ago as Read doesn't count as reading today, as long as you <strong>set or clear its Finished date</strong>.</li>
        </ul>
        <p class="help-callout tip">💾 Your reading days are <strong>part of your backups</strong>, so your calendar and streaks come back when you restore one.</p>
      </section>

      <section class="help-section panel" id="help-backup">
        <h2>💾 Backups: keep your library safe</h2>
        <ul class="help-list">
          <li>💾 On the <strong>Backup</strong> tab, press <span class="help-btn">Download everything</span>
            to save <mark>your whole library in one zip</mark>, covers and photos too. Keep it somewhere safe, like a USB drive or cloud folder.</li>
          <li>📤 <span class="help-btn">Download JSON</span> saves your books, author photos, shelves, carts and stories, without the covers, to add them to another library.
            Choose <strong>“Only &lt;name&gt;'s copies”</strong> to give someone just their part of a shared library: your stories, shelves and carts are not in that file.</li>
          <li>📥 To bring in a JSON file, drop it on the <strong>Import</strong> box. Books you already have are updated, nothing is duplicated. A story or a cart is only replaced if the one in the file is newer.</li>
        </ul>
        <p class="help-callout warn">⚠️ <strong>Do this every now and then!</strong> If the computer breaks,
          a recent backup is <mark>the only way to get your library back</mark>.</p>
        <p class="help-callout">🗓️ When it closes, Persephone also saves <strong>the same zip</strong> in the
          <span class="code">backups</span> folder of your library: one a day, the last 14. To go back to a zip, close Persephone and unzip it into
          your library's folder (<span class="code">local</span>), replacing what is there.</p>
        <p class="help-callout">📦 Coming from <strong>Goodreads</strong> or a spreadsheet? Save your books as a
          <strong>CSV file</strong> and drop it on the same <strong>Import</strong> box. On Goodreads it's under
          <em>My Books → Import and export → Export library</em>. Books you already have <mark>keep your changes</mark>.</p>
      </section>

      <section class="help-section panel" id="help-tips">
        <h2>✨ Handy tricks</h2>
        <ul class="help-list">
          <li>⌨️ Press <kbd>/</kbd> to jump straight to the search box.</li>
          <li>⌨️ Press <kbd>N</kbd> to add a new book.</li>
          <li>⌨️ While writing: <kbd>Ctrl</kbd>+<kbd>B</kbd>, <kbd>I</kbd> or <kbd>U</kbd> for bold, italic and underline,
            <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> to highlight, <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>M</kbd> to comment, and <kbd>Ctrl</kbd>+<kbd>Z</kbd> to undo.</li>
          <li>🌙 Prefer dark screens? The <strong>moon button</strong> at the top switches between light and dark.</li>
          <li>🚪 Done for the day? The <strong>door button</strong> next to it is <em>Save and Exit</em>: it stops Persephone and says goodbye. You can then close the tab.</li>
          <li>🏠 Click the <strong>Persephone</strong> logo at any time to go back to your library. That's where the library lives now: there is no separate Library tab.</li>
        </ul>
      </section>

      <p class="help-outro">Happy reading! 📚🌸</p>
    </div>`;
}

// ------------------------------------------------------------------ backup --

async function renderBackup() {
  setNav("data");
  setTitle("Backup");
  view.dataset.view = "data";
  let owners = [];
  try { owners = await api("/owners"); } catch { /* optional */ }
  view.innerHTML = `
    <div class="page-head"><div><h1>Backup</h1><p class="lede">Take your library with you, or bring it back.</p><span class="ornament" aria-hidden="true"></span></div></div>
    <div class="backup-grid">
      <section class="panel">
        <h2>${icon("download")} Full backup</h2>
        <p>Download the whole library in one zip, exactly as it is now: everything you wrote, the covers and the author photos.</p>
        <div><a class="btn btn-primary" href="/api/backup" download>${icon("download")} Download everything</a></div>
        <p class="hint">Keep it somewhere safe, like a USB drive or a cloud folder. To go back to it, close Persephone and unzip it into its library folder (<span class="code">local</span>), replacing what is there. Persephone also saves one there when it closes, one a day, the last 14, in <span class="code">backups</span>.</p>
      </section>
      <section class="panel">
        <h2>${icon("download")} Export</h2>
        <p>Download your data as a JSON file, to add to another library or to share: books, ratings, favorites, notes, tags, characters, copies, reading days and author photos, plus your shelves, your carts, and your stories with their comments.</p>
        <div class="field">
          <label for="export-owner">Copies to include</label>
          <select id="export-owner">
            <option value="">Everybody's copies</option>
            ${owners.map((o) => `<option value="${esc(o.name)}">Only ${esc(o.name)}'s copies</option>`).join("")}
          </select>
        </div>
        <div><a class="btn btn-secondary" id="export-link" href="/api/export" download>${icon("download")} Download JSON</a></div>
        <p class="hint">Covers are not in it. With only one person's copies, it's meant to be given away, so your stories, shelves and carts are left out.</p>
      </section>
      <section class="panel">
        <h2>${icon("upload")} Import</h2>
        <p>Restore a Persephone export (<strong>.json</strong>): matching books are updated with the file's ratings, status, notes and reading days, and new ones are added.</p>
        <p>Or add books from Goodreads or a spreadsheet (<strong>.csv</strong>): books you already have keep your changes and only get their missing details.</p>
        <label class="drop" id="drop">
          <input type="file" id="import-file" accept=".json,.csv,application/json,text/csv" class="visually-hidden">
          <strong>Choose a .json or .csv file</strong> or drop it here
        </label>
        <div class="import-result" aria-live="polite"></div>
        <p class="hint">On Goodreads, go to <em>My Books → Import and export → Export library</em>. In Excel or Google Sheets, save the sheet as CSV, with column names like title, author and ISBN in the first row.</p>
      </section>
      <section class="panel" id="covers-panel">
        <h2>${icon("download")} Covers</h2>
        <p>Covers are saved on this computer, so they keep working when a shop or Open Library removes the image. New and edited books get theirs automatically.</p>
        <p class="covers-status" aria-live="polite">Checking…</p>
        <div><button type="button" class="btn btn-secondary" id="download-covers">${icon("download")} Download missing covers</button></div>
        <p class="hint">The files are kept in <span class="code" id="covers-folder">local/covers</span>; the full backup has them, and the export doesn't.</p>
      </section>
    </div>`;
  refreshCoverStatus();
  $("#download-covers", view).addEventListener("click", downloadCovers);

  const exportLink = $("#export-link", view);
  $("#export-owner", view).addEventListener("change", (e) => {
    exportLink.href = e.target.value ? `/api/export?owner=${encodeURIComponent(e.target.value)}` : "/api/export";
  });
  const drop = $("#drop", view);
  const input = $("#import-file", view);
  input.addEventListener("change", () => {
    if (input.files[0]) importFile(input.files[0]);
    input.value = ""; // so the same file can be chosen again after fixing it
  });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("is-over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("is-over");
    if (e.dataTransfer.files[0]) importFile(e.dataTransfer.files[0]);
  });
}

async function refreshCoverStatus() {
  const box = $(".covers-status", view);
  if (!box) return null;
  try {
    const status = await api("/covers");
    $("#covers-folder", view).textContent = status.folder;
    box.textContent = `${plural(status.saved, "cover")} saved`
      + (status.pending ? `, ${status.pending} still to download` : "")
      + (status.unavailable ? `. ${plural(status.unavailable, "book has", "books have")} no cover online` : "")
      + (status.pending ? "." : ". All done.");
    $("#download-covers", view).disabled = !status.pending;
    return status;
  } catch (error) {
    box.textContent = error.message;
    return null;
  }
}

async function downloadCovers() {
  const button = $("#download-covers", view);
  button.disabled = true;
  $(".covers-status", view).textContent = "Downloading covers…";
  try {
    await api("/covers/download", { method: "POST" });
  } catch (error) {
    toast(error.message, { error: true });
  }
  // The download runs on the server; check back until it stops making progress.
  let last = -1;
  for (let i = 0; i < 60 && view.dataset.view === "data"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const status = await refreshCoverStatus();
    if (!status || !status.pending || status.saved === last) break;
    last = status.saved;
  }
  const status = await refreshCoverStatus();
  if (status) toast(status.pending ? `${plural(status.pending, "cover")} could not be downloaded right now` : "All covers are saved");
}

async function importFile(file) {
  const result = $(".import-result", view);
  result.textContent = `Reading ${file.name}…`;
  const isCsv = /\.csv$/i.test(file.name);
  let payload;
  if (!isCsv) {
    try {
      payload = JSON.parse(await file.text());
    } catch {
      result.innerHTML = `<p class="form-error">${esc(file.name)} is not a valid JSON or CSV file.</p>`;
      return;
    }
  }
  try {
    const s = isCsv
      ? await api("/import/file", { method: "POST", raw: file, query: { name: file.name } })
      : await api("/import", { method: "POST", body: payload });
    result.innerHTML = `<p><strong>${s.created}</strong> added, <strong>${s.updated}</strong> updated, <strong>${s.unchanged}</strong> unchanged.</p>
      ${s.errors.length ? `<p>${plural(s.errors.length, "record")} could not be imported:</p><ul>${s.errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}`;
    toast("Import finished");
  } catch (error) {
    result.innerHTML = `<p class="form-error">${esc(error.message)}</p>`;
  }
}

// ------------------------------------------------------------------- theme --

const THEME_KEY = "persephone-theme";
const schemeMeta = document.querySelector('meta[name="color-scheme"]');

function systemTheme() {
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// The pinned theme ("light" / "dark") or, when nothing is pinned, the system's.
function effectiveTheme() {
  const pinned = schemeMeta.content;
  return pinned === "light" || pinned === "dark" ? pinned : systemTheme();
}

function applyStoredTheme() {
  const stored = storage.get(THEME_KEY);
  schemeMeta.content = stored === "light" || stored === "dark" ? stored : "light dark";
  syncThemeButton();
}

// Switch to the opposite of what is shown. Choosing the system's own scheme
// un-pins, so the app follows the OS again; a pin is only judged when set.
function toggleTheme() {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  if (next === systemTheme()) {
    storage.remove(THEME_KEY);
    schemeMeta.content = "light dark";
  } else {
    storage.set(THEME_KEY, next);
    schemeMeta.content = next;
  }
  syncThemeButton();
}

function syncThemeButton() {
  const button = $("#theme-toggle");
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  button.innerHTML = icon(next === "dark" ? "moon" : "sun");
  button.setAttribute("aria-label", `Switch to ${next} theme`);
  button.title = `Switch to ${next} theme`;
}

// ------------------------------------------------------------ save & exit --

async function saveAndExit() {
  const ok = await confirmDialog(
    "Save and exit Persephone? Everything you changed is already saved. This stops the app.",
    "Save and Exit",
  );
  if (!ok) return;
  // A story is saved a moment after typing: don't stop before that.
  await Promise.all([...state.unsaved.values()].map(saveStory));
  const [lost] = state.unsaved.values();
  if (lost && !(await confirmDialog(`Your last changes to “${lost.title || "Untitled story"}” could not be saved. Exit anyway and lose them?`, "Exit anyway"))) return;
  state.unsaved.clear();
  // Get the logo now: once the server stops, nothing more can be loaded.
  let logo = null;
  try {
    const response = await fetch("/static/favicon.svg");
    if (response.ok) logo = URL.createObjectURL(await response.blob());
  } catch { /* the header's logo is used instead */ }
  try {
    await api("/shutdown", { method: "POST" });
  } catch (error) {
    toast(error.message, { error: true });
    return;
  }
  for (const button of document.querySelectorAll(".topbar button")) button.disabled = true;
  if (toastEl.matches(":popover-open")) toastEl.hidePopover();
  setTitle("Closed");
  document.body.classList.add("is-closed");
  closeStory();
  view.dataset.view = "closed";
  view.innerHTML = `
    <div class="closed">
      ${logo ? `<img class="closed-logo" src="${logo}" alt="Persephone" width="132" height="132">` : ""}
      <h1>See you soon</h1>
      <p>Persephone has stopped and your library is saved. You can close this tab now.</p>
    </div>`;
  if (!logo) {
    const mark = $(".brand-mark").cloneNode(true);
    mark.setAttribute("class", "closed-logo");
    mark.removeAttribute("aria-hidden");
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", "Persephone");
    $(".closed", view).prepend(mark);
  }
}

// ------------------------------------------------------------------ events --

document.addEventListener("click", async (event) => {
  const target = event.target;

  const fav = target.closest("[data-fav]");
  if (fav) { event.preventDefault(); toggleFavorite(fav); return; }

  const own = target.closest("[data-own]");
  if (own) { event.preventDefault(); cycleOwnership(own); return; }

  const ownershipButton = target.closest("[data-set-ownership]");
  if (ownershipButton) {
    chooseOwnership(ownershipButton.dataset.setOwnership);
    return;
  }

  const statusButton = target.closest("[data-set-status]");
  if (statusButton) {
    const chosen = statusButton.dataset.setStatus;
    setStatus(chosen === state.book.status ? null : chosen);
    return;
  }

  if (target.closest("[data-close]")) { closeDialog(target.closest("dialog")); return; }

  const spine = target.closest("[data-spine]");
  if (spine) { openSpineDialog(Number(spine.dataset.spine)); return; }

  const shelve = target.closest("[data-shelve]");
  if (shelve) { openShelveDialog(Number(shelve.dataset.shelve)); return; }

  const editBookcase = target.closest("[data-edit-bookcase]");
  if (editBookcase) { openBookcaseDialog(state.bookcases.find((b) => b.id === Number(editBookcase.dataset.editBookcase))); return; }

  const deleteBookcaseButton = target.closest("[data-delete-bookcase]");
  if (deleteBookcaseButton) { deleteBookcase(Number(deleteBookcaseButton.dataset.deleteBookcase)); return; }

  const editQuote = target.closest("[data-edit-quote]");
  if (editQuote) { openQuoteDialog(quotesFor(state.book)?.find((q) => q.id === Number(editQuote.dataset.editQuote))); return; }

  const deleteQuoteButton = target.closest("[data-delete-quote]");
  if (deleteQuoteButton) { deleteQuote(Number(deleteQuoteButton.dataset.deleteQuote)); return; }

  const editCharacter = target.closest("[data-edit-character]");
  if (editCharacter) { openCharacterDialog(state.book.characters.find((c) => c.id === Number(editCharacter.dataset.editCharacter))); return; }

  const removeCharacterButton = target.closest("[data-remove-character]");
  if (removeCharacterButton) { removeCharacter(Number(removeCharacterButton.dataset.removeCharacter)); return; }

  const editCopy = target.closest("[data-edit-copy]");
  if (editCopy) { openCopyDialog(state.book.copies.find((c) => c.id === Number(editCopy.dataset.editCopy))); return; }

  const returnCopy = target.closest("[data-return-copy]");
  if (returnCopy) {
    try {
      await api(`/copies/${returnCopy.dataset.returnCopy}`, { method: "PATCH", body: { lent_to: null } });
      renderBookDetail(await api(`/books/${state.book.id}`));
      toast("Welcome home, little book");
    } catch (error) { toast(error.message, { error: true }); }
    return;
  }

  const deleteCopy = target.closest("[data-delete-copy]");
  if (deleteCopy) {
    const last = state.book.copies.length === 1;
    const text = last
      ? `Delete the last copy? The book stays in your library, but it won't be owned any more${state.book.status ? " and loses its reading status" : ""}.`
      : "Delete this copy? The book stays in your library.";
    if (!(await confirmDialog(text))) return;
    try {
      await api(`/copies/${deleteCopy.dataset.deleteCopy}`, { method: "DELETE" });
      renderBookDetail(await api(`/books/${state.book.id}`));
      toast("Copy deleted");
    } catch (error) { toast(error.message, { error: true }); }
    return;
  }

  const action = target.closest("[data-action]")?.dataset.action;
  if (action === "add-book") openBookDialog();
  else if (action === "edit-book") openBookDialog(state.book);
  else if (action === "edit-author") openAuthorDialog(state.authorPage.author);
  else if (action === "add-copy") openCopyDialog();
  else if (action === "add-quote") openQuoteDialog();
  else if (action === "add-character") openCharacterDialog();
  else if (action === "edit-character") openCharacterDialog(state.character);
  else if (action === "new-story") newStory();
  else if (action === "delete-story") deleteStory(state.writing);
  else if (action === "new-bookcase") openBookcaseDialog();
  else if (action === "clear-rating") patchBook({ rating: null }, "Rating cleared");
  else if (action === "delete-book") {
    const book = state.book;
    if (!(await confirmDialog(`Delete “${book.title}” and its ${plural(book.copies.length, "copy", "copies")}? This cannot be undone.`))) return;
    try {
      await api(`/books/${book.id}`, { method: "DELETE" });
      toast(`“${book.title}” deleted`);
      state.library = null;
      location.hash = "#/";
    } catch (error) { toast(error.message, { error: true }); }
  }
});

document.addEventListener("change", (event) => {
  const dateInput = event.target.closest("[data-date]");
  if (dateInput) patchBook({ [dateInput.dataset.date]: dateInput.value || null }, "Date saved");
  if (event.target.id === "f-ownership") syncOwnedFields();
  if (event.target.id === "bc-shelves") syncShelvesHint();
  if (event.target.name === "character") syncCharacterFields();
  if (event.target.name === "copy" && event.target.closest("#shelve-list")) syncShelveSubmit();
});

$("#shelve-filter").addEventListener("input", (event) => {
  const words = event.target.value.toLowerCase().split(/\s+/).filter(Boolean);
  for (const option of $$(".shelve-option", shelveForm)) {
    option.hidden = !words.every((w) => option.dataset.filterText.includes(w));
  }
});

document.addEventListener("submit", (event) => {
  if (event.target.id === "progress-form") {
    event.preventDefault();
    saveProgress(event.target);
    return;
  }
  if (event.target.id === "review-form") {
    event.preventDefault();
    patchBook({ review: event.target.elements.review.value.trim() || null }, "Notes saved");
  }
});

// Broken cover images fall back to the generated cover underneath.
document.addEventListener("error", (event) => {
  // Same for author photos and their initials.
  if (event.target instanceof HTMLImageElement && event.target.matches("[data-cover], [data-photo]")) event.target.remove();
}, true);

document.addEventListener("keydown", (event) => {
  const typing = event.target.closest("input, textarea, select, [contenteditable]");
  if (typing || event.metaKey || event.ctrlKey || event.altKey || $("dialog[open]")) return;
  if (event.key === "/") {
    const search = $('input[name="q"]', view);
    if (search) { event.preventDefault(); search.focus(); }
  } else if (event.key === "n") {
    event.preventDefault();
    openBookDialog();
  }
});

$("#isbn-lookup").addEventListener("click", lookupIsbn);
$("#f-isbn").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  if (e.isComposing || e.keyCode === 229) return; // Enter confirming an IME composition
  lookupIsbn();
});
bookForm.addEventListener("submit", submitBook);
copyForm.addEventListener("submit", submitCopy);
quoteForm.addEventListener("submit", submitQuote);
characterForm.addEventListener("submit", submitCharacter);
characterForm.elements.name.addEventListener("input", syncCharacterMatches);
bookcaseForm.addEventListener("submit", submitBookcase);
shelveForm.addEventListener("submit", submitShelve);

$(".skip-link").addEventListener("click", (event) => {
  event.preventDefault(); // the #hash is the router's: following the link would open a missing page
  view.focus();
});
$("#save-exit").addEventListener("click", saveAndExit);
$("#theme-toggle").addEventListener("click", toggleTheme);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncThemeButton);
// Another tab changed the theme (or cleared storage).
window.addEventListener("storage", (e) => { if (e.key === THEME_KEY || e.key === null) applyStoredTheme(); });

// Closing the tab: save right away, and ask to wait if something isn't saved yet.
window.addEventListener("beforeunload", (event) => {
  const composer = state.writing?.composer;
  const halfWritten = composer && composer.area.value !== composer.area.defaultValue && composer.area.value.trim();
  if (!state.unsaved.size && !halfWritten) return;
  for (const w of state.unsaved.values()) saveStory(w);
  event.preventDefault();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) for (const w of state.unsaved.values()) saveStory(w);
});
besideText.addEventListener("change", () => { if (state.writing) layoutComments(state.writing); });

// Fires for back/forward and for links to a new #hash (pushState calls route() itself).
window.addEventListener("popstate", route);

// ------------------------------------------------------------------- start --

(async function start() {
  syncThemeButton();
  try {
    state.config = await api("/config");
  } catch { /* keep the defaults */ }
  route();
})();
