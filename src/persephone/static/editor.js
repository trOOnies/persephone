// The Writing tab's text editor: a contenteditable kept in step with a small model.
//
// The text is a list of blocks, { type, runs }, and a run is a stretch of text with
// the same marks: { text, bold, italic, underline, strike, highlight, comments }. The
// model is what gets saved, so the page never has to trust or store any HTML. Blocks
// are never changed in place: undo keeps old lists, which share the untouched blocks.
//
// Plain typing is left to the browser (so spell checking, IMEs and dictation work) and
// read back from the page. Anything that changes the structure is done on the model.

export const COLORS = { yellow: "Yellow", green: "Green", blue: "Blue", pink: "Pink", purple: "Purple" };

const STYLES = ["bold", "italic", "underline", "strike"];
const STYLE_TAGS = { bold: "strong", italic: "em", underline: "u", strike: "s" };
const READ_TAGS = {
  STRONG: "bold", B: "bold", EM: "italic", I: "italic", U: "underline", INS: "underline",
  S: "strike", STRIKE: "strike", DEL: "strike",
};
const BLOCK_TAGS = { paragraph: "p", heading: "h2", subheading: "h3", quote: "blockquote", break: "div" };
const HISTORY_LIMIT = 500;
const TYPING_PAUSE = 1000; // ms: a longer pause starts a new undo step

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

// ------------------------------------------------------------------- model --

const EMPTY = { type: "paragraph", runs: [] };
const lengths = new WeakMap(); // block -> characters, and block -> words
const wordCounts = new WeakMap();

const textOf = (block) => block.runs.map((run) => run.text).join("");

function lengthOf(block) {
  if (!lengths.has(block)) lengths.set(block, block.runs.reduce((n, run) => n + run.text.length, 0));
  return lengths.get(block);
}

function wordsOf(block) {
  if (!wordCounts.has(block)) wordCounts.set(block, textOf(block).match(/\S+/g)?.length ?? 0);
  return wordCounts.get(block);
}

function makeRun(text, marks = {}) {
  const run = { text };
  for (const style of STYLES) if (marks[style]) run[style] = true;
  if (marks.highlight) run.highlight = marks.highlight;
  if (marks.comments?.length) run.comments = marks.comments;
  return run;
}

function sameMarks(a, b) {
  return STYLES.every((style) => Boolean(a[style]) === Boolean(b[style]))
    && (a.highlight || null) === (b.highlight || null)
    && String(a.comments || "") === String(b.comments || "");
}

function joinRuns(...lists) {
  const out = [];
  for (const run of lists.flat()) {
    if (!run.text) continue;
    const last = out.at(-1);
    if (last && sameMarks(last, run)) out[out.length - 1] = { ...last, text: last.text + run.text };
    else out.push(run);
  }
  return out;
}

function sliceRuns(runs, from, to = Infinity) {
  const out = [];
  let at = 0;
  for (const run of runs) {
    const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
    if (text) out.push({ ...run, text });
    at += run.text.length;
  }
  return out;
}

const samePosition = (a, b) => a.block === b.block && a.offset === b.offset;
const isBefore = (a, b) => a.block < b.block || (a.block === b.block && a.offset < b.offset);
const sameSelection = (a, b) => Boolean(a && b && samePosition(a.anchor, b.anchor) && samePosition(a.focus, b.focus));
const caret = (block, offset) => ({ anchor: { block, offset }, focus: { block, offset } });

function rangeOf({ anchor, focus }) {
  const [start, end] = isBefore(focus, anchor) ? [focus, anchor] : [anchor, focus];
  return { start, end, collapsed: samePosition(start, end) };
}

// ------------------------------------------------------------ page <-> model --

function commentIds(el) {
  return (el.dataset.comments || "").split(" ").filter(Boolean).map(Number);
}

// fromStyle: also read inline styles, for text pasted from other programs.
function marksOf(el, marks, { fromStyle = false } = {}) {
  const next = { ...marks };
  const style = READ_TAGS[el.tagName];
  if (style) next[style] = true;
  if (el.tagName === "MARK") next.highlight = COLORS[el.dataset.color] ? el.dataset.color : "yellow";
  if (el.dataset.comments) next.comments = [...new Set([...(marks.comments || []), ...commentIds(el)])];
  if (fromStyle) {
    const { fontWeight, fontStyle, textDecoration, textDecorationLine } = el.style;
    if (fontWeight) next.bold = fontWeight === "bold" || Number(fontWeight) >= 600;
    if (fontStyle) next.italic = fontStyle !== "normal";
    const line = `${textDecoration} ${textDecorationLine}`;
    if (line.includes("underline")) next.underline = true;
    if (line.includes("line-through")) next.strike = true;
  }
  return next;
}

