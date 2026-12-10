import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, Scrollbar, v_virtual_list, TextView, Editor, EditorState, VirtualListScrollHandle, ScrollHandle } from "gpui-base";
import { languageOf, tokenize, syntaxColors } from "./syntax.js";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, watchFolder, theme, settings, window, agents, hc, shared, setShared, notify, appHome } from "herdr";

// Herdr on Windows keeps its mods outside the WSL environment used by exec().
async function shellAppHome() {
  const path = appHome();
  if (!/^[a-z]:[\\/]/i.test(path)) return path;
  const result = await exec("wslpath", ["-u", path]);
  if (result.code !== 0 || !result.stdout.trim()) {
    throw new Error(result.stderr.trim() || "Cannot locate the Herdr app folder from WSL");
  }
  return result.stdout.trim();
}

const PAGE = 1000;
const FOLD_AT = 20; // a directory with more changed files directly in it starts folded
const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?)$/i;
const PREVIEW = "data/changes-review/preview";
// Files with a second view beside the diff: rendered Markdown, or the SVG drawn as an image.
const viewKind = (path) => /\.(md|markdown)$/i.test(path ?? "") ? "markdown" : /\.svg$/i.test(path ?? "") ? "svg" : null;

// An SVG's drawn size from its root element: width/height in px, else the viewBox.
function svgSize(text) {
  const tag = /<svg\b[^>]*>/i.exec(text ?? "")?.[0] ?? "";
  const attr = (name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
  const px = (v) => { const m = /^\s*([\d.]+)\s*(px)?\s*$/.exec(v ?? ""); return m && Number(m[1]) > 0 ? Number(m[1]) : null; };
  let w = px(attr("width")), h = px(attr("height"));
  const box = (attr("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box[2] > 0 && box[3] > 0) {
    if (!w && !h) { w = box[2]; h = box[3]; }
    else if (!w) w = h * box[2] / box[3];
    else if (!h) h = w * box[3] / box[2];
  }
  return w && h ? { w: Math.round(w), h: Math.round(h) } : { w: 0, h: 0 };
}

// Review comments, kept per repository root so they survive switching spaces and restarts.
const COMMENTS = "changes-review.comments";
const commentsFor = (root) => (root && (shared(COMMENTS) ?? {})[root]) || [];
function setCommentsFor(root, list) {
  const all = { ...(shared(COMMENTS) ?? {}) };
  if (list.length) all[root] = list; else delete all[root];
  setShared(COMMENTS, all);
}
const sameLine = (c, path, row) => c.path === path && c.kind === row.kind && c.number === row.number;

// The agent the comments go to: the focused one, else the latest active in this tab, else in this space.
function targetAgent() {
  const f = focused(), space = spaces().find((s) => s.active), list = agents();
  const latest = (xs) => xs.reduce((a, b) => (!a || b.seq > a.seq ? b : a), null);
  return list.find((a) => a.focused)
    ?? latest(list.filter((a) => a.tab === f?.tab))
    ?? latest(list.filter((a) => a.space === space?.id));
}

function reviewMessage(root, comments) {
  const lines = [`Review comments on the uncommitted diff in ${root}:`, ""];
  for (const c of comments) {
    const where = c.kind === "-" ? `${c.path} (removed, old line ${c.number})` : `${c.path}:${c.number}`;
    lines.push(`- ${where}`, `  > ${c.text.trim()}`, `  ${c.note}`, "");
  }
  return lines.join("\n").trimEnd();
}

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The diff shows code exactly as written: DejaVu Sans Mono (a system font) has no
// programming ligatures, so "==", "=>" or "!=" never turn into symbols.
const DIFF_FONT = "DejaVu Sans Mono";

// Every case-insensitive occurrence of needle in text, as [start, end) offsets.
function findAll(text, needle, limit) {
  const hay = text.toLowerCase(), out = [];
  for (let at = hay.indexOf(needle); at >= 0 && out.length < limit; at = hay.indexOf(needle, at + needle.length)) out.push([at, at + needle.length]);
  return out;
}

// Markdown split at its headings (outside code fences): each part is drawn as its own view,
// so a search can scroll its match's part on screen. Lists and tables never span a heading.
function mdSections(text) {
  const parts = [];
  let start = 0, fence = false, at = 0;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    else if (!fence && at > start && /^#{1,6}\s/.test(line)) { parts.push({ start, text: text.slice(start, at) }); start = at; }
    at += line.length + 1;
  }
  parts.push({ start, text: text.slice(start) });
  return parts;
}

// Languages the read-only editor knows under another name (as in the files mod).
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
// Width of the copy icon's column at the start of each diff line; clicks left of it copy the line.
const LEAD = 20;

// The diff was laid out for 11px text: 20px rows, 7px characters.
const rowHeight = size => Math.ceil(size * 1.8), charWidth = size => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " ", raw: line.slice(1) };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " ", raw: line.slice(1) };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " ", raw: line.slice(1) }; }
    return { kind: "", text: line };
  });
}

// Lines revealed per click on a hidden-lines bar, and the width of each of its click zones.
const STEP = 20, ZONE_W = 96;

// The click zones of a hidden-lines bar: toward the hunk above (down), the hunk below (up), or all of it.
function gapZones(row) {
  if (row.hidden <= STEP) return [{ zone: "all", label: `Show ${row.hidden} line${row.hidden === 1 ? "" : "s"}` }];
  return [
    ...(row.down ? [{ zone: "down", label: `↓ ${STEP} more` }] : []),
    ...(row.up ? [{ zone: "up", label: `↑ ${STEP} more` }] : []),
    { zone: "all", label: `All ${row.hidden} lines` },
  ];
}

