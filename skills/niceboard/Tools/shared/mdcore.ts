/**
 * MdCore: the pure part of the board's markdown renderer: no file, no process, no network, so the same code runs at build time
 * (render/RenderMarkdown.ts) and in the page (shared/mdclient.ts, the Source / Preview tab of a `board-reply`, whose text only
 * exists at runtime). It escapes all raw HTML and neutralises `javascript:` links; what a fenced block becomes is the caller's
 * (`fence`), because a build highlights code and draws diagrams and a page does neither.
 */
import { escapeHtml } from "../render/escape.ts"
export { escapeHtml }

/**
 * A URL scheme that may go into an `href`.
 *
 * **An allowlist, not a denylist**, because a denylist is bypassed by case, by a space, by an
 * entity; nobody can enumerate what a browser will accept one day. What is relative, an anchor,
 * or carries a known scheme passes; the rest becomes inert.
 */
export function hrefSafe(url: string): string {
  // A URL parser drops leading C0 controls and spaces before it reads the scheme, so `\x01javascript:` is `javascript:` to a browser
  // and nothing to the test below: a URL that starts with one is refused outright.
  if (/^[\u0000- ]/.test(url)) return "#";
  // `//host/x` and `\\host\x` are another host written without a scheme (a browser reads the backslashes as slashes): neither is a relative link
  if (/^[\\/]{2}/.test(url)) return "#";
  const u = url.trim();
  // A scheme is what precedes the first `:` before any `/`, `?` or `#`.
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(u);
  if (!m) return u; // relative or an anchor: nothing to allow
  return ["http", "https", "mailto", "ftp"].includes(m[1]!.toLowerCase()) ? u : "#";
}

/**
 * An image source a page may show: https, or a relative path that stays inside the board's folder (the rule of a decision
 * card's `image`, Board.ts). Anything else is refused: another scheme (`data:`, `javascript:`, `file:`, plain `http:`), a
 * protocol-relative `//host`, an absolute `/path`, a backslash, a quote or an angle bracket (nothing may leave the attribute),
 * and a `..` that climbs out of the folder, in its plain or its percent-encoded form. Returns the reason, or null when the
 * source is fine. A function of the text only: the file is not read, and no network is touched.
 */
export function imageRefusal(raw: string): string | null {
  const src = raw.trim()
  if (!src) return "no source"
  let decoded = src
  try { decoded = decodeURIComponent(src) } catch { return "a malformed percent-encoding" }
  for (const s of [src, decoded]) {
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f"<>`\\]/.test(s)) return "a character a path cannot hold (a quote, a bracket, a backslash or a control)"
  }
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(src)
  if (scheme) {
    if (scheme[1]!.toLowerCase() !== "https") return `the scheme ${scheme[1]!.toLowerCase()}: only https and a relative path are accepted`
    try { return new URL(src).hostname ? null : "an https address with no host" } catch { return "a malformed https address" }
  }
  if (/^[\\/]{2}/.test(decoded) || /^\/\//.test(src)) return "a protocol-relative address"
  if (src.startsWith("/") || decoded.startsWith("/")) return "an absolute path: the image must sit beside the board"
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)) return "a scheme hidden in a percent-encoding"
  // the path stays inside the folder: no `..` may take it above where it started, in either spelling.
  // Only the path is judged: what follows a `?` or a `#` is a query or a fragment, not a place on disk.
  for (const s of [src, decoded]) {
    let depth = 0
    for (const seg of s.replace(/[?#].*$/s, "").split("/")) {
      if (seg === "" || seg === ".") continue
      if (seg === "..") { if (--depth < 0) return "a path that leaves the board's folder" } else depth++
    }
  }
  return null
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" }
const unescapeHtml = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m]!)

/**
 * A picture as the board draws it, from its alt text, source and title already HTML-escaped: zoomable when its source passes
 * `imageRefusal`, otherwise its alt text with the reason in a title, so a board never shows a hole where a picture was asked for.
 */