function readRuns(node, marks = {}, out = []) {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) out.push(makeRun(child.data, marks));
    else if (child.nodeName === "BR") out.push(makeRun("\n", marks));
    else if (child.nodeType === Node.ELEMENT_NODE) readRuns(child, marksOf(child, marks), out);
  }
  return out;
}

function readBlock(el, type) {
  if (type === "break") return { type, runs: [] };
  const runs = readRuns(el);
  // The last line break only gives an empty line its height (see renderBlock).
  if (runs.at(-1)?.text.endsWith("\n")) {
    const last = runs.pop();
    runs.push({ ...last, text: last.text.slice(0, -1) });
  }
  return { type, runs: joinRuns(runs) };
}

function typeOf(el) {
  const type = Object.keys(BLOCK_TAGS).find((key) => BLOCK_TAGS[key].toUpperCase() === el.tagName);
  return type === "break" && !el.classList.contains("scene-break") ? "paragraph" : type || "paragraph";
}

function renderBlock(block, decorate = () => "") {
  const el = document.createElement(BLOCK_TAGS[block.type]);
  if (block.type === "break") {
    el.className = "scene-break";
    el.contentEditable = "false";
    el.append(document.createElement("hr"));
    return el;
  }
  for (const run of block.runs) {
    const nodes = run.text.split("\n").flatMap((line, i) => [...(i ? [document.createElement("br")] : []), ...(line ? [line] : [])]);
    let outer = null;
    const wrap = (tag) => {
      const wrapper = document.createElement(tag);
      wrapper.append(...(outer ? [outer] : nodes));
      outer = wrapper;
      return wrapper;
    };
    for (const style of STYLES) if (run[style]) wrap(STYLE_TAGS[style]);
    if (run.highlight) wrap("mark").dataset.color = run.highlight;
    if (run.comments) {
      const anchor = wrap("span");
      anchor.dataset.comments = run.comments.join(" ");
      anchor.className = decorate(run.comments);
    }
    el.append(...(outer ? [outer] : nodes));
  }
  const text = textOf(block);
  if (!text || text.endsWith("\n")) el.append(document.createElement("br"));
  return el;
}

const nodeLength = (node) => (node.nodeType === Node.TEXT_NODE ? node.length
  : node.nodeName === "BR" ? 1
    : [...node.childNodes].reduce((n, child) => n + nodeLength(child), 0));

// ------------------------------------------------------------- pasted HTML --

const PASTED_BLOCKS = new Set("ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER LI MAIN OL P PRE SECTION TABLE TD TH TR UL".split(" "));
const PASTED_SKIP = new Set("HEAD SCRIPT STYLE TITLE TEMPLATE NOSCRIPT IFRAME OBJECT SVG".split(" "));

function readHtml(html) {
  const { body } = new DOMParser().parseFromString(html, "text/html"); // inert: runs and loads nothing
  const own = body.querySelector("[data-persephone]");
  if (own) return [...own.children].map((el) => readBlock(el, typeOf(el)));

  const blocks = [];
  let runs = [];
  const finish = (type) => {
    let joined = joinRuns(runs);
    runs = [];
    // As on a page, spaces next to a line's edge don't count.
    const text = joined.map((run) => run.text).join("");
    joined = sliceRuns(joined, text.length - text.trimStart().length, text.trimEnd().length);
    if (joined.length) blocks.push({ type, runs: joined });
  };
  const walk = (node, marks, type) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.data.replace(/[\s\u00a0]+/g, " ");
        const glued = text.startsWith(" ") && /\s$/.test(runs.at(-1)?.text ?? "");
        runs.push(makeRun(glued ? text.slice(1) : text, marks));
      } else if (child.nodeType !== Node.ELEMENT_NODE || PASTED_SKIP.has(child.tagName)) continue;
      else if (child.tagName === "BR") runs.push(makeRun("\n", marks));
      else if (child.tagName === "HR") {
        finish(type);
        blocks.push({ type: "break", runs: [] });
      } else {
        const next = marksOf(child, marks, { fromStyle: true });
        if (!PASTED_BLOCKS.has(child.tagName)) { walk(child, next, type); continue; }
        const inner = /^H[12]$/.test(child.tagName) ? "heading"
          : /^H[3-6]$/.test(child.tagName) ? "subheading"
            : child.tagName === "BLOCKQUOTE" ? "quote" : type;
        if (inner.endsWith("heading")) delete next.bold; // they are bold already
        finish(type);
        walk(child, next, inner);
        finish(inner);
      }
    }
  };
  walk(body, {}, "paragraph");
  finish("paragraph");
  return blocks;
}