// The diff's rows with the file's unchanged lines between hunks folded into hidden-lines bars,
// as on Bitbucket: the context outside the hunks is the same before and after, so it comes from
// the file as it is now. expanded holds, per bar, how many lines are shown from its top and bottom.
function buildRows(lines, fileLines, path, expanded) {
  const base = diffRows(lines);
  if (!fileLines || !base.some((row) => row.kind === "@")) return base;
  const out = [];
  const context = (from, to) => {
    for (let n = from; n <= to; n++) { const raw = fileLines[n - 1] ?? ""; out.push({ kind: " ", number: n, text: untab(raw) || " ", raw }); }
  };
  // Hidden new-file lines from..to, in place of the hunk header that follows them (if any).
  const gap = (from, to, key, header, up, down) => {
    const total = to - from + 1;
    if (total <= 0) { if (header) out.push({ kind: "@", text: header }); return; }
    const st = expanded.get(key) ?? { top: 0, bottom: 0 };
    const top = Math.min(st.top, total), bottom = Math.min(st.bottom, total - top), hidden = total - top - bottom;
    context(from, from + top - 1);
    if (hidden > 0) out.push({ kind: "gap", key, hidden, header, up, down, text: header ?? "" });
    context(to - bottom + 1, to);
  };
  let prevEnd = 0, first = true;
  for (const row of base) {
    const m = row.kind === "@" && /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))?/.exec(row.text);
    if (m) {
      const start = +m[1], len = m[2] === undefined ? 1 : +m[2];
      gap(prevEnd + 1, len > 0 ? start - 1 : start, `${path}|${start}`, row.text, true, !first);
      prevEnd = len > 0 ? start + len - 1 : start; first = false;
      continue;
    }
    out.push(row);
  }
  gap(prevEnd + 1, fileLines.length, `${path}|end`, null, false, true);
  return out;
}

