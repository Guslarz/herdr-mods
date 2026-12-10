// Lightweight syntax coloring for diff lines: a per-language scanner that splits a line
// into spans {start, end, cls}. State (an open block comment, a multi-line string, a Markdown
// fence) carries from one line to the next, so callers keep one state per side of the diff.

const words = (s) => new Set(s.split(/\s+/).filter(Boolean));

const JAVA_KW = words(`abstract assert boolean break byte case catch char class const continue default do double else enum
  extends final finally float for goto if implements import instanceof int interface long native new package private protected
  public return short static strictfp super switch synchronized this throw throws transient try void volatile while var record
  sealed permits yield`);
const TS_KW = words(`abstract any as async await boolean break case catch class const constructor continue debugger declare default
  delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is
  keyof let module namespace never new null number object of override package private protected public readonly return satisfies
  set static string super switch symbol this throw true try type typeof undefined unique unknown var void while with yield`);
const PY_KW = words(`and as assert async await break class continue def del elif else except False finally for from global if import
  in is lambda None nonlocal not or pass raise return True try while with yield match case self cls`);
const CONST = words("true false null undefined None True False");

const LANGS = {
  java: { line: ["//"], block: [["/*", "*/"]], strings: ['"', "'"], multi: ['"""'], kw: JAVA_KW, types: true,
    extra: [[/@[A-Za-z_][\w.]*/y, "attr"]] },
  ts: { line: ["//"], block: [["/*", "*/"]], strings: ['"', "'"], multi: ["`"], kw: TS_KW, types: true,
    extra: [[/@[A-Za-z_][\w.]*/y, "attr"]] },
  py: { line: ["#"], strings: ['"', "'"], multi: ['"""', "'''"], kw: PY_KW, types: true,
    extra: [[/@[A-Za-z_][\w.]*/y, "attr"]] },
  css: { block: [["/*", "*/"]], strings: ['"', "'"], css: true },
  scss: { line: ["//"], block: [["/*", "*/"]], strings: ['"', "'"], css: true },
  json: { strings: ['"'], json: true },
  html: { block: [["<!--", "-->"]], strings: ['"', "'"], html: true },
};
const EXT = { java: "java", ts: "ts", tsx: "ts", mts: "ts", cts: "ts", js: "ts", mjs: "ts", cjs: "ts", jsx: "ts",
  py: "py", css: "css", scss: "scss", sass: "scss", less: "scss", json: "json", jsonc: "json", html: "html", htm: "html", xml: "html", svg: "html",
  md: "md", markdown: "md" };

// The language key for a path, or null when it is not colored.
export const languageOf = (path) => EXT[/\.([^./]+)$/.exec(path ?? "")?.[1]?.toLowerCase()] ?? null;
export const initialState = () => ({});

// Colors per span class, from the shell theme (works in light and dark themes).
export const syntaxColors = (t) => ({
  keyword: t.ansi5, string: t.ansi2, comment: t.dim, number: t.ansi3, type: t.ansi4, attr: t.ansi6,
  prop: t.ansi6, tag: t.ansi4, func: t.ansi4, heading: t.ansi4, code: t.ansi2, link: t.ansi6, punct: t.dim,
});

const NUM = /(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)[lLfFdDnN]?/y;
const CSS_NUM = /-?(?:\d+\.?\d*|\.\d+)(?:%|[a-zA-Z]+)?/y;
const HEX = /#[\da-fA-F]{3,8}\b/y;

