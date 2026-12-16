/**
 * MdGfm: CommonMark plus GitHub Flavored Markdown for every text box of a board, read by a real parser
 * (micromark through mdast-util-from-markdown, with the GFM extensions: tables, task lists, strikethrough, autolink literals,
 * footnotes) instead of line patterns. One parse serves two surfaces, so they can never read a text two ways:
 *
 *   - `renderGfm(md, opts)` draws it as HTML: the Preview of a reply box, a drawer message, a sent reply. Pure, no file, no
 *     network, so it runs in the page (shared/mdclient.ts) and in a test alike.
 *   - `sourceHtml(md)` draws the SOURCE itself, every character kept, with each construct styled where it was typed and its
 *     markers dimmed: the live box of shared/mdlive.js. Its textContent is the text exactly.
 *
 * Safety is the board's, not the parser's: raw HTML is never passed through (it is written as text, then the allowlist of
 * render/MarkdownPreview.ts restores the handful of tags it permits), every href goes through `hrefSafe` and every picture
 * through `imageRefusal` (shared/mdcore.ts). A fenced or indented code block becomes whatever the caller's `fence` draws.
 */
import { fromMarkdown } from "mdast-util-from-markdown"
import { gfmFromMarkdown } from "mdast-util-gfm"
import { gfm } from "micromark-extension-gfm"
import { endQuotes } from "./mdchat.ts"
import { alignNumbers, escapeHtml, hrefSafe, imageHtml } from "./mdcore.ts"

// the mdast nodes are read structurally: a node has a type, maybe children, maybe a value and a position
type Pos = { start: { offset?: number }; end: { offset?: number } }
type Node = { type: string; children?: Node[]; value?: string; position?: Pos; [k: string]: unknown }

export type GfmOptions = {
  /** a fenced or indented code block: `lang` is the info string's first word ("" when none), `raw` the code */
  fence: (lang: string, raw: string) => string
  /** a soft line break inside a paragraph is kept as a `<br>`, as a chat message has them */
  breaks?: boolean
  /** the class of the div a table sits in (default `wrap`) */
  tableClass?: string
}