export default class Changes extends View {
  init(_props, cx) {
    this.files = []; this.rows = []; this.longest = 0; this.gutterChars = 4; this.message = ""; this.handle = cx.focus_handle();
    this.input = TextareaState.new({ placeholder: "Commit message" });
    this.input.set_auto_grow(1, 8);
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.selected = null; this.folded = new Map(); this.mode = "diff"; this.rendered = null; this.expanded = new Map();
    this.noteInput = InputState.new({ placeholder: "Comment on this line (Enter adds)" });
    this.noteInput.on("submit", (_e, cx) => this.addComment(cx));
    this.noteInput.on("focus", (_e, cx) => { this.typingNote = true; cx.notify(); });
    this.noteInput.on("blur", (_e, cx) => { this.typingNote = false; cx.notify(); });
    // Find in the open file (Ctrl+F): the diff's lines, or the rendered Markdown.
    this.searchOpen = false; this.query = ""; this.matchIndex = 0;
    this.searchInput = InputState.new({ placeholder: "Find in file" });
    this.searchInput.on("change", (_e, cx) => { this.query = this.searchInput.value(); this.matchIndex = 0; this.revealMatch(); cx.notify(); });
    this.searchInput.on("submit", (_e, cx) => this.searchKey(1, cx));
    this.searchInput.on("focus", (_e, cx) => { this.searchFocused = true; cx.notify(); });
    this.searchInput.on("blur", (_e, cx) => { this.searchFocused = false; cx.notify(); });
    this.diffScroll = VirtualListScrollHandle.new(); this.mdScroll = ScrollHandle.new();
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    this.pollGitMessage(cx);
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading || this.busy) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && key() === context.key;
  }

  // The list stops at a page of files; each click on "Show N more" adds a page and rescans.
  showMore(cx) {
    this.limit = (this.limit ?? PAGE) + PAGE;
    this.refresh(cx, true);
    cx.notify();
  }

  refresh(cx, force = false) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0 }; this.root = null; this.files = []; this.open = null;
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.closed = false; this.limited = false; this.total = 0; this.untracked = 0; this.limit = PAGE;
      this.loading = false; this.selected = null; this.mode = "diff"; this.rendered = null; this.expanded = new Map(); this.folded = new Map();
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading || this.busy) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.setLines([]); this.open = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        this.watch(root, context, cx);
        const gitMessage = await readTextFile(`${root}/.gitmessage`, { on }).catch(() => null);
        if (!this.current(context)) return;
        this.syncGitMessage(context, gitMessage);
        const scan = await repoStatus(root, on, request, cx, () => this.context === context);
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        // A failed scan still answers the edit that asked for it: retrying at once would spin.
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw new Error(status.stderr);
        if (request.urgent && request.after > started) context.catchUp = true;
        const entries = status.stdout.split("\0").filter(Boolean), shown = entries.slice(0, this.limit ?? PAGE);
        const tracked = shown.some(entry => !entry.startsWith("??"));
        const hasHead = tracked && (await git(["rev-parse", "--verify", "HEAD"])).code === 0;
        const stats = {};
        const results = !tracked ? [] : hasHead ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const files = [];
        for (const entry of shown) {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        if (!this.current(context)) return;
        this.root = root; this.on = on; this.hasHead = hasHead; this.files = files; this.limited = entries.length > shown.length; this.total = entries.length; this.untracked = entries.filter((e) => e.startsWith("??") || e.slice(0, 2).includes("A")).length; this.error = null;
        if (this.open && !files.some((f) => f.path === this.open)) { this.open = null; this.setLines([]); this.mode = "diff"; this.rendered = null; }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && files.length) this.open = files[0].path;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (this.current(context)) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  // Reading one file is cheap, so .gitmessage is checked every 2 s even while the window is in the
  // background, when the panel runs no git.
  pollGitMessage(cx) {
    const context = this.context, root = this.root, on = this.on;
    if (!context || !root || this.readingMessage || Date.now() < (this.messageAt ?? 0)) return;
    this.readingMessage = true; this.messageAt = Date.now() + 2000;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${root}/.gitmessage`, { on }).catch(() => null);
        if (this.current(context) && this.root === root) { const before = this.message; this.syncGitMessage(context, text); if (this.message !== before) cx.notify(); }
      } finally { this.readingMessage = false; }
    });
  }

  // The commit message follows the repository's .gitmessage (when there is one) until you edit it yourself:
  // a change to the file replaces the field only while it is empty or still holds the file's previous text.
  syncGitMessage(context, text) {
    const file = text == null ? null : text.replace(/\s+$/, "");
    if (file === context.gitMessage) return;
    const typed = this.message.trim(), previous = (context.gitMessage ?? "").trim();
    if (!typed || typed === previous) { this.message = file ?? ""; this.input.set_value(this.message); }
    context.gitMessage = file;
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    if (IMAGE.test(path) && !on) return this.loadImage(file, context);
    let lines, fileLines = null;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
      // The file as it is now, for the unchanged lines between hunks (not for a cut diff: its end is unknown).
      if (first >= 0 && file.status !== "D" && lines.length <= 1500) {
        const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
        if (text !== null && text.length <= 400000 && !text.includes("\0")) fileLines = text.replace(/\n$/, "").split("\n");
      }
    }
    if (this.current(context) && this.open === path) this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line), fileLines);
    if (this.mode !== "diff" && viewKind(path)) await this.loadRendered(file, context);
  }

  // The second view of a .md (rendered, the version after the change) or .svg (before and after as images).
  async loadRendered(file, context) {
    const path = file.path, kind = viewKind(path), root = this.root, on = this.on;
    if (!kind) return;
    const done = (rendered) => { if (this.current(context) && this.open === path && this.mode !== "diff") this.rendered = rendered; };
    if (on) return done({ path, sig: "remote", error: "Preview is not available for files on another machine" });
    // The panel reloads the open file on every refresh: keep the view while the file is the same.
    const stat = await exec("stat", ["-c", "%Y %s", `${root}/${path}`]).catch(() => null);
    const sig = `${kind}|${path}|${file.status}|${stat?.stdout.trim() ?? ""}`;
    if (this.rendered?.path === path && this.rendered.sig === sig) return;
    const added = file.fresh || !this.hasHead || file.status === "A", deleted = file.status === "D";
    const headText = async () => {
      const r = await exec("git", [...READ, "show", `HEAD:${path}`], { cwd: root });
      return r.code === 0 ? r.stdout : null;
    };
    const diskText = () => readTextFile(`${root}/${path}`).catch(() => null);
    try {
      if (kind === "markdown") {
        const text = deleted ? await headText() : await diskText();
        return done(text === null ? { path, sig, error: "Cannot preview this file (too large or unreadable)" } : { path, sig, kind, text });
      }
      const before = added ? null : await headText(), after = deleted ? null : await diskText();
      if (before === null && after === null) return done({ path, sig, error: "Cannot preview this image (too large or unreadable)" });
      const id = `${Date.now()}`, dir = `${appHome()}/${PREVIEW}`;
      await exec("sh", ["-c", 'mkdir -p "$1" && rm -f "$1"/*.png "$1"/*.svg', "sh", `${await shellAppHome()}/${PREVIEW}`]);
      const rendered = { path, sig, kind, id, ext: "svg" };
      for (const [name, text] of [["before", before], ["after", after]]) {
        if (text === null) continue;
        await writeTextFile(`${dir}/${id}-${name}.svg`, text, null);
        rendered[name] = svgSize(text);
      }
      return done(rendered);
    } catch (e) {
      return done({ path, sig, error: `Cannot preview this file: ${e}` });
    }
  }

  setMode(mode, cx) {
    if (mode === this.mode) return;
    this.mode = mode; this.selected = null; this.rendered = null; this.noteInput.set_value("");
    const file = this.files.find((f) => f.path === this.open), context = this.context;
    if (mode !== "diff" && file) cx.spawn(async (cx) => { await this.loadRendered(file, context); cx.notify(); });
    cx.notify();
  }

  // Before (HEAD), after (working tree) and the changed pixels, made by image-diff.sh.
  async loadImage(file, context) {
    const added = file.fresh || !this.hasHead || file.status === "A", id = `${Date.now()}`;
    // The panel reloads the open file on every refresh: keep the preview while the file is the same.
    const stat = await exec("stat", ["-c", "%Y %s", `${this.root}/${file.path}`]).catch(() => null);
    const sig = `${file.path}|${file.status}|${stat?.stdout.trim() ?? ""}`;
    if (this.preview?.sig === sig) return;
    const appDir = await shellAppHome();
    const r = await exec("sh", [`${appDir}/mods/changes-review/image-diff.sh`, this.root, file.path, `${appDir}/${PREVIEW}`, id,
      added ? "0" : "1", file.status === "D" ? "0" : "1"], { timeout: 60000 });
    if (!this.current(context) || this.open !== file.path) return;
    const info = {};
    for (const line of r.stdout.split("\n")) {
      const [kind, a, b] = line.trim().split(/\s+/);
      if (kind === "diff") info.diff = Number(a);
      else if (kind === "before" || kind === "after") info[kind] = { w: Number(a), h: Number(b) };
    }
    this.setLines([]);
    if (!info.before && !info.after) { this.setLines([r.code === 0 ? "Cannot preview this image" : `Cannot preview this image: ${r.stderr.trim()}`]); return; }
    this.preview = { id, sig, ...info };
  }

  setLines(lines, fileLines = null) {
    this.preview = null;
    this.diffLines = lines; this.fileLines = fileLines;
    this.buildRows();
  }

  buildRows() {
    this.rows = buildRows(this.diffLines ?? [], this.fileLines, this.open, this.expanded);
    // Syntax spans per row: one scanner state per side; a context line advances both, a hunk header resets them.
    const lang = languageOf(this.open);
    if (lang) {
      let before = {}, after = {};
      for (const row of this.rows) {
        if (row.kind === "@" || row.kind === "gap") { before = {}; after = {}; continue; }
        if (row.kind === "-") row.tokens = tokenize(row.text, lang, before);
        else { row.tokens = tokenize(row.text, lang, after); if (row.kind === " ") tokenize(row.text, lang, before); }
      }
    }
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map(row => row.number ?? 0))).length);
  }

  selectLine(row, cx) {
    if (!this.open || row.number === undefined) return;
    const same = this.selected && sameLine(this.selected, this.open, row);
    this.selected = same ? null : { path: this.open, kind: row.kind, number: row.number, text: row.text };
    // The picked line again, in a read-only editor: any part of it can be selected and copied (Ctrl+C).
    this.lineCode?.release(); this.lineCode = null;
    if (this.selected) {
      const t = theme(), ext = this.open.includes(".") ? this.open.split(".").pop().toLowerCase() : "txt";
      this.lineCode = EditorState.new({ language: LANG[ext] ?? ext, readonly: true, line_numbers: false, folding: false, soft_wrap: false,
        font_family: DIFF_FONT, font_size: settings().font_size, value: row.raw ?? row.text,
        syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
    }
    this.noteInput.set_value(this.selected ? (commentsFor(this.root).find((c) => sameLine(c, this.open, row))?.note ?? "") : "");
    cx.notify();
    if (!this.selected) { this.handle.focus(); return; }
    // The editor row exists only after the next frame draws it: focus it then, and once more after the click settles.
    const picked = this.selected;
    cx.spawn(async (cx) => {
      for (const delay of [16, 80]) {
        await cx.sleep(delay);
        if (this.selected !== picked) return;
        this.noteInput.focus(); cx.notify();
      }
    });
  }

  addComment(cx) {
    const note = this.noteInput.value().trim(), sel = this.selected;
    if (!sel || !this.root) return;
    const rest = commentsFor(this.root).filter((c) => !sameLine(c, sel.path, sel));
    setCommentsFor(this.root, note ? [...rest, { ...sel, note }] : rest);
    this.selected = null; this.noteInput.set_value(""); this.handle.focus();
    cx.notify();
  }

  // Reveals hidden lines of one bar: STEP under the hunk above, STEP over the hunk below, or all of them.
  expandGap(row, zone, cx) {
    const st = { ...(this.expanded.get(row.key) ?? { top: 0, bottom: 0 }) };
    if (zone === "down") st.top += STEP;
    else if (zone === "up") st.bottom += STEP;
    else st.top += row.hidden;
    this.expanded.set(row.key, st);
    this.buildRows();
    cx.notify();
  }

  // One diff line's text, as in the file (tabs kept, no +/- marker), to the clipboard; a ✓ shows briefly.
  copyLine(row, i, cx) {
    cx.write_to_clipboard(row.raw ?? row.text);
    const mark = this.copied = i;
    cx.notify();
    cx.spawn(async (cx) => { await cx.sleep(1200); if (this.copied === mark) { this.copied = null; cx.notify(); } });
  }

  removeComment(row, cx) {
    setCommentsFor(this.root, commentsFor(this.root).filter((c) => !sameLine(c, this.open, row)));
    cx.notify();
  }

  sendComments(cx) {
    const root = this.root, comments = commentsFor(root), agent = targetAgent();
    if (!root || !comments.length || !agent || this.sending) return;
    this.sending = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["send", agent.address, reviewMessage(root, comments)]);
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        setCommentsFor(root, []);
        notify({ title: "Review sent", body: `${comments.length} comment(s) → ${agent.program.name} (${agent.address})`, level: "success", timeout: 4000 });
      } catch (e) { this.note = `Sending comments failed: ${e}`; }
      finally { this.sending = false; cx.notify(); }
    });
    cx.notify();
  }

  // Changed files as a tree, like IntelliJ: directories first, then files, both sorted;
  // a directory whose only child is one directory merges with it ("src/main/java").
  // Returns visible rows: { type: "dir", path, label, depth, files } or { type: "file", file, depth }.
  fileTree() {
    const root = { dirs: new Map(), files: [] };
    for (const f of this.files) {
      const parts = f.path.split("/"); parts.pop();
      let node = root;
      for (const part of parts) {
        if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
        node = node.dirs.get(part);
      }
      node.files.push(f);
    }
    const all = (node) => [...node.files, ...[...node.dirs.values()].flatMap(all)];
    const rows = [];
    const walk = (node, prefix, depth) => {
      for (const name of [...node.dirs.keys()].sort((a, b) => a.localeCompare(b))) {
        let child = node.dirs.get(name), label = name, path = prefix + name + "/";
        while (!child.files.length && child.dirs.size === 1) {
          const [only, next] = [...child.dirs][0];
          label += "/" + only; path += only + "/"; child = next;
        }
        // A click decides; otherwise a directory with many files directly in it starts folded.
        const shut = this.folded.get(path) ?? child.files.length > FOLD_AT;
        rows.push({ type: "dir", path, label, depth, files: all(child), shut });
        if (!shut) walk(child, path, depth + 1);
      }
      for (const file of [...node.files].sort((a, b) => a.path.localeCompare(b.path))) rows.push({ type: "file", file, depth });
    };
    walk(root, "", 0);
    return rows;
  }

  // The rendered Markdown being shown, when the search should look there instead of the diff.
  mdShown() {
    const r = this.rendered;
    return Boolean(this.mode !== "diff" && r && r.kind === "markdown" && r.path === this.open && !r.error);
  }

  // Matches of the query: { row, start, end } in the diff, { start, end } in the Markdown source.
  matches() {
    const q = this.query.toLowerCase();
    if (!this.searchOpen || !q) return [];
    const md = this.mdShown(), source = md ? this.rendered.text : this.rows;
    if (this.found?.q === q && this.found.source === source) return this.found.list;
    const list = [];
    if (md) for (const [start, end] of findAll(source, q, 5000)) list.push({ start, end });
    else source.forEach((row, i) => { for (const [start, end] of findAll(row.text, q, 5000 - list.length)) list.push({ row: i, start, end }); });
    this.found = { q, source, list };
    return list;
  }

  // Scrolls the current match on screen: its diff line to the middle, or its Markdown part to the top.
  revealMatch() {
    const list = this.matches();
    if (!list.length) return;
    this.matchIndex = Math.min(this.matchIndex, list.length - 1);
    const m = list[this.matchIndex];
    if (this.mdShown()) {
      const parts = mdSections(this.rendered.text);
      let k = 0;
      while (k + 1 < parts.length && parts[k + 1].start <= m.start) k++;
      this.mdScroll.scroll_to_item(k);
    } else {
      const item = this.itemOfRow?.get(m.row);
      if (item !== undefined) this.diffScroll.scroll_to_item(item, "center");
    }
  }

  step(by, cx) {
    const n = this.matches().length;
    if (!n) return;
    this.matchIndex = (this.matchIndex + by + n) % n;
    this.revealMatch(); cx.notify();
  }

  // Enter reaches both the field's submit and the panel's key handler; act on whichever comes first.
  searchKey(by, cx) {
    const now = Date.now();
    if (now - (this.searchKeyAt ?? 0) < 120) return;
    this.searchKeyAt = now; this.step(by, cx);
  }

  openSearch(cx) {
    this.searchOpen = true; cx.notify();
    cx.spawn(async (cx) => {
      for (const delay of [16, 80]) { await cx.sleep(delay); if (this.searchOpen) { this.searchInput.focus(); cx.notify(); } }
    });
  }

  closeSearch(cx) {
    this.searchOpen = false; this.searchFocused = false; this.handle.focus(); cx.notify();
  }

  searchBar(t) {
    const n = this.matches().length, ui = settings().ui_font ?? "Inter";
    const button = (id, label, on) => div().id(id).w(24).h(24).flex().items_center().justify_center().rounded(6).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => on(cx)).child(label);
    return h_flex().h(38).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border).bg(t.raised).font_family(ui)
      .child(div().id("search-field").flex_1().min_w(0).max_w(420).h(26).px(8).flex().items_center().rounded(6).border_1().border_color(this.searchFocused ? t.accent : t.border).bg(t.background).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.searchInput).h_full().text_size(12).text_color(t.foreground)))
      .child(div().flex_none().min_w(64).text_size(11).text_color(this.query && !n ? t.ansi1 : t.dim).child(!this.query ? "" : n ? `${this.matchIndex + 1} / ${n}${n >= 5000 ? "+" : ""}` : "No results"))
      .child(button("search-prev", "↑", (cx) => this.step(-1, cx))).child(button("search-next", "↓", (cx) => this.step(1, cx)))
      .child(button("search-close", "×", (cx) => this.closeSearch(cx)))
      .child(div().flex_1()).child(div().flex_none().text_size(11).text_color(t.dim).child("Enter / F3 · Shift: previous · Esc"));
  }

  // A line's text split into syntax-colored spans.
  colored(text, tokens, t) {
    const colors = syntaxColors(t), out = [];
    let at = 0;
    for (const s of tokens) {
      if (s.start > at) out.push(div().flex_none().child(text.slice(at, s.start)));
      out.push(div().flex_none().text_color(colors[s.cls] ?? t.foreground).when(s.cls === "heading", (e) => e.font_bold()).child(text.slice(s.start, s.end)));
      at = s.end;
    }
    if (at < text.length) out.push(div().flex_none().child(text.slice(at)));
    return out;
  }

  // A line's text with its matches marked; the current match stands out.
  marked(text, ms, t) {
    const out = [];
    let at = 0;
    for (const m of ms) {
      if (m.start > at) out.push(div().flex_none().child(text.slice(at, m.start)));
      out.push(div().flex_none().rounded(2).bg(m.current ? t.accent : t.accent + "55").when(m.current, (e) => e.text_color(t.background)).child(text.slice(m.start, m.end)));
      at = m.end;
    }
    if (at < text.length) out.push(div().flex_none().child(text.slice(at)));
    return out;
  }

  toggleGroup(dir, shut, cx) {
    this.folded.set(dir, !shut);
    cx.notify();
  }

  pick(path, cx) {
    this.selected = null; this.mode = "diff"; this.rendered = null; this.expanded = new Map();
    this.open = this.open === path ? null : path; this.setLines([]); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    this.matchIndex = 0;
    if (!this.searchFocused) this.handle.focus();
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (this.current(context) && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
      await cx.sleep(16); this.revealMatch();
    });
    cx.notify();
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context?.key !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  // Diff lines, with each line's comment under it and the editor under the picked line.
  viewItems(comments, size) {
    const items = [], sizes = [], line = rowHeight(size);
    const mine = comments.filter((c) => c.path === this.open);
    this.rows.forEach((row, i) => {
      // The picked line is drawn by the editor item in its place, not a second time.
      if (row.number !== undefined && this.selected && sameLine(this.selected, this.open, row)) { items.push({ type: "edit", i, row }); sizes.push(line + 46); return; }
      items.push({ type: "diff", i, row }); sizes.push(line);
      if (row.number === undefined) return;
      const c = mine.find((c) => sameLine(c, this.open, row));
      if (c) { items.push({ type: "note", i, row, note: c.note }); sizes.push(line + 6); }
    });
    return { items, sizes };
  }

  diffItem(item, t, size) {
    const { type, row } = item, { kind, number, text } = row, height = rowHeight(size), pad = this.gutter(size) + LEAD + 12;
    // The picked line, laid out like its diff row but with a read-only editor in place of the text; the comment field under it.
    if (type === "edit") return v_flex().id(`e${item.i}`).w_full().h(height + 46).flex_none().bg(t.raised)
      .child(h_flex().w_full().h(height).flex_none().gap(6).bg(t.selected)
        .child(h_flex().w(LEAD).h_full().flex_none().justify_end().items_center().cursor_pointer()
          .when(this.copied !== item.i, (e) => e.child(svg("mods/changes-review/copy.svg").size(12).text_color(t.dim)))
          .when(this.copied === item.i, (e) => e.child(div().text_size(11).text_color(t.ansi2).child("✓"))))
        .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(String(number)))
        .child(div().flex_1().min_w(0).h_full().overflow_hidden()
          .when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
          .when(Boolean(this.lineCode), (e) => e.child(Editor.new(this.lineCode).font_family(DIFF_FONT).text_size(size).size_full()))))
      .child(h_flex().w_full().h(46).flex_none().pl(pad).pr(10).items_center()
        .child(div().flex_1().min_w(0).max_w(720).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(t.accent).bg(t.background)
          .child(Input.new(this.noteInput).h_full().text_size(12).text_color(t.foreground)))
        .child(div().flex_none().pl(10).text_size(11).text_color(t.dim).child("Enter: save · empty: remove · Esc: cancel · select text above, Ctrl+C copies")));
    if (type === "note") return h_flex().id(`n${item.i}`).w_full().h(height + 6).flex_none().pr(10).gap(6).items_center().bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover))
      // The × is drawn here; the list's click handler tells it apart by where the press landed (x < pad).
      .child(h_flex().id(`nx${item.i}`).w(pad - 6).h_full().flex_none().justify_end().items_center().pr(4).text_color(t.dim).hover((s) => s.text_color(t.ansi1)).child(div().text_size(Math.round(size * 1.5)).font_bold().child("×")))
      .child(div().flex_none().text_color(t.accent).child("💬"))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_family(settings().ui_font ?? "Inter").child(item.note));
    // Hidden lines: click zones of ZONE_W px from x = pad, told apart by where the press landed (see on_item_click).
    if (kind === "gap") return h_flex().id(`d${item.i}`).w_full().h(height).flex_none().items_center().bg(t.raised).text_color(t.dim)
      .child(h_flex().w(pad).h_full().flex_none().justify_center().items_center().child("⋯"))
      .children(gapZones(row).map((z) => div().w(ZONE_W).h_full().flex_none().flex().items_center().text_size(11).text_color(t.accent)
        .font_family(settings().ui_font ?? "Inter").cursor_pointer().hover((s) => s.text_color(t.foreground)).child(z.label)))
      .when(Boolean(row.header), (e) => e.child(div().flex_1().min_w(0).truncate().pl(8).child(row.header)));
    const ms = this.rowMatches?.get(item.i);
    if (kind === "@") return div().id(`d${item.i}`).w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim)
      .when(!ms, (e) => e.child(text)).when(Boolean(ms), (e) => e.flex().children(this.marked(text, ms ?? [], t)));
    const clickable = number !== undefined, copied = clickable && this.copied === item.i;
    const selected = clickable && this.selected && sameLine(this.selected, this.open, row);
    // The copy icon takes the row's text color, which is transparent until the row is hovered:
    // rows can't have their own handlers, and a hover style is the only per-row state.
    return h_flex().id(`d${item.i}`).w_full().h(height).flex_none().gap(6).text_color("#00000000").when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .when(selected, (e) => e.bg(t.selected))
      .when(clickable, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.dim)))
      .child(h_flex().w(LEAD).h_full().flex_none().justify_end().items_center()
        .when(clickable && !copied, (e) => e.child(svg("mods/changes-review/copy.svg").size(12).text_color(t.dim + "99")))
        .when(copied, (e) => e.child(div().text_size(11).text_color(t.ansi2).child("✓"))))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .when(!ms && !row.tokens?.length, (e) => e.child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(text)))
      .when(!ms && Boolean(row.tokens?.length), (e) => e.child(h_flex().flex_1().min_w(0).overflow_hidden().text_color(t.foreground).children(this.colored(text, row.tokens, t))))
      .when(Boolean(ms), (e) => e.child(h_flex().flex_1().min_w(0).overflow_hidden().text_color(t.foreground).children(this.marked(text, ms ?? [], t))));
  }

  // Raster previews come from image-diff.sh (with a pixel difference); SVG ones are the files themselves, drawn natively.
  imagePreview(t, p = this.preview) {
    const room = Math.max(120, (this.width ?? 400) - 32), ext = p.ext ?? "png", vector = ext === "svg";
    const pane = (title, kind, dims, color) => {
      const known = dims.w > 0 && dims.h > 0, w = known ? dims.w : room, h = known ? dims.h : room;
      // Vectors stay sharp: small icons grow to a readable size, nothing is wider than the panel.
      const scale = vector ? Math.min(room / w, Math.max(1, 128 / Math.max(w, h))) : Math.min(1, room / w);
      return v_flex().gap(6).child(h_flex().gap(8).text_size(12).child(div().font_semibold().text_color(color).child(title)).child(div().text_color(t.dim).child(known ? `${dims.w}×${dims.h}` : "size not set")))
        .child(div().flex_none().w(w * scale).h(h * scale).bg(t.raised).border_1().border_color(t.border).child(image(`${PREVIEW}/${p.id}-${kind}.${ext}`).size_full()));
    };
    const canvas = p.before && p.after && p.diff !== undefined ? { w: Math.max(p.before.w, p.after.w), h: Math.max(p.before.h, p.after.h) } : null;
    return v_flex().id(vector ? "changes-svg" : "changes-image").size_full().overflow_y_scroll().p(12).gap(16).font_family(settings().ui_font ?? "Inter")
      .when(Boolean(p.before), (e) => e.child(pane(p.after ? "Before" : "Deleted", "before", p.before, t.ansi1)))
      .when(Boolean(p.after), (e) => e.child(pane(p.before ? "After" : "Added", "after", p.after, t.ansi2)))
      .when(Boolean(canvas), (e) => e.child(p.diff === 0
        ? div().text_size(12).text_color(t.dim).child("No pixel differences")
        : pane(`Difference · ${p.diff} px`, "diff", canvas, t.accent)));
  }

  // Diff | Preview (Markdown) or Diff | Image (SVG), over the diff of such a file.
  modeBar(t, kind) {
    const button = (mode, label) => div().id(`mode-${mode}`).h(22).px(10).flex().items_center().rounded(6).text_size(11).cursor_pointer()
      .when(this.mode === mode, (e) => e.bg(t.selected).text_color(t.foreground)).when(this.mode !== mode, (e) => e.text_color(t.dim).hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => this.setMode(mode, cx)).child(label);
    return h_flex().h(32).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border).font_family(settings().ui_font ?? "Inter")
      .child(button("diff", "Diff")).child(button(kind, kind === "markdown" ? "Preview" : "Image"));
  }

  renderedView(t) {
    const r = this.rendered, ui = settings().ui_font ?? "Inter";
    if (!r || r.path !== this.open) return div().p(12).text_size(12).text_color(t.dim).font_family(ui).child("Loading preview…");
    if (r.error) return div().p(12).text_size(12).text_color(t.dim).font_family(ui).child(r.error);
    if (r.kind === "svg") return this.imagePreview(t, r);
    const ms = this.mdShown() ? this.matches() : [];
    const parts = mdSections(r.text).map((part, k) => {
      let view = TextView.markdown(`changes-md-${k}`, part.text).selectable().w_full();
      const end = part.start + part.text.length;
      ms.forEach((m, j) => {
        if (m.start >= part.start && m.start < end) view = view.highlight_range(m.start - part.start, Math.min(m.end, end) - part.start, j === this.matchIndex ? t.accent + "aa" : t.accent + "44");
      });
      return view;
    });
    return div().size_full().relative().font_family(ui).text_size(13).on_mouse_down("left", () => { if (!this.searchFocused) this.handle.focus(); })
      .child(v_flex().id("changes-md-box").size_full().overflow_y_scroll().track_scroll(this.mdScroll).px(16).py(10).children(parts))
      .child(Scrollbar.vertical("changes-md-box").absolute().inset_0());
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), size = settings().font_size, add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    const comments = commentsFor(this.root), agent = targetAgent(), canSend = Boolean(comments.length && agent && !this.sending);
    const view = this.viewItems(comments, size), perFile = {};
    this.itemOfRow = new Map();
    view.items.forEach((item, k) => { if (item.type === "diff" || item.type === "edit") this.itemOfRow.set(item.i, k); });
    this.rowMatches = null;
    if (this.searchOpen && !this.mdShown()) {
      const list = this.matches();
      if (list.length) {
        this.rowMatches = new Map();
        list.forEach((m, j) => {
          const at = this.rowMatches.get(m.row) ?? [];
          at.push({ start: m.start, end: m.end, current: j === Math.min(this.matchIndex, list.length - 1) });
          this.rowMatches.set(m.row, at);
        });
      }
    }
    for (const c of comments) perFile[c.path] = (perFile[c.path] ?? 0) + 1;
    const tree = this.fileTree(), listRows = tree.length;
    const kind = this.open ? viewKind(this.open) : null, showRendered = Boolean(kind && !this.preview && this.mode !== "diff"), showDiff = !this.preview && !showRendered;
    return v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_size_change((size, cx) => { if (Math.abs((this.width ?? 0) - size.width) > 1) { this.width = size.width; cx.notify(); } })
      .on_key_down((e, cx) => {
        const mod = e.modifiers?.control || e.modifiers?.platform;
        if (mod && !e.modifiers?.shift && e.key === "f") { this.openSearch(cx); cx.stop_propagation(); return; }
        if (e.key === "f3" && this.searchOpen) { this.step(e.modifiers?.shift ? -1 : 1, cx); cx.stop_propagation(); return; }
        if (this.searchFocused && e.key === "enter") { if (e.modifiers?.shift) this.step(-1, cx); else this.searchKey(1, cx); cx.stop_propagation(); return; }
        if (this.searchOpen && e.key === "escape" && (this.searchFocused || !(this.typing || this.typingNote || this.selected))) { this.closeSearch(cx); cx.stop_propagation(); return; }
        if (e.key === "escape" && (this.typing || this.typingNote || this.selected)) {
          this.typing = this.typingNote = false; this.selected = null; this.handle.focus(); cx.stop_propagation(); cx.notify();
        }
      })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).max_h(listRows * 28 + 12).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).children(tree.map((row) => {
        const indent = 8 + row.depth * 14;
        if (row.type === "dir") {
          const { path, label, files, shut } = row, notes = files.reduce((n, f) => n + (perFile[f.path] ?? 0), 0);
          const gAdd = files.reduce((n, f) => n + f.add, 0), gDel = files.reduce((n, f) => n + f.del, 0);
          return h_flex().id(`dir-${path}`).h(28).flex_none().pl(indent).pr(8).gap(6).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.toggleGroup(path, shut, cx))
            .child(div().w(14).flex_none().text_size(11).text_color(t.dim).child(shut ? "▸" : "▾"))
            .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(label))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(String(files.length)))
            .when(notes > 0, (e) => e.child(div().text_size(11).text_color(t.accent).child(`💬${notes}`)))
            .when(shut && gAdd > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${gAdd}`))).when(shut && gDel > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${gDel}`)));
        }
        const f = row.file, name = f.path.split("/").pop();
        return h_flex().id(`change-${f.path}`).h(28).flex_none().pl(indent + 20).pr(8).gap(8).items_center().rounded(7).cursor_pointer().when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.path, cx))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.blocked : t.ansi4).child(f.status))
          .child(div().flex_1().min_w(0).truncate().text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.blocked : t.ansi4).when(f.status === "D", (e) => e.line_through()).child(name))
          .when(Boolean(perFile[f.path]), (e) => e.child(div().text_size(11).text_color(t.accent).child(`💬${perFile[f.path]}`)))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      .when(this.limited, el => el.child(h_flex().px(12).py(4).gap(8).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(`Showing the first ${thousands(this.files.length)} of ${thousands(this.total)} changed files${this.untracked > 0 ? ` (${thousands(this.untracked)} new)` : ""}`))
        .child(div().id("changes-more").flex_none().px(6).rounded(5).text_color(t.accent).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.showMore(cx)).child(`Show ${thousands(Math.min(PAGE, this.total - this.files.length))} more`))))
      .when(Boolean(kind && !this.preview), (e) => e.child(this.modeBar(t, kind)))
      .when(this.searchOpen && Boolean(this.open), (e) => e.child(this.searchBar(t)))
      .child(div().flex_1().min_h(0).relative().font_family(DIFF_FONT).text_size(size)
        .when(Boolean(this.preview), (e) => e.child(this.imagePreview(t)))
        .when(showRendered, (e) => e.child(this.renderedView(t)))
        .when(showDiff, (e) => e.child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 36)).h_full().on_mouse_down("left", (e) => { this.downX = e.local_position?.x ?? null; }).child(v_virtual_list("changes-diff", view.items.length, view.sizes, (i) => `${view.items[i].type[0]}${view.items[i].i}`,
            (range) => view.items.slice(range.start, range.end).map((item) => this.diffItem(item, t, size)))
            .on_item_click((key, cx) => {
              const row = this.rows[Number(key.slice(1))];
              if (!row) return;
              // The picked line's editor handles its own selection; only its copy icon reacts here.
              if (key[0] === "e") { if (this.downX != null && this.downX < LEAD + 3) this.copyLine(row, Number(key.slice(1)), cx); return; }
              if (row.kind === "gap") {
                const zone = this.downX == null ? -1 : Math.floor((this.downX - this.gutter(size) - LEAD - 12) / ZONE_W), zones = gapZones(row);
                if (zone >= 0 && zone < zones.length) this.expandGap(row, zones[zone].zone, cx);
                return;
              }
              if (key[0] === "d" && row.number !== undefined && this.downX != null && this.downX < LEAD + 3) this.copyLine(row, Number(key.slice(1)), cx);
              else if (key[0] === "n" && this.downX != null && this.downX < this.gutter(size) + LEAD + 12) this.removeComment(row, cx);
              else this.selectLine(row, cx);
            }).track_scroll(this.diffScroll).size_full()))))
        .when(showDiff, (e) => e.child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0()))
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("Select a file to view its changes"))))
      .when(comments.length > 0, (e) => e.child(h_flex().flex_none().p(10).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`${comments.length} comment${comments.length === 1 ? "" : "s"} · ${agent ? `to ${agent.program.name} (${agent.address})` : "no agent in this space"}`))
        .child(div().id("review-send").h(32).px(14).flex().items_center().rounded(8).bg(canSend ? t.solid : t.raised).text_color(canSend ? t.solid_foreground : t.dim).text_size(12).when(canSend, (e) => e.cursor_pointer()).on_click((_e, cx) => this.sendComments(cx)).child(this.sending ? "Sending…" : "Send to agent"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).items_end().border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).min_h(32).px(10).py(6).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Textarea.new(this.input).w_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : "Commit")));
  }
}
