// Scratchpads of the Claude Code sessions running in the shown space: a lazy file tree per session
// with read-only previews (code, Markdown, images). Mapping terminal -> session -> folder: resolve.sh.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView, Scrollbar } from "gpui-base";
import { spaces, agents, exec, readTextFile, theme, settings, window, appHome } from "herdr";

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

const PREVIEW = "data/scratchpads/preview";
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html", tpl: "html", htm: "html", log: "txt", patch: "diff" };
const IMAGES = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);
const MARKDOWN = new Set(["md", "markdown"]);
const PER_FOLDER = 500, MAX_TEXT = 400000;

// One folder level: kind, name, mtime, size (GNU find).
async function directory(path) {
  const r = await exec("find", [path, "-mindepth", "1", "-maxdepth", "1", "-printf", "%y\\0%f\\0%T@\\0%s\\0"]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot list this folder");
  const f = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 3 < f.length && out.length < PER_FOLDER; i += 4) out.push({ dir: f[i] === "d", name: f[i + 1], mtime: Number(f[i + 2]), size: Number(f[i + 3]) });
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

const ext = (path) => (path.includes(".") ? path.split(".").pop().toLowerCase() : "");
const age = (mtime) => {
  const s = Math.max(0, Date.now() / 1000 - mtime);
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
};
const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export default class Scratchpads extends View {
  init(_props, cx) {
    this.sessions = []; this.addresses = ""; this.resolving = false;
    this.entries = new Map(); this.open = new Set(); this.closed = new Set();
    this.file = null; this.preview = null; this.mode = "preview";
    this.refresh(cx);
    cx.timer.every(3000, (cx) => { if (window()?.active !== false) this.refresh(cx); });
  }

  // Claude Code agents of the shown space, the focused tab's first.
  claudeAgents() {
    const space = spaces().find((s) => s.active);
    if (!space) return [];
    const tab = space.tabs.find((t) => t.active)?.id;
    return agents().filter((a) => a.space === space.id && !a.address.includes("/") && (a.app === "claude-code" || a.program?.key === "claude"))
      .sort((a, b) => Number(b.tab === tab) - Number(a.tab === tab) || a.tab_index - b.tab_index);
  }

  refresh(cx) {
    if (this.resolving) return;
    const list = this.claudeAgents();
    this.addresses = list.map((a) => a.address).join(" ");
    this.resolving = true;
    cx.spawn(async (cx) => {
      try {
        const r = list.length ? await exec("sh", [`${await shellAppHome()}/mods/scratchpads/resolve.sh`, ...list.map((a) => a.address)]) : { code: 0, stdout: "" };
        if (r.code !== 0) throw new Error(r.stderr.trim() || "resolve.sh failed");
        const found = new Map(r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((s) => [s.terminal, s]));
        this.sessions = list.filter((a) => found.has(a.address)).map((a) => ({ ...found.get(a.address), agent: a }));
        this.error = null;
        const roots = new Set(this.sessions.filter((s) => s.exists).map((s) => s.dir));
        for (const key of [...this.entries.keys()]) if (!roots.has(key.split("\0")[0])) this.entries.delete(key);
        for (const dir of roots) {
          await this.load(dir, "");
          for (const key of this.open) if (key.startsWith(dir + "\0")) await this.load(dir, key.slice(dir.length + 1));
        }
        this.recheckFile(cx);
      } catch (e) {
        this.error = String(e);
      } finally {
        this.resolving = false;
        cx.notify();
      }
    });
  }

  async load(dir, rel) {
    const key = `${dir}\0${rel}`;
    try { this.entries.set(key, await directory(rel ? `${dir}/${rel}` : dir)); }
    catch { this.entries.delete(key); this.open.delete(key); }
  }

  toggleFolder(dir, rel, cx) {
    const key = `${dir}\0${rel}`;
    if (this.open.has(key)) {
      for (const k of [...this.open]) if (k === key || k.startsWith(key + "/")) this.open.delete(k);
    } else {
      this.open.add(key);
      cx.spawn(async (cx) => { await this.load(dir, rel); cx.notify(); });
    }
    cx.notify();
  }

  // The listing carries mtime and size: reload an open preview when its file changed.
  recheckFile(cx) {
    const f = this.file;
    if (!f) return;
    const slash = f.rel.lastIndexOf("/"), parent = slash < 0 ? "" : f.rel.slice(0, slash), name = f.rel.slice(slash + 1);
    const entry = this.entries.get(`${f.dir}\0${parent}`)?.find((e) => e.name === name);
    if (entry && (entry.mtime !== f.mtime || entry.size !== f.size)) this.show({ ...f, mtime: entry.mtime, size: entry.size }, cx, true);
  }

  show(file, cx, keepMode = false) {
    this.preview?.code?.release();
    this.file = file; this.preview = null;
    if (!keepMode) this.mode = "preview";
    if (!file) return cx.notify();
    const path = `${file.dir}/${file.rel}`, kind = IMAGES.has(ext(path)) ? "image" : MARKDOWN.has(ext(path)) ? "markdown" : "text";
    cx.spawn(async (cx) => {
      let preview;
      try {
        if (kind === "image") {
          const id = `${Date.now()}.${ext(path)}`, dir = `${await shellAppHome()}/${PREVIEW}`;
          const r = await exec("sh", ["-c", 'mkdir -p "$1" && rm -f "$1"/* && cp -- "$2" "$1/$3"', "sh", dir, path, id]);
          preview = r.code === 0 ? { kind, image: `${PREVIEW}/${id}` } : { error: r.stderr.trim() || "Cannot copy this image" };
        } else if (file.size > 4 * MAX_TEXT) {
          preview = { error: `File too large for a preview (${sizeText(file.size)})` };
        } else {
          const text = await readTextFile(path);
          if (text === null) preview = { error: "This file is no longer available" };
          else if (text.includes("\0")) preview = { error: "Binary file · no text preview" };
          else {
            const t = theme(), value = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\n… (file truncated)" : text;
            const code = EditorState.new({ language: LANG[ext(path)] ?? (ext(path) || "txt"), readonly: true, value, font_family: settings().font_family,
              syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6,
                heading: t.ansi4, strong: t.foreground, emphasis: t.muted, code: t.ansi2, quote: t.dim, list: t.ansi3, link: t.ansi6 } });
            preview = { kind, code, text: value };
          }
        }
      } catch (e) {
        preview = { error: `Cannot preview this file: ${e}` };
      }
      if (this.file === file) this.preview = preview; else preview.code?.release();
      cx.notify();
    });
    cx.notify();
  }

  rows(dir, rel, depth, out, t) {
    for (const entry of this.entries.get(`${dir}\0${rel}`) ?? []) {
      const path = rel ? `${rel}/${entry.name}` : entry.name, open = this.open.has(`${dir}\0${path}`);
      const selected = this.file?.dir === dir && this.file?.rel === path;
      out.push(h_flex().id(`sp-${dir}-${path}`).h(26).flex_none().pl(8 + depth * 16).pr(8).gap(7).items_center().rounded(7).cursor_pointer()
        .when(selected, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .drag_paths([`${dir}/${path}`])
        .on_click((_e, cx) => entry.dir ? this.toggleFolder(dir, path, cx) : this.show({ dir, rel: path, mtime: entry.mtime, size: entry.size }, cx))
        .child(entry.dir ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(age(entry.mtime))));
      if (entry.dir && open) this.rows(dir, path, depth + 1, out, t);
    }
    return out;
  }

  tree(t) {
    const out = [];
    for (const s of this.sessions) {
      const folded = this.closed.has(s.dir), entries = this.entries.get(`${s.dir}\0`);
      const title = s.agent.tab_name || `Tab ${s.agent.tab_index}`;
      out.push(h_flex().id(`sp-session-${s.dir}`).h(30).flex_none().px(8).gap(7).items_center().rounded(7).cursor_pointer().hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { folded ? this.closed.delete(s.dir) : this.closed.add(s.dir); cx.notify(); })
        .child(svg(`mods/files/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.dim))
        .child(div().flex_none().size(6).rounded(3).bg(t[s.agent.status] ?? t.idle))
        .child(div().flex_none().font_semibold().child(title))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(s.name ?? s.session.slice(0, 8)))
        .when(s.exists, (el) => el.child(div().id(`sp-open-${s.dir}`).flex_none().text_size(11).text_color(t.dim).hover((st) => st.text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); exec("xdg-open", [s.dir]); }).child("Open"))));
      if (folded) continue;
      if (!s.exists) out.push(div().pl(34).py(4).text_size(12).text_color(t.dim).child("No scratchpad yet"));
      else if (!entries?.length) out.push(div().pl(34).py(4).text_size(12).text_color(t.dim).child(entries ? "Empty" : "Loading…"));
      else this.rows(s.dir, "", 1, out, t);
    }
    return out;
  }

  modeBar(t) {
    const button = (mode, label) => div().id(`sp-mode-${mode}`).h(22).px(10).flex().items_center().rounded(6).text_size(11).cursor_pointer()
      .when(this.mode === mode, (e) => e.bg(t.selected).text_color(t.foreground)).when(this.mode !== mode, (e) => e.text_color(t.dim).hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { this.mode = mode; cx.notify(); }).child(label);
    return h_flex().h(32).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border)
      .child(button("preview", "Preview")).child(button("source", "Source"));
  }

  previewView(t) {
    const p = this.preview, font = settings();
    if (!p) return div().p(12).text_color(t.dim).child("Loading file…");
    if (p.error) return div().p(12).text_color(t.dim).child(p.error);
    if (p.kind === "image") return v_flex().id("sp-image").flex_1().min_h(0).overflow_y_scrollbar().p(12)
      .child(image(p.image).w_full().max_w(Math.max(120, (this.width ?? 400) - 24)));
    if (p.kind === "markdown" && this.mode === "preview") return v_flex().flex_1().min_h(0)
      .child(this.modeBar(t))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("sp-md").size_full().overflow_y_scroll().px(16).py(10).child(TextView.markdown("sp-md-view", p.text).selectable(true).w_full()))
        .child(Scrollbar.vertical("sp-md").absolute().inset_0()));
    const editor = Editor.new(p.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
    return p.kind === "markdown" ? v_flex().flex_1().min_h(0).child(this.modeBar(t)).child(editor) : editor;
  }

  render(cx) {
    if (this.claudeAgents().map((a) => a.address).join(" ") !== this.addresses) this.refresh(cx);
    const t = theme(), f = this.file;
    return v_flex().id("scratchpads").size_full().min_h(0).overflow_hidden().rounded(10).bg(t.background).border_1().border_color(t.border)
      .text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => { this.width = size.width / settings().zoom; cx.notify(); })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(f), (el) => el.child(div().id("sp-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => this.show(null, cx)).child("←")))
        .child(div().font_semibold().child("Scratchpad"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(f ? f.rel : `${this.sessions.length} session${this.sessions.length === 1 ? "" : "s"}`))
        .when(Boolean(f), (el) => el.child(div().id("sp-ext").flex_none().text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click(() => exec("xdg-open", [`${f.dir}/${f.rel}`])).child("Open"))))
      .when(!f, (el) => el.child(v_flex().id("sp-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.tree(t))
        .when(!this.sessions.length, (el) => el.child(div().p(8).text_size(12).text_color(t.dim)
          .child(this.error || (this.resolving && !this.addresses ? "Looking for sessions…" : "No Claude Code session in this space"))))))
      .when(Boolean(f), (el) => el.child(this.previewView(t)));
  }

  async close() {
    this.preview?.code?.release();
  }
}