function readPlain(text) {
  return text.split(/(?:\r\n|\r|\n)+/).filter((line) => line.trim())
    .map((line) => ({ type: "paragraph", runs: [makeRun(line)] }));
}

// ------------------------------------------------------------------ editor --

// decorate(ids): the class of text with those comments. isKnown(id): does it still exist?
export function createEditor(root, { content, onChange, onSelect, onShortcut, decorate = () => "", isKnown = () => true }) {
  let doc = [];
  let selection = null; // the last one inside the text, kept while the focus is elsewhere
  let pending = null; // marks chosen with nothing selected, for what is typed next
  let undoStack = [];
  let redoStack = [];
  let lastStep = null; // { kind, time, selection }: to join keystrokes into one undo step
  let before = null; // the selection before the browser's own change
  let composing = false;

  const render = (block) => renderBlock(block, decorate);

  // --- positions

  function toPosition(node, offset) {
    if (node === root) {
      return offset < doc.length
        ? { block: offset, offset: 0 }
        : { block: doc.length - 1, offset: lengthOf(doc.at(-1)) };
    }
    let top = node;
    while (top.parentNode !== root) top = top.parentNode;
    let count = 0;
    const walk = (current) => {
      if (current === node) {
        count += current.nodeType === Node.TEXT_NODE ? offset
          : [...current.childNodes].slice(0, offset).reduce((n, child) => n + nodeLength(child), 0);
        return true;
      }
      if (current.nodeType === Node.TEXT_NODE || current.nodeName === "BR") {
        count += nodeLength(current);
        return false;
      }
      return [...current.childNodes].some(walk);
    };
    walk(top);
    return { block: [...root.childNodes].indexOf(top), offset: count };
  }

  // A block can shrink under a position (undo, another block type): stay inside.
  function clamp({ block, offset }, blocks = doc) {
    const at = Math.min(Math.max(block, 0), blocks.length - 1);
    return { block: at, offset: Math.min(offset, lengthOf(blocks[at])) };
  }

  function toDom({ block, offset }) {
    const el = root.childNodes[block];
    if (doc[block].type === "break") return [root, block];
    let left = offset;
    let found = null;
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (left <= node.length) found = [node, left];
        left -= node.length;
      } else if (node.nodeName === "BR") {
        if (left === 0) found = [node.parentNode, [...node.parentNode.childNodes].indexOf(node)];
        left -= 1;
      } else [...node.childNodes].some(walk);
      return found !== null;
    };
    walk(el);
    return found || [el, el.childNodes.length];
  }

  function readSelection() {
    const native = document.getSelection();
    if (!native.anchorNode || !root.contains(native.anchorNode) || !root.contains(native.focusNode)) return null;
    return {
      anchor: toPosition(native.anchorNode, native.anchorOffset),
      focus: toPosition(native.focusNode, native.focusOffset),
    };
  }

  function showSelection() {
    if (!selection) return;
    document.getSelection().setBaseAndExtent(...toDom(selection.anchor), ...toDom(selection.focus));
  }

  // The browser reports a new selection a little late: before a command, ask for it.
  function catchUp() {
    const now = document.activeElement === root && !composing ? readSelection() : null;
    if (!now) return;
    const next = { anchor: clamp(now.anchor), focus: clamp(now.focus) };
    if (sameSelection(next, selection)) return;
    selection = next;
    pending = null;
  }

  const currentRange = () => rangeOf(selection || caret(doc.length - 1, lengthOf(doc.at(-1))));

  // --- marks at a place

  function runAt(block, offset) { // the run with the character before offset
    let at = 0;
    return block.runs.find((run) => (at += run.text.length) >= offset && offset > 0) || null;
  }

  // What typing at a place looks like. Bold and the like go on; highlights and comments
  // belong to the text they were put on, so they only grow from the inside.
  function marksAt({ block, offset }) {
    const left = runAt(doc[block], offset);
    const right = runAt(doc[block], offset + 1);
    const marks = { ...(left || right) };
    marks.highlight = left?.highlight === right?.highlight ? left?.highlight : null;
    marks.comments = (left?.comments || []).filter((id) => right?.comments?.includes(id));
    return marks;
  }

  // --- changes

  function patch(next) {
    let start = 0;
    while (start < doc.length && start < next.length && doc[start] === next[start]) start++;
    let end = 0;
    while (end < doc.length - start && end < next.length - start && doc.at(-1 - end) === next.at(-1 - end)) end++;
    const old = [...root.childNodes].slice(start, doc.length - end);
    const after = root.childNodes[doc.length - end] || null;
    for (const node of old) node.remove();
    for (const block of next.slice(start, next.length - end)) root.insertBefore(render(block), after);
    doc = next;
  }

  function remember(kind, from) {
    const now = performance.now();
    const joins = kind && lastStep?.kind === kind && now - lastStep.time < TYPING_PAUSE
      && sameSelection(lastStep.selection, from);
    if (!joins) {
      undoStack.push({ doc, selection: from });
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    }
    redoStack = [];
    lastStep = kind ? { kind, time: now } : null;
  }

  function changed() {
    if (lastStep) lastStep.selection = selection;
    root.toggleAttribute("data-empty", doc.length === 1 && doc[0].type === "paragraph" && !doc[0].runs.length);
    onChange?.();
    report();
  }

  // Change the model, then the page.
  function commit(next, nextSelection, { kind = null } = {}) {
    remember(kind, selection);
    pending = null;
    patch(next);
    selection = { anchor: clamp(nextSelection.anchor), focus: clamp(nextSelection.focus) };
    root.focus({ preventScroll: true });
    showSelection();
    changed();
    revealCaret();
  }

  // The browser already changed the page: read it into the model.
  function readBack(kind) {
    const nodes = [...root.childNodes];
    const now = readSelection();
    const touched = new Set([before?.focus.block, now?.focus.block]);
    let next;
    if (nodes.length === doc.length && nodes.every((node, i) => node.nodeName === BLOCK_TAGS[doc[i].type].toUpperCase())) {
      next = doc.slice();
      for (const at of touched) {
        if (!nodes[at]) continue;
        const block = readBlock(nodes[at], doc[at].type);
        const same = block.runs.length === doc[at].runs.length
          && block.runs.every((run, i) => run.text === doc[at].runs[i].text && sameMarks(run, doc[at].runs[i]));
        if (!same) next[at] = block;
      }
    } else {
      // The browser made or removed a block by itself.
      next = nodes.map((node) => (node.nodeType === Node.ELEMENT_NODE
        ? readBlock(node, typeOf(node))
        : { type: "paragraph", runs: joinRuns([makeRun(node.data || "")]) }));
      if (!next.length) next = [EMPTY];
    }
    const textChanged = next.length !== doc.length || next.some((block, i) => block !== doc[i]);
    if (textChanged) remember(kind, before || selection);
    // Undo whatever else it did, like leaving styles behind.
    let repaired = false;
    next.forEach((block, i) => {
      if (block === doc[i] && !touched.has(i)) return;
      const clean = render(block);
      nodes[i]?.normalize();
      if (nodes[i]?.isEqualNode(clean)) return;
      if (nodes[i]) nodes[i].replaceWith(clean);
      else root.append(clean);
      repaired = true;
    });
    doc = next;
    if (now) selection = { anchor: clamp(now.anchor), focus: clamp(now.focus) };
    if (repaired) showSelection();
    pending = null;
    before = null;
    if (textChanged) changed();
  }

  function cut(blocks, { start, end }) { // the blocks without a range
    const first = blocks[start.block];
    const last = blocks[end.block];
    const head = sliceRuns(first.runs, 0, start.offset);
    const tail = sliceRuns(last.runs, end.offset);
    let { type } = head.length || !tail.length ? first : last;
    if (type === "break") type = "paragraph";
    const joined = { type, runs: joinRuns(head, tail) };
    return blocks.toSpliced(start.block, end.block - start.block + 1, joined);
  }

  function deleteRange(range, kind) {
    commit(cut(doc, range), caret(range.start.block, range.start.offset), { kind });
  }

  function insertText(range, text, marks = pending || marksAt(range.start), kind = "type") {
    const kept = pending; // chosen marks last until the caret moves
    const { block, offset } = range.start;
    if (doc[block].type === "break" && range.collapsed) {
      commit(doc.toSpliced(block + 1, 0, { type: "paragraph", runs: [makeRun(text, marks)] }), caret(block + 1, text.length), { kind });
      return;
    }
    const base = range.collapsed ? doc : cut(doc, range);
    const { type, runs } = base[block];
    const next = { type, runs: joinRuns(sliceRuns(runs, 0, offset), [makeRun(text, marks)], sliceRuns(runs, offset)) };
    commit(base.with(block, next), caret(block, offset + text.length), { kind });
    choose(kept);
  }

  function insertBlocks(range, blocks) {
    if (!blocks.length) return;
    const base = range.collapsed ? doc : cut(doc, range);
    const present = new Set(base.flatMap((block) => block.runs.flatMap((run) => run.comments || [])));
    // Moved text takes its comments along; a second copy does not.
    const added = blocks.map(({ type, runs }) => ({
      type,
      runs: joinRuns(runs.map((run) => makeRun(run.text, {
        ...run, comments: (run.comments || []).filter((id) => isKnown(id) && !present.has(id)),
      }))),
    }));
    const { block, offset } = range.start;
    const { type, runs } = base[block];
    const head = sliceRuns(runs, 0, offset);
    const tail = sliceRuns(runs, offset);
    const [first] = added;
    if (added.length === 1 && first.type !== "break" && type !== "break") {
      const only = { type: head.length || tail.length || first.type === "paragraph" ? type : first.type, runs: joinRuns(head, first.runs, tail) };
      commit(base.with(block, only), caret(block, offset + lengthOf(first)));
      return;
    }
    const middle = added.slice();
    if (type === "break") middle.unshift(base[block]);
    else if (head.length && first.type !== "break") middle[0] = { type, runs: joinRuns(head, first.runs) };
    else if (head.length) middle.unshift({ type, runs: head });
    const last = middle.at(-1);
    let end = { block: block + middle.length - 1, offset: lengthOf(last) };
    if (last.type === "break") {
      middle.push({ type: "paragraph", runs: tail });
      end = { block: end.block + 1, offset: 0 };
    } else middle[middle.length - 1] = { type: last.type, runs: joinRuns(last.runs, tail) };
    commit(base.toSpliced(block, 1, ...middle), { anchor: end, focus: end });
  }

  function splitBlock(range) {
    const base = range.collapsed ? doc : cut(doc, range);
    const kept = pending;
    const { block, offset } = range.start;
    const { type, runs } = base[block];
    if (type === "break") {
      commit(base.toSpliced(block + 1, 0, EMPTY), caret(block + 1, 0));
      return;
    }
    const head = { type, runs: sliceRuns(runs, 0, offset) };
    const tail = { type, runs: sliceRuns(runs, offset) };
    const text = textOf(head).trim();
    if (type === "paragraph" && !tail.runs.length && /^(\*{3}|\* \* \*|-{3}|⁂)$/.test(text)) {
      commit(base.toSpliced(block, 1, { type: "break", runs: [] }, EMPTY), caret(block + 1, 0));
      return;
    }
    if (type !== "paragraph" && !runs.length) { // Enter on an empty line leaves a quote or a heading
      commit(base.with(block, EMPTY), caret(block, 0));
      return;
    }
    if (type === "heading" || type === "subheading") {
      if (!tail.runs.length) tail.type = "paragraph";
      else if (!head.runs.length) head.type = "paragraph";
    }
    commit(base.toSpliced(block, 1, head, tail), caret(block + 1, 0));
    choose(kept);
  }

  // Backspace at the start of a block, or Delete at the end of the one before.
  function joinWithPrevious(block) {
    if (block >= doc.length) return;
    if (block === 0) {
      if (doc[0].type !== "paragraph") commit(doc.with(0, { ...doc[0], type: "paragraph" }), caret(0, 0));
      return;
    }
    if (doc[block].type === "break") { // deleting forward into a scene break
      commit(doc.toSpliced(block, 1), caret(block - 1, lengthOf(doc[block - 1])));
    } else if (doc[block - 1].type === "break") {
      commit(doc.toSpliced(block - 1, 1), caret(block - 1, 0));
    } else {
      const offset = lengthOf(doc[block - 1]);
      deleteRange({ start: { block: block - 1, offset }, end: { block, offset: 0 } });
    }
  }

  // --- formatting

  function blocksIn({ start, end, collapsed }) {
    // A selection that ends at the start of a block doesn't reach into it.
    const last = !collapsed && end.offset === 0 && end.block > start.block ? end.block - 1 : end.block;
    return { from: start.block, to: last };
  }

  function mapRange(range, change) { // change(run) for the text of a range
    return doc.map((block, i) => {
      if (i < range.start.block || i > range.end.block) return block;
      const from = i === range.start.block ? range.start.offset : 0;
      const to = i === range.end.block ? range.end.offset : Infinity;
      const inside = sliceRuns(block.runs, from, to);
      if (!inside.length) return block;
      return { ...block, runs: joinRuns(sliceRuns(block.runs, 0, from), inside.map(change), sliceRuns(block.runs, to)) };
    });
  }

  function runsIn(range) {
    return doc.slice(range.start.block, range.end.block + 1).flatMap((block, i, all) => sliceRuns(
      block.runs,
      i === 0 ? range.start.offset : 0,
      i === all.length - 1 ? range.end.offset : Infinity,
    ));
  }

  function choose(marks) {
    if (!marks) return;
    pending = marks;
    report();
  }

  function setMark(name, value) {
    const range = currentRange();
    if (range.collapsed) {
      root.focus({ preventScroll: true });
      choose({ ...(pending || marksAt(range.start)), [name]: value });
      return;
    }
    commit(mapRange(range, (run) => makeRun(run.text, { ...run, [name]: value })), selection);
  }

  function setType(type) {
    const { from, to } = blocksIn(currentRange());
    const picked = doc.slice(from, to + 1).filter((block) => block.type !== "break");
    const target = picked.every((block) => block.type === type) ? "paragraph" : type;
    commit(doc.map((block, i) => (i < from || i > to || block.type === "break" || block.type === target
      ? block : { ...block, type: target })), selection || caret(from, 0));
  }

  function insertBreak() {
    const range = currentRange();
    const base = range.collapsed ? doc : cut(doc, range);
    const { block, offset } = range.start;
    const { type, runs } = base[block];
    const head = sliceRuns(runs, 0, offset);
    const next = [
      ...(type === "break" ? [base[block]] : head.length ? [{ type, runs: head }] : []),
      { type: "break", runs: [] },
      { type: type === "break" ? "paragraph" : type, runs: sliceRuns(runs, offset) },
    ];
    commit(base.toSpliced(block, 1, ...next), caret(block + next.length - 1, 0));
  }

  function travel(from, to) {
    const step = from.pop();
    if (!step) return;
    to.push({ doc, selection });
    patch(step.doc);
    lastStep = null;
    pending = null;
    selection = step.selection && { anchor: clamp(step.selection.anchor), focus: clamp(step.selection.focus) };
    root.focus({ preventScroll: true });
    showSelection();
    changed();
    revealCaret();
  }

  const undo = () => travel(undoStack, redoStack);
  const redo = () => travel(redoStack, undoStack);

  // --- comments: they mark text without being part of the undo history

  function rewrite(change) {
    const done = new Map(); // shared blocks stay shared
    const once = (block) => {
      if (!done.has(block)) done.set(block, change(block));
      return done.get(block);
    };
    const next = doc.map(once);
    for (const step of [...undoStack, ...redoStack]) step.doc = step.doc.map(once);
    const focused = root.contains(document.activeElement);
    patch(next);
    if (focused) showSelection();
    onChange?.();
  }

  function mapComments(change) {
    rewrite((block) => {
      if (!block.runs.some((run) => run.comments)) return block;
      const runs = block.runs.map((run) => (run.comments ? makeRun(run.text, { ...run, comments: change(run.comments) }) : run));
      return runs.every((run, i) => sameMarks(run, block.runs[i])) ? block : { ...block, runs: joinRuns(runs) };
    });
  }

  function addAnchor(id) {
    if (!selection) return false;
    let range = currentRange();
    if (range.collapsed) { // nothing selected: the whole paragraph
      const { block } = range.start;
      range = { start: { block, offset: 0 }, end: { block, offset: lengthOf(doc[block]) } };
    }
    if (!runsIn(range).length) return false;
    const next = mapRange(range, (run) => makeRun(run.text, { ...run, comments: [...(run.comments || []), id] }));
    const changes = new Map(doc.map((block, i) => [block, next[i]]));
    rewrite((block) => changes.get(block) || block);
    return true;
  }

  // --- what the toolbar shows

  function report() {
    if (!onSelect) return;
    const range = currentRange();
    const runs = range.collapsed ? [pending || marksAt(range.start)] : runsIn(range);
    const { from, to } = blocksIn(range);
    const types = new Set(doc.slice(from, to + 1).map((block) => block.type));
    const colors = new Set(runs.map((run) => run.highlight || null));
    onSelect({
      ...Object.fromEntries(STYLES.map((style) => [style, runs.length > 0 && runs.every((run) => run[style])])),
      highlight: colors.size === 1 ? [...colors][0] : null,
      type: types.size === 1 ? [...types][0] : null,
      hasText: !range.collapsed && runs.length > 0,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
    });
  }

  function revealCaret() {
    const native = document.getSelection();
    if (!native.rangeCount) return;
    const range = native.getRangeAt(0);
    let box = range.getClientRects()[0];
    if (!box) box = (range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentNode : range.startContainer).getBoundingClientRect();
    const top = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0; // under the bars
    if (box.top < top) window.scrollBy(0, box.top - top);
    else if (box.bottom > innerHeight) window.scrollBy(0, box.bottom - innerHeight + 60);
  }

  // --- events

  function eventRange(event) {
    const [target] = event.getTargetRanges();
    if (!target || !root.contains(target.startContainer) || !root.contains(target.endContainer)) return currentRange();
    return rangeOf({
      anchor: clamp(toPosition(target.startContainer, target.startOffset)),
      focus: clamp(toPosition(target.endContainer, target.endOffset)),
    });
  }

  function beforeInput(event) {
    if (composing || event.isComposing || event.inputType === "insertCompositionText") return;
    before = readSelection();
    if (before) selection = { anchor: clamp(before.anchor), focus: clamp(before.focus) };
    const { inputType } = event;
    const range = eventRange(event);
    const oneBlock = range.start.block === range.end.block && doc[range.start.block].type !== "break";

    if (inputType === "insertText" || inputType === "insertReplacementText") {
      const text = event.data ?? event.dataTransfer?.getData("text/plain") ?? "";
      // The browser would carry on the marks of the text on the left.
      const natural = doc[range.start.block].runs.length && (runAt(doc[range.start.block], range.start.offset) || doc[range.start.block].runs[0]);
      if (oneBlock && !pending && (!natural || !range.collapsed || sameMarks(natural, marksAt(range.start)))) return;
      event.preventDefault();
      insertText(range, text);
      return;
    }
    if (inputType.startsWith("delete")) {
      const at = currentRange();
      const { block, offset } = at.start;
      const backward = /Backward$/.test(inputType);
      const forward = /Forward$/.test(inputType);
      if (at.collapsed && backward && offset === 0) {
        event.preventDefault();
        joinWithPrevious(block);
      } else if (at.collapsed && forward && offset === lengthOf(doc[block])) {
        event.preventDefault();
        joinWithPrevious(block + 1);
      } else if (!oneBlock) {
        event.preventDefault();
        deleteRange(range);
      }
      return; // the rest happens inside a block: the browser knows words and lines best
    }
    event.preventDefault();
    if (inputType === "insertParagraph") splitBlock(range);
    else if (inputType === "insertLineBreak") insertText(range, "\n");
    else if (inputType === "historyUndo") undo();
    else if (inputType === "historyRedo") redo();
    else if (inputType === "formatBold") toggle("bold");
    else if (inputType === "formatItalic") toggle("italic");
    else if (inputType === "formatUnderline") toggle("underline");
    else if (inputType === "formatStrikeThrough") toggle("strike");
  }

  function toggle(style) {
    const range = currentRange();
    const runs = range.collapsed ? [pending || marksAt(range.start)] : runsIn(range);
    setMark(style, !runs.every((run) => run[style]));
  }

  function keyDown(event) {
    const mod = isMac ? event.metaKey : event.ctrlKey;
    if (!mod || event.isComposing || event.getModifierState("AltGraph")) return;
    const key = event.altKey ? event.code.replace("Key", "").toLowerCase() : event.key.toLowerCase();
    const action = event.altKey ? { m: () => onShortcut?.("comment") }[key]
      : event.shiftKey ? { z: redo, x: () => toggle("strike"), h: () => onShortcut?.("highlight") }[key]
        : { z: undo, y: redo, b: () => toggle("bold"), i: () => toggle("italic"), u: () => toggle("underline") }[key];
    if (!action) return;
    event.preventDefault();
    catchUp();
    action();
  }

  function copy(event) {
    catchUp();
    const range = currentRange();
    if (range.collapsed) return;
    event.preventDefault();
    const blocks = doc.slice(range.start.block, range.end.block + 1).map((block, i, all) => ({
      type: block.type,
      runs: sliceRuns(block.runs, i === 0 ? range.start.offset : 0, i === all.length - 1 ? range.end.offset : Infinity),
    }));
    const wrapper = document.createElement("div");
    wrapper.dataset.persephone = "";
    wrapper.append(...blocks.map((block) => renderBlock(block)));
    event.clipboardData.setData("text/html", wrapper.outerHTML);
    event.clipboardData.setData("text/plain", blocks.map((block) => (block.type === "break" ? "***" : textOf(block))).join("\n\n"));
    if (event.type === "cut") deleteRange(range);
  }

  function insertData(data, range) {
    const html = data.getData("text/html");
    const blocks = html ? readHtml(html) : [];
    insertBlocks(range, blocks.length ? blocks : readPlain(data.getData("text/plain")));
  }

  const listeners = new AbortController();
  const on = (target, type, listener) => target.addEventListener(type, listener, { signal: listeners.signal });

  on(root, "beforeinput", beforeInput);
  on(root, "input", (event) => {
    if (composing || event.isComposing) return;
    readBack(event.inputType?.startsWith("delete") ? "delete" : "type");
  });
  on(root, "keydown", keyDown);
  on(root, "copy", copy);
  on(root, "cut", copy);
  on(root, "paste", (event) => {
    event.preventDefault();
    catchUp();
    insertData(event.clipboardData, currentRange());
  });
  on(root, "dragstart", (event) => event.preventDefault());
  on(root, "drop", (event) => {
    event.preventDefault(); // a dropped file would replace the page
    const point = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    const old = point ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
    const [node, offset] = point ? [point.offsetNode, point.offset] : old ? [old.startContainer, old.startOffset] : [];
    if (!node || !root.contains(node)) return;
    const at = clamp(toPosition(node, offset));
    insertData(event.dataTransfer, { start: at, end: at, collapsed: true });
  });
  on(root, "compositionstart", () => {
    const range = currentRange();
    if (range.start.block !== range.end.block) deleteRange(range);
    before = selection;
    composing = true;
  });
  on(root, "compositionend", () => {
    composing = false;
    readBack("type");
  });
  on(document, "selectionchange", () => {
    if (composing) return;
    const known = selection;
    if (root.childNodes.length === doc.length) catchUp();
    if (selection !== known) report();
  });

  // --- start

  const loaded = content.map(({ type, runs }) => ({ type, runs: joinRuns(runs.map((run) => makeRun(run.text, run))) }));
  if (loaded.at(-1)?.type === "break") loaded.push(EMPTY); // somewhere to go on writing
  if (!loaded.length) loaded.push(EMPTY);
  root.contentEditable = "true";
  root.replaceChildren();
  patch(loaded);
  root.toggleAttribute("data-empty", doc.length === 1 && doc[0].type === "paragraph" && !doc[0].runs.length);
  report();

  const command = (action) => (...args) => { catchUp(); return action(...args); };

  return {
    toggle: command(toggle),
    toggleHighlight: command((color) => {
      const range = currentRange();
      const runs = range.collapsed ? [pending || marksAt(range.start)] : runsIn(range);
      setMark("highlight", runs.every((run) => run.highlight === color) ? null : color);
    }),
    clearFormatting: command(() => {
      const range = currentRange();
      if (range.collapsed) { root.focus({ preventScroll: true }); choose({}); return; }
      commit(mapRange(range, (run) => makeRun(run.text, { comments: run.comments })), selection);
    }),
    setType: command(setType),
    insertBreak: command(insertBreak),
    undo,
    redo,
    addAnchor: command(addAnchor),
    // The comment being written marks its text as 0 until it has an id.
    renameAnchor: (from, to) => mapComments((ids) => ids.map((id) => (id === from ? to : id))),
    copyAnchor: (from, to) => mapComments((ids) => (ids.includes(from) ? [...ids, to] : ids)),
    removeAnchor: (id) => mapComments((ids) => ids.filter((other) => other !== id)),
    anchor: (id) => root.querySelector(`[data-comments~="${id}"]`),
    // Comments were hidden, shown or done: their text looks different.
    redecorate() {
      for (const el of root.querySelectorAll("[data-comments]")) el.className = decorate(commentIds(el));
    },
    content: () => doc.map((block) => ({
      type: block.type,
      runs: block.runs.map((run) => (run.comments ? { ...run, comments: run.comments.filter((id) => id > 0) } : run)),
    })),
    words: () => doc.reduce((n, block) => n + wordsOf(block), 0),
    headings: () => doc.flatMap((block, i) => (["heading", "subheading"].includes(block.type) && lengthOf(block)
      ? [{ block: i, type: block.type, text: textOf(block) }] : [])),
    goTo(block) {
      selection = caret(block, 0);
      root.childNodes[block].scrollIntoView({ block: "start" });
      root.focus({ preventScroll: true });
      showSelection();
    },
    destroy: () => listeners.abort(),
  };
}