export function imageHtml(alt: string, src: string, title?: string): string {
  const why = imageRefusal(unescapeHtml(src))
  const t = title ? ` title="${title}"` : ""
  return why
    ? `<span class="md-img-refused" title="image refused: ${why.replace(/"/g, "'")}">${alt || "image"}</span>`
    : `<span class="md-img" data-zoom data-zoom-html data-caption="${alt}" aria-label="zoom image: ${alt || "picture"}"><img src="${src}" alt="${alt}"${t} loading="eager"></span>`
}

/** Code spans are pulled out first so nothing inside them is treated as markup. */
export function inline(raw: string): string {
  // NUL marks the pieces set aside below: a NUL typed into the text would pose as one of them and pull another piece in (pm#149)
  raw = raw.replace(/\0/g, "")
  const spans: string[] = []
  let s = raw.replace(/`([^`]+)`/g, (_m, code) => {
    spans.push(`<code>${escapeHtml(code)}</code>`)
    return `\0${spans.length - 1}\0`
  })
  s = escapeHtml(s)
  // The URL goes through `hrefSafe` WHEN THE ATTRIBUTE IS BUILT. The escaping above is not enough:
  // it handles text, and `javascript:alert(1)` contains nothing to escape.
  // An image goes first, so `[![alt](src)](url)` is a link around a picture. It is checked on the text as written, and what
  // is refused stays on the page as its alt text with the reason in a title: a board never shows a hole where a picture was asked for.
  // The finished HTML is set aside like a code span: no later pass (link, bold, emphasis) may read into its attributes, or
  // `![x [y](a.png) z](q/onclick=alert)` would turn its own caption into a tag (pm#146).
  s = s.replace(/!\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+&quot;((?:(?!&quot;).)*)&quot;)?\)/g, (_m, rawAlt: string, src: string, title: string | undefined) => {
    // a code span in the alt is its plain text there: its markup has no place in an attribute
    const plain = (x: string) => x.replace(/\0(\d+)\0/g, (_x, i: string) => (spans[Number(i)] ?? "").replace(/<[^>]*>/g, ""))
    const alt = plain(rawAlt)
    spans.push(imageHtml(alt, src, title ? plain(title) : undefined))
    return `\0${spans.length - 1}\0`
  })
  // a URL that holds a piece set aside (a picture, a code span) is not a URL: the link stays as written, or the piece's HTML would land in `href`
  // The link's own tags are set aside too: the bold and emphasis passes below read the link text, never the `href`.
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, texte: string, url: string) => {
    if (url.includes("\0")) return m
    spans.push(`<a href="${hrefSafe(url)}">`, "</a>")
    return `\0${spans.length - 2}\0${texte}\0${spans.length - 1}\0`
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
  return s.replace(/\0(\d+)\0/g, (_m, i) => spans[Number(i)]!)
}

function row(line: string): string[] {
  return line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim())
}

const isDivider = (l: string) => /^\|?[\s:-]*-[\s|:-]*\|?$/.test(l) && l.includes("-")

/** The lines the renderer reads: line endings normalised and a leading YAML frontmatter block (metadata, not content) dropped. */
export function coreLines(md: string): string[] {
  return md.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").split("\n")
}

/**
 * The body as the renderer's own block classifier reads it: runs of consecutive lines, each fenced or prose, over `coreLines`.
 * It asks renderCore where its fences are, so a rule of the renderer (a table row that holds backticks, a frontmatter that
 * holds a fence) can never be copied by hand and drift. A fenced run holds its opening line, its lines and its closing line.
 */
export function fenceRuns(md: string): { fenced: boolean; lines: string[] }[] {
  const lines = coreLines(md), spans: [number, number][] = []
  renderCore(md, () => "", { onFence: (from, to) => spans.push([from, to]) })
  const runs: { fenced: boolean; lines: string[] }[] = []
  let at = 0
  for (const [from, to] of spans) {
    if (from > at) runs.push({ fenced: false, lines: lines.slice(at, from) })
    runs.push({ fenced: true, lines: lines.slice(from, to) })
    at = to
  }
  if (at < lines.length) runs.push({ fenced: false, lines: lines.slice(at) })
  return runs
}

/** A cell that is one number: an optional sign and currency, digits with a space for thousands, a comma or a point for decimals, an optional % or currency after. A version, a date, a range or an id is text. */
const NUMBER = /^[+\-−]?[$€£]?\d+(?:[   ]\d{3})*(?:[.,]\d+)?[  ]?(?:%|[$€£])?$/

/** A header that names an identifier, not a quantity: its digits (2026, 8080, 4812) stay text. Cheap on purpose: a hint, not a type system. */
const IDENTIFIER_HEAD = /(?:^|[\s_-])(?:ids?|pid|pr|mr|years?|ann[ée]es?|an|port|code|zip|postal|phone|t[ée]l(?:[ée]phone)?|num(?:ber|[ée]ro)?|n[°º]|no\.?|#)(?:$|[\s_-])/i

/** A cell with a leading zero before another digit (007, 02134) is an id or a code; 0 and 0,5 are numbers. */
const ZERO_PADDED = /^[+\-−]?[$€£]?0\d/

/** A GFM divider row's cells as the alignment each asks for: `:--` left, `--:` right, `:-:` centre, a plain `---` none. */
function aligns(divider: string): string[] {
  return row(divider).map((c) => (c.startsWith(":") && c.endsWith(":") && c.length > 1 ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : ""))
}

/**
 * A column the divider row left plain, whose every body cell is a number, lines up on its right edge; `:---` and `:-:` are kept.
 * A year, a port or an id is digits but not a quantity: a header that names one, or a zero-padded cell (007), keeps the column text.
 * `head` and `body` are the cells as written (their markdown source), `al` the divider's alignments, filled in place.
 * Shared by this renderer and the CommonMark one (shared/mdgfm.ts), so a table lines up the same everywhere.
 */
export function alignNumbers(head: string[], body: string[][], al: string[]): void {
  for (let k = 0; k < head.length; k++) {
    const col = body.map((r) => r[k] ?? "").filter((c) => c.trim())
    const bare = (c: string) => c.replace(/^[*_`]+|[*_`]+$/g, "").trim()
    if (!al[k] && col.length && !IDENTIFIER_HEAD.test(bare(head[k] ?? "")) && col.every((c) => NUMBER.test(bare(c)) && !ZERO_PADDED.test(bare(c)))) al[k] = "right"
  }
}

/**
 * A fenced block as html (`breaks: true` keeps a line break inside a paragraph, as a chat message has them): `lang` is whatever followed the backticks, `raw` the lines between the fences.
 * A table sits in a div of class `tableClass` (default `wrap`, which the build's stylesheet scrolls sideways); a chat bubble passes its own, because `.wrap` is also the page column of a board. */
export function renderCore(md: string, fenceHtml: (lang: string, raw: string) => string, opts: { breaks?: boolean; tableClass?: string; onFence?: (from: number, to: number) => void } = {}): string {
  const lines = coreLines(md)
  const out: string[] = []
  let i = 0

  // A list item is a marker at some indent. A tab counts as four columns. A line indented deeper than the
  // item above it opens a sublist inside that item's <li>, to any depth, ordered or unordered.
  const ITEM = /^([ \t]*)([-*]|\d+\.)\s+(.*)$/
  const indentOf = (ws: string) => ws.replace(/\t/g, "    ").length
  const listAt = (): string => {
    const first = lines[i]!.match(ITEM)!
    const base = indentOf(first[1]!)
    const ordered = /\d/.test(first[2]!)
    const items: string[] = []
    while (i < lines.length) {
      const m = lines[i]!.match(ITEM)
      if (!m || indentOf(m[1]!) < base || /\d/.test(m[2]!) !== ordered) break
      const own = indentOf(m[1]!)
      i++
      let body = inline(m[3]!)
      while (i < lines.length) {
        const c = lines[i]!.match(ITEM)
        if (!c || indentOf(c[1]!) <= own) break
        body += `\n${listAt()}`
      }
      items.push(`<li>${body}</li>`)
    }
    const tag = ordered ? "ol" : "ul"
    return `<${tag}>\n${items.join("\n")}\n</${tag}>`
  }

  while (i < lines.length) {
    const line = lines[i]!

    if (!line.trim()) { i++; continue }

    // Fenced block. Mermaid stays legible as a pre rather than being interpreted.
    // The fence accepts anything that is not a space, not only `\w`. That is not a gratuitous
    // widening: under `\w*` the language COULD not carry a quote, so the raw interpolation below
    // was safe by accident, and a test written against it passed without proving anything. Safety
    // is now carried by `escapeHtml` when the attribute is built, the one place where it survives
    // a rewritten fence.
      const fence = line.match(/^(`{3,})([^\s`]*)/)
    if (fence) {
      const lang = fence[2] ?? ""
      const from = i
      // a fence of four backticks holds fences of three (the pad page's copy block is one), and closes on a fence at least as long
      const closer = new RegExp("^`{" + fence[1]!.length + ",}\\s*$")
      i++
      const body: string[] = []
      while (i < lines.length && !closer.test(lines[i]!)) { body.push(lines[i]!); i++ }
      i++
      opts.onFence?.(from, Math.min(i, lines.length))
      const raw = body.join("\n")
      out.push(fenceHtml(lang, raw))
      continue
    }

    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) { out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`); i++; continue }

    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { out.push("<hr>"); i++; continue }

    if (/^\s*[-*]\s+/.test(line)) { out.push(listAt()); continue }
    if (/^\s*\d+\.\s+/.test(line)) { out.push(listAt()); continue }

    if (line.startsWith(">")) {
      const body: string[] = []
      while (i < lines.length && lines[i]!.startsWith(">")) {
        body.push(lines[i]!.replace(/^>\s?/, "")); i++
      }
      out.push(`<blockquote><p>${inline(body.join(" "))}</p></blockquote>`)
      continue
    }

    if (line.includes("|") && isDivider(lines[i + 1] ?? "")) {
      const head = row(line), al = aligns(lines[i + 1]!)
      i += 2
      const body: string[][] = []
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) { body.push(row(lines[i]!)); i++ }
      // a column the divider row left plain, whose every body cell is a number, lines up on its right edge; `:---` and `:-:` are kept.
      // A year, a port or an id is digits but not a quantity: a header that names one, or a zero-padded cell (007), keeps the column text.
      alignNumbers(head, body, al)
      const at = (k: number) => (al[k] ? ` align="${al[k]}"` : "")
      const th = head.map((c, k) => `<th${at(k)}>${inline(c)}</th>`).join("")
      const tr = body.map((r) => `<tr>${r.map((c, k) => `<td${at(k)}>${inline(c)}</td>`).join("")}</tr>`).join("\n")
      out.push(`<div class="${opts.tableClass ?? "wrap"}"><table>\n<thead><tr>${th}</tr></thead>\n<tbody>\n${tr}\n</tbody>\n</table></div>`)
      continue
    }

    const para: string[] = []
    // a table opens where its header row and divider row start, even straight under a paragraph line with no blank line between
    // (a chat message is written that way: "**La comparaison:**" and the table on the next line); the paragraph ends before it
    const tableAt = (k: number) => lines[k]!.includes("|") && isDivider(lines[k + 1] ?? "")
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|```|>|\s*[-*]\s|\s*\d+\.\s)/.test(lines[i]!) && !(para.length && tableAt(i))) {
      para.push(lines[i]!); i++
    }
    out.push(`<p>${opts.breaks ? para.map(inline).join("<br>\n") : inline(para.join(" "))}</p>`)
  }

  return out.join("\n")
}