function scanCode(text, lang, st) {
  const spec = LANGS[lang], out = [], n = text.length;
  const push = (start, end, cls) => { if (end > start) out.push({ start, end, cls }); };
  let i = 0;
  // Continue an open block comment or multi-line string.
  if (st.close) {
    const end = text.indexOf(st.close, 0);
    if (end < 0) { push(0, n, st.cls); return out; }
    push(0, end + st.close.length, st.cls); i = end + st.close.length; st.close = null; st.cls = null;
  }
  const at = (s) => text.startsWith(s, i);
  const sticky = (re) => { re.lastIndex = i; const m = re.exec(text); return m ? m[0].length : 0; };
  // In HTML, text outside tags stays plain; inTag marks we are between < and >.
  let inTag = false;
  while (i < n) {
    const c = text[i];
    if (spec.line?.some(at)) { push(i, n, "comment"); break; }
    const block = spec.block?.find(([o]) => at(o));
    if (block) {
      const end = text.indexOf(block[1], i + block[0].length);
      if (end < 0) { push(i, n, "comment"); st.close = block[1]; st.cls = "comment"; break; }
      push(i, end + block[1].length, "comment"); i = end + block[1].length; continue;
    }
    const multi = spec.multi?.find(at);
    if (multi) {
      const end = text.indexOf(multi, i + multi.length);
      if (end < 0) { push(i, n, "string"); st.close = multi; st.cls = "string"; break; }
      push(i, end + multi.length, "string"); i = end + multi.length; continue;
    }
    if (spec.html && !inTag && c !== "<") {
      const next = text.indexOf("<", i); const stop = next < 0 ? n : next;
      i = stop; continue;
    }
    if (spec.strings?.includes(c) && (!spec.html || inTag)) {
      let j = i + 1;
      while (j < n && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      const end = Math.min(n, j + 1);
      // A JSON key is a string followed by a colon.
      const key = spec.json && /^\s*:/.test(text.slice(end));
      push(i, end, key ? "prop" : "string"); i = end; continue;
    }
    if (spec.html) {
      if (c === "<") {
        const m = /^<\/?[A-Za-z][\w:.-]*/.exec(text.slice(i)) ?? /^<[!?][\w-]*/.exec(text.slice(i));
        if (m) { push(i, i + m[0].length, "tag"); i += m[0].length; inTag = true; continue; }
        i++; continue;
      }
      if (c === ">" || (c === "/" && text[i + 1] === ">")) { const len = c === "/" ? 2 : 1; push(i, i + len, "tag"); i += len; inTag = false; continue; }
      const m = /^[\w:@.#\[\]()*-]+/.exec(text.slice(i));
      if (m) { push(i, i + m[0].length, "attr"); i += m[0].length; continue; }
      i++; continue;
    }
    if (spec.css) {
      if (c === "@") { const len = sticky(/@[\w-]+/y); push(i, i + len, "keyword"); i += len || 1; continue; }
      if (c === "$" || (c === "-" && text[i + 1] === "-")) { const len = sticky(/(?:\$|--)[\w-]+/y); if (len) { push(i, i + len, "attr"); i += len; continue; } }
      if (c === "#") { const len = sticky(HEX); if (len) { push(i, i + len, "number"); i += len; continue; } }
      if (/[\d.-]/.test(c) && !/[\w-]/.test(text[i - 1] ?? "")) { const len = sticky(CSS_NUM); if (len && /\d/.test(text.slice(i, i + len))) { push(i, i + len, "number"); i += len; continue; } }
      const w = /^[A-Za-z_-][\w-]*/.exec(text.slice(i));
      if (w) {
        const after = text.slice(i + w[0].length);
        // A property: a name followed by a colon, unless a block opens before the declaration ends (a:hover {).
        if (/^\s*:/.test(after) && !/^[^;}]*\{/.test(after)) push(i, i + w[0].length, "prop");
        else if (text[i - 1] === "." || text[i - 1] === "&") push(i, i + w[0].length, "type");
        else if (/^\(/.test(after)) push(i, i + w[0].length, "func");
        i += w[0].length; continue;
      }
      i++; continue;
    }
    if (spec.json) {
      if (/[-\d]/.test(c)) { const len = sticky(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y); if (len) { push(i, i + len, "number"); i += len; continue; } }
      const w = /^[a-z]+/.exec(text.slice(i));
      if (w) { if (CONST.has(w[0])) push(i, i + w[0].length, "keyword"); i += w[0].length; continue; }
      i++; continue;
    }
    const ex = spec.extra?.find(([re]) => sticky(re) > 0);
    if (ex && !/\w/.test(text[i - 1] ?? "")) { const len = sticky(ex[0]); push(i, i + len, ex[1]); i += len; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      const w = /^[A-Za-z_$][\w$]*/.exec(text.slice(i))[0];
      if (spec.kw.has(w)) push(i, i + w.length, CONST.has(w) ? "number" : "keyword");
      else if (spec.types && /^[A-Z]/.test(w) && /[a-z]/.test(w)) push(i, i + w.length, "type");
      else if (/^\s*\(/.test(text.slice(i + w.length))) push(i, i + w.length, "func");
      i += w.length; continue;
    }
    if (/\d/.test(c)) { const len = sticky(NUM); push(i, i + len, "number"); i += len || 1; continue; }
    i++;
  }
  return out;
}

function scanMarkdown(text, st) {
  const n = text.length;
  if (/^\s*(```|~~~)/.test(text)) { st.fence = !st.fence; return [{ start: 0, end: n, cls: "code" }]; }
  if (st.fence) return [{ start: 0, end: n, cls: "code" }];
  if (/^#{1,6}\s/.test(text)) return [{ start: 0, end: n, cls: "heading" }];
  if (/^\s*>/.test(text)) return [{ start: 0, end: n, cls: "comment" }];
  const out = [];
  const list = /^\s*(?:[-*+]|\d+[.)])\s/.exec(text);
  if (list) out.push({ start: 0, end: list[0].length, cls: "keyword" });
  const re = /`[^`]+`|\*\*[^*]+\*\*|\[[^\]]*\]\([^)]*\)|<https?:[^>]+>/g;
  let m;
  while ((m = re.exec(text))) {
    const cls = m[0][0] === "`" ? "code" : m[0][0] === "*" ? "keyword" : "link";
    if (m.index >= (out.at(-1)?.end ?? 0)) out.push({ start: m.index, end: m.index + m[0].length, cls });
  }
  return out;
}

// Spans for one line; updates st in place.
export function tokenize(text, lang, st) {
  if (!lang || !text) return [];
  try { return lang === "md" ? scanMarkdown(text, st) : scanCode(text, lang, st); }
  catch { return []; }
}