/** The text's tree. YAML frontmatter is metadata and is not content: the caller strips it when it means to. */
export function parseGfm(md: string): Node {
  return fromMarkdown(md, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as unknown as Node
}

const kids = (n: Node) => n.children ?? []

/** The plain text of a node (a cell's words, an image's alt), no markup. */
function plainText(n: Node): string {
  if (typeof n.value === "string" && n.type !== "html") return n.value
  if (n.type === "html") return n.value ?? ""
  if (n.type === "break") return "\n"
  return kids(n).map(plainText).join("")
}

/** The markdown as HTML. `md` is the text as written; CRLF counts as LF. */
export function renderGfm(md: string, opts: GfmOptions): string {
  const tree = parseGfm(md.replace(/\r\n?/g, "\n"))
  const src = md.replace(/\r\n?/g, "\n")
  // reference links and pictures resolve against the definitions anywhere in the text
  const defs = new Map<string, { url: string; title?: string }>()
  const notes: Node[] = []
  const walk = (n: Node) => {
    if (n.type === "definition") defs.set(String(n.identifier).toLowerCase(), { url: String(n.url ?? ""), title: (n.title as string) ?? undefined })
    if (n.type === "footnoteDefinition") notes.push(n)
    kids(n).forEach(walk)
  }
  walk(tree)
  const noteIds = notes.map((n) => String(n.identifier).toLowerCase())

  const inl = (ns: Node[]): string => ns.map(inline).join("")
  function link(url: string, title: string | undefined, body: string): string {
    return `<a href="${escapeHtml(hrefSafe(url))}"${title ? ` title="${escapeHtml(title)}"` : ""}>${body}</a>`
  }
  function image(url: string, alt: string, title: string | undefined): string {
    return imageHtml(escapeHtml(alt), escapeHtml(url), title ? escapeHtml(title) : undefined)
  }
  function inline(n: Node): string {
    switch (n.type) {
      case "text": {
        const t = escapeHtml(n.value ?? "")
        return opts.breaks ? t.replace(/\n/g, "<br>\n") : t
      }
      case "emphasis": return `<em>${inl(kids(n))}</em>`
      case "strong": return `<strong>${inl(kids(n))}</strong>`
      case "delete": return `<del>${inl(kids(n))}</del>`
      case "inlineCode": return `<code>${escapeHtml(n.value ?? "")}</code>`
      case "break": return "<br>\n"
      // raw HTML is text; the allowlist pass of the caller restores what it permits
      case "html": return escapeHtml(n.value ?? "")
      case "link": return link(String(n.url ?? ""), n.title as string | undefined, inl(kids(n)))
      case "image": return image(String(n.url ?? ""), String(n.alt ?? ""), n.title as string | undefined)
      case "linkReference": {
        const d = defs.get(String(n.identifier).toLowerCase())
        return d ? link(d.url, d.title, inl(kids(n))) : escapeHtml(sourceOf(n))
      }
      case "imageReference": {
        const d = defs.get(String(n.identifier).toLowerCase())
        return d ? image(d.url, String(n.alt ?? ""), d.title) : escapeHtml(sourceOf(n))
      }
      case "footnoteReference": {
        const id = String(n.identifier).toLowerCase(), k = noteIds.indexOf(id) + 1
        const slug = escapeHtml(id.replace(/[^\w-]/g, "-"))
        return k ? `<sup><a href="#fn-${slug}" id="fnref-${slug}">${k}</a></sup>` : escapeHtml(sourceOf(n))
      }
      default: return kids(n).length ? inl(kids(n)) : escapeHtml(n.value ?? "")
    }
  }
  // what the reader wrote for a node the tree could not resolve (a reference with no definition): shown as written
  function sourceOf(n: Node): string {
    const a = n.position?.start.offset, b = n.position?.end.offset
    return a != null && b != null ? src.slice(a, b) : plainText(n)
  }

  function block(n: Node, tight = false): string {
    switch (n.type) {
      case "paragraph": return tight ? inl(kids(n)) : `<p>${inl(kids(n))}</p>`
      case "heading": return `<h${n.depth}>${inl(kids(n))}</h${n.depth}>`
      case "thematicBreak": return "<hr>"
      case "blockquote": return `<blockquote>\n${blocks(kids(n))}\n</blockquote>`
      case "code": return opts.fence(String(n.lang ?? ""), n.value ?? "")
      case "html": return `<p>${escapeHtml(n.value ?? "")}</p>`
      case "list": {
        const tag = n.ordered ? "ol" : "ul"
        const start = n.ordered && n.start != null && n.start !== 1 ? ` start="${Number(n.start)}"` : ""
        const loose = !!n.spread || kids(n).some((li) => !!li.spread)
        return `<${tag}${start}>\n${kids(n).map((li) => item(li, !loose)).join("\n")}\n</${tag}>`
      }
      case "table": return table(n)
      case "definition": case "footnoteDefinition": case "yaml": return ""
      default: return kids(n).length ? blocks(kids(n)) : escapeHtml(n.value ?? "")
    }
  }
  function blocks(ns: Node[], tight = false): string {
    return ns.map((c) => block(c, tight)).filter((s) => s !== "").join("\n")
  }
  function item(li: Node, tight: boolean): string {
    const checked = li.checked
    const box = checked == null ? "" : `<input type="checkbox" disabled${checked ? " checked" : ""}> `
    const body = blocks(kids(li), tight)
    return checked == null ? `<li>${body}</li>` : `<li class="task">${box}${body}</li>`
  }
  function table(n: Node): string {
    const rows = kids(n)
    const al = ((n.align as (string | null)[]) ?? []).map((a) => a ?? "")
    const head = kids(rows[0] ?? { type: "tableRow" })
    const body = rows.slice(1).map(kids)
    // a column of numbers lines up on its right edge, with the same rule as the build's tables
    const cell = (c: Node) => sourceOf(c).replace(/^\s*\|/, "").replace(/\|\s*$/, "").trim()
    alignNumbers(head.map(cell), body.map((r) => r.map(cell)), al)
    const at = (k: number) => (al[k] ? ` align="${al[k]}"` : "")
    const th = head.map((c, k) => `<th${at(k)}>${inl(kids(c))}</th>`).join("")
    const tr = body.map((r) => `<tr>${head.map((_h, k) => `<td${at(k)}>${r[k] ? inl(kids(r[k]!)) : ""}</td>`).join("")}</tr>`).join("\n")
    return `<div class="${opts.tableClass ?? "wrap"}"><table>\n<thead><tr>${th}</tr></thead>\n${body.length ? `<tbody>\n${tr}\n</tbody>\n` : ""}</table></div>`
  }

  let html = blocks(kids(tree))
  if (notes.length) {
    const lis = notes.map((d) => {
      const slug = escapeHtml(String(d.identifier).toLowerCase().replace(/[^\w-]/g, "-"))
      return `<li id="fn-${slug}">${blocks(kids(d), true)} <a href="#fnref-${slug}" aria-label="back to the text">↩</a></li>`
    })
    html += `\n<section class="footnotes"><ol>\n${lis.join("\n")}\n</ol></section>`
  }
  return html
}

/** One line of inline markdown (a `<summary>`), without the paragraph around it. */
export function renderGfmInline(md: string, opts: GfmOptions): string {
  return renderGfm(md, opts).replace(/^<p>([\s\S]*)<\/p>$/, "$1")
}

// ---------------------------------------------------------------------------------------------------------------------
// The source, styled where it was typed

const esc = (s: string) => escapeHtml(s)
/** a marker: on screen, dimmed */
const mark = (s: string) => (s ? `<span class="md-m">${esc(s)}</span>` : "")

/** the class a node's span wears in the live box; a node with none is drawn by its children alone */
const CLASS: Record<string, (n: Node) => string> = {
  heading: (n) => `md-h md-h${n.depth}`,
  blockquote: () => "md-q",
  code: () => "md-pre",
  thematicBreak: () => "md-hr",
  listItem: (n) => (n.checked == null ? "md-li" : `md-li md-task${n.checked ? " md-done" : ""}`),
  emphasis: () => "md-i",
  strong: () => "md-b",
  delete: () => "md-del",
  inlineCode: () => "md-code",
  link: () => "md-a",
  linkReference: () => "md-a",
  image: () => "md-a md-img",
  imageReference: () => "md-a md-img",
  footnoteReference: () => "md-a md-fn",
  definition: () => "md-def",
  footnoteDefinition: () => "md-def",
  html: () => "md-html",
  table: () => "md-table",
  tableRow: () => "md-tr",
  tableCell: () => "md-td",
  break: () => "md-br",
}

/** @mentions in plain text keep the accent they had: a word that starts the text or follows a space or a parenthesis */
const AT = /(^|[\s(])(@[\w.-]+)/g
function textHtml(s: string): string {
  let out = "", last = 0
  for (const m of s.matchAll(AT)) {
    const at = m.index! + m[1]!.length
    out += esc(s.slice(last, at)) + `<span class="md-at">${esc(m[2]!)}</span>`
    last = at + m[2]!.length
  }
  return out + esc(s.slice(last))
}

/**
 * The text as the live box draws it: the source exactly (its textContent is `md`), each construct in a span of its class,
 * markers dimmed. `highlight(code, lang)` colours a fenced block's code when given (it must keep the code's text), and is
 * used only where the code is plain lines (not inside a quote or a list, whose prefixes are part of the source there).
 */
export function sourceHtml(md: string, highlight?: (code: string, lang: string) => string): string {
  const src = String(md)
  // a line typed right after a quote ends it (#1238): the parse reads the text with that blank line, and every offset of the
  // tree is mapped back to the typed text, so the box still holds the source exactly
  const { text: parsed, inserted } = endQuotes(src)
  let tree: Node
  try { tree = parseGfm(parsed) } catch { return esc(src) }
  const back = (p: number | undefined) => (p == null ? p : p - inserted.filter(i => i < p).length)
  const off = (n: Node, end: boolean) => back(end ? n.position?.end.offset : n.position?.start.offset)

  // the gaps between a node's children: markers, unless the node is a text container whose gaps are plain
  function gap(parent: Node, s: string, depth: number, first: boolean): string {
    if (!s) return ""
    switch (parent.type) {
      case "root": case "list": case "footnoteDefinition": return esc(s)
      // between a table's rows: the line breaks and the delimiter row (`|:--|--:|`), a marker
      case "table": return mark(s)
      case "listItem": {
        // the item's first gap holds its marker, and a task's box with it: `- [x] `
        const m = first ? /^(\s*)(\S+(?:[ \t]+\[[ xX]\])?)([\s\S]*)$/.exec(s) : null
        return m ? quoteMarks(m[1]!, depth) + `<span class="md-bullet">${esc(m[2]!)}</span>` + quoteMarks(m[3]!, depth) : quoteMarks(s, depth)
      }
      case "tableRow": case "tableCell": return mark(s)
      case "blockquote": return quoteMarks(s, depth)
      default: return quoteMarks(s, depth, true)
    }
  }
  // inside a quote, a `>` that leads a line is a marker; elsewhere a gap is plain (or all marker when `all`)
  function quoteMarks(s: string, depth: number, all = false): string {
    if (!depth) return all ? mark(s) : esc(s)
    return s.split(/((?:^|\n)[ \t]*(?:>[ \t]?)+)/).map((p, i) => (i % 2 ? (p.startsWith("\n") ? "\n" + mark(p.slice(1)) : mark(p)) : all ? mark(p) : esc(p))).join("")
  }

  function node(n: Node, depth: number): string {
    const a = off(n, false)!, b = off(n, true)!
    const cls = CLASS[n.type]?.(n)
    const d = depth + (n.type === "blockquote" ? 1 : 0)
    let inner: string
    // a text node inside a quote spans its lazy lines too: their leading `>` is a marker there
    if (n.type === "text") inner = depth ? quoteMarks(src.slice(a, b), depth) : textHtml(src.slice(a, b))
    else if (n.type === "code") inner = code(n, a, b, depth)
    else if (n.type === "inlineCode") inner = inlineCode(src.slice(a, b))
    else if (n.type === "html" || n.type === "definition") inner = esc(src.slice(a, b))
    else if (n.type === "thematicBreak" || n.type === "break") inner = mark(src.slice(a, b))
    else if (n.type === "link" && kids(n).length === 1 && kids(n)[0]!.type === "text" && off(kids(n)[0]!, false) === a && off(kids(n)[0]!, true) === b) inner = `<span class="md-url">${esc(src.slice(a, b))}</span>`
    else {
      let at = a, first = true
      inner = ""
      for (const c of kids(n)) {
        const ca = off(c, false), cb = off(c, true)
        if (ca == null || cb == null || ca < at) continue
        inner += gap(n, src.slice(at, ca), d, first) + node(c, d)
        at = cb; first = false
      }
      const tail = src.slice(at, b)
      // a link's tail is `](url "title")`: the address keeps its colour
      if ((n.type === "link" || n.type === "image") && /^\]\(/.test(tail)) inner += mark("](") + `<span class="md-url">${esc(tail.slice(2, -1))}</span>` + mark(")")
      else inner += gap(n, tail, d, first)
    }
    return cls ? `<span class="${cls}">${inner}</span>` : inner
  }
  function inlineCode(s: string): string {
    const m = /^(`+)([\s\S]*?)(`+)$/.exec(s)
    return m ? mark(m[1]!) + esc(m[2]!) + mark(m[3]!) : esc(s)
  }
  // a fenced block: its fence lines dimmed, its code coloured when it stands on plain lines; an indented block as written
  function code(n: Node, a: number, b: number, depth: number): string {
    const s = src.slice(a, b)
    const f = /^([ \t]*)(`{3,}|~{3,})([^\n]*)(\n?)/.exec(s)
    if (!f) return esc(s)
    const head = f[0]!
    const rest = s.slice(head.length)
    const close = /(^|\n)([ \t]*(?:`{3,}|~{3,})[ \t]*)$/.exec(rest)
    const body = close ? rest.slice(0, close.index + close[1]!.length) : rest
    const closer = close ? close[2]! : ""
    const lang = String(n.lang ?? "").toLowerCase()
    const plainLines = depth === 0 && !/^[ \t]/.test(f[1]!)
    const bodyHtml = highlight && lang && plainLines ? highlight(body, lang) : esc(body)
    return `<span class="md-fence">${esc(f[1]!)}${mark(f[2]! + f[3]!)}</span>${f[4]!}${bodyHtml}${closer ? `<span class="md-fence">${mark(closer)}</span>` : ""}`
  }

  let out = "", at = 0
  for (const c of kids(tree)) {
    const ca = off(c, false), cb = off(c, true)
    if (ca == null || cb == null || ca < at) continue
    out += esc(src.slice(at, ca)) + node(c, 0)
    at = cb
  }
  return out + esc(src.slice(at))
}
