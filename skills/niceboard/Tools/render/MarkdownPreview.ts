/**
 * MarkdownPreview: the rendered view of a fenced `markdown` block, the one behind the Source / Preview toggle.
 *
 * It is not a second markdown engine. The prose goes through `render()` and `inline()` of RenderMarkdown.ts, the renderer
 * every board already uses, which escapes all raw HTML and neutralises `javascript:` links. This module adds only what a
 * forge description carries that the renderer leaves as text, and adds it in two passes:
 *
 *   1. Block pass: `<details>` / `<summary>` and blockquotes are recognised by line, each body is rendered recursively, and
 *      the rest is handed to `render()` in chunks. Fenced code is passed through untouched, so a `<details>` inside a
 *      code block stays code.
 *   2. Inline pass, on HTML the renderer already produced: the escaped spelling of an allowlisted tag is turned back into
 *      the tag. Only text nodes are touched (never an attribute, never a code span), tags are rebuilt from the exact
 *      shape matched and never copied, and every restored tag is balanced so none can bleed past the preview.
 *
 * The allowlist is the whole contract: details, summary, b, strong, em, code, br, ul, ol, li, blockquote, input
 * (checkbox, disabled), and a with an http(s) href. Anything else, an attribute included, stays escaped text, so a
 * `<script>`, an `onerror=` or a `style=` can never reach the page. Task lists (`- [ ]`) and bare http(s) addresses are
 * markdown features, drawn here by the same pass.
 */
import { escapeHtml } from "./escape.ts"

export type PreviewEngine = {
  /** RenderMarkdown's `render()`, with mermaid off and the preview toggle off. */
  render: (md: string) => string
  /** RenderMarkdown's `inline()`. */
  inline: (s: string) => string
  /** the engine reads blockquotes itself (a CommonMark parser, lazy lines and all): the block pass leaves them in the text */
  ownQuotes?: boolean
}

/** Tags a raw HTML spelling may restore; `details` and `summary` come from the block pass only. */
const PAIRED = new Set(["b", "strong", "em", "code", "ul", "ol", "li", "blockquote"])

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&")

/** An http(s) address as text, or null: the only href a raw `<a>` or a bare address may carry. */
function safeHttp(escaped: string): string | null {
  let u: URL
  try { u = new URL(unescape(escaped)) } catch { return null }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null
  if (!u.hostname) return null
  // what the URL parser normalised is what goes in the attribute, escaped again
  return escapeHtml(u.href)
}
const anchor = (href: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">`

/**
 * The inline pass. `html` is renderer output: every `<` in a text node is already `&lt;`. Walks tag by tag, so an
 * attribute (an image's alt, a link's title) is never a text node, and a code span or block is skipped whole.
 */
export function restoreAllowed(html: string): string {
  const parts = html.split(/(<[^>]*>)/)
  const out: string[] = []
  const open: string[] = [] // restored tags still open, innermost last
  let code = 0 // depth inside <code> / <pre> the renderer wrote
  let link = 0 // depth inside an <a>, the renderer's or ours
  let dropped = 0 // renderer anchors dropped because a restored anchor was open around them

  const closeTo = (name: string): string => {
    const at = open.lastIndexOf(name)
    if (at < 0) return ""
    let s = ""
    while (open.length > at) { const t = open.pop()!; s += `</${t}>`; if (t === "a") link-- }
    return s
  }

  for (const part of parts) {
    if (part.startsWith("<")) {
      // a tag the renderer wrote: keep it, and keep count of what it opens
      const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(part)
      if (m) {
        const close = m[1] === "/", name = m[2]!.toLowerCase()
        if (name === "code" || name === "pre") code = Math.max(0, code + (close ? -1 : 1))
        if (name === "a") {
          // a renderer link opening inside a restored raw anchor is dropped, label kept, with its closing tag: the outer link keeps its meaning
          if (!close && open.includes("a")) { dropped++; continue }
          if (close && dropped) { dropped--; continue }
          link = Math.max(0, link + (close ? -1 : 1))
        }
      }
      out.push(part)
      continue
    }
    if (code) { out.push(part); continue }
    out.push(restoreText(part))
  }
  return out.join("") + [...open].reverse().map((t) => `</${t}>`).join("")

  function restoreText(text: string): string {
    // escaped tags, in order of appearance; what is between them is plain text, where a bare address becomes a link
    const re = /&lt;(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:(?!&gt;|&lt;)[^])*?)\/?&gt;/g
    let res = "", at = 0
    for (const m of text.matchAll(re)) {
      res += autolink(text.slice(at, m.index))
      at = m.index! + m[0].length
      res += tag(m[0], m[1] === "/", m[2]!.toLowerCase(), m[3]!)
    }
    return res + autolink(text.slice(at))
  }

  function tag(whole: string, close: boolean, name: string, attrs: string): string {
    const a = attrs.trim()
    if (name === "br") return !close && a === "" ? "<br>" : whole
    if (name === "input") {
      if (close) return whole
      // exactly: type=checkbox, disabled, and optionally checked, in any order; nothing else
      const words = a.split(/\s+/).filter(Boolean)
      const typed = words.filter((w) => /^type=(?:&quot;checkbox&quot;|'checkbox'|checkbox)$/i.test(w)).length === 1
      const disabled = words.includes("disabled"), checked = words.includes("checked")
      const rest = words.filter((w) => !/^type=/i.test(w) && w !== "disabled" && w !== "checked")
      return typed && disabled && !rest.length ? `<input type="checkbox" disabled${checked ? " checked" : ""}>` : whole
    }
    if (name === "a") {
      if (close) return a === "" && open.includes("a") ? closeTo("a") : whole
      if (link) return whole // an anchor inside an anchor is not a link
      const m = /^href=(?:&quot;((?:(?!&quot;)[^])*)&quot;|'([^']*)')$/.exec(a)
      const href = m ? safeHttp(m[1] ?? m[2]!) : null
      if (!href) return whole
      open.push("a"); link++
      return anchor(href)
    }
    if (!PAIRED.has(name)) return whole
    if (close) return a === "" && open.includes(name) ? closeTo(name) : whole
    if (a !== "") return whole
    open.push(name)
    return `<${name}>`
  }

  function autolink(text: string): string {
    if (link || !text) return text
    return text.replace(/https?:\/\/(?:(?!&lt;|&gt;|&quot;)[^\s<>])+/g, (m) => {
      // punctuation that ends a sentence is not part of the address
      const tail = /[.,;:!?)\]]+$/.exec(m)?.[0] ?? ""
      const body = tail ? m.slice(0, -tail.length) : m
      const href = safeHttp(body)
      return href ? `${anchor(href)}${body}</a>${tail}` : m
    })
  }
}

/** `- [ ] x` and `- [x] x`: a disabled checkbox before the item's text. */
function taskLists(html: string): string {
  return html.replace(/<li>\[( |x|X)\](?= |<|$)\s?/g, (_m, c: string) =>
    `<li class="task"><input type="checkbox" disabled${c === " " ? "" : " checked"}> `)
}

/** A `<p>` the renderer opened around a restored block tag (`<p><ul>`) is unwrapped, so the markup stays valid. */
function unwrapBlocks(html: string): string {
  return html
    .replace(/<p>(\s*<(?:ul|ol|blockquote)\b)/g, "$1")
    .replace(/(<\/(?:ul|ol|blockquote)>\s*)<\/p>/g, "$1")
}

/** Every link in the preview leaves the board in a new tab and hands the target nothing: the renderer's own `<a href>` gets what ours already carry. */
const externalLinks = (html: string) => html.replace(/<a href="([^"]*)">/g, (_m, h: string) => `<a href="${h}" target="_blank" rel="noopener noreferrer">`)

/**
 * Every picture the renderer drew becomes a link to it, labelled with its alt text or its address: the preview sits in the
 * page even while Source shows, and an `<img>` there would be fetched by every reader of the board. Inside a link, the
 * picture is only its label, so a link never nests a link.
 */
const IMG = /<span class="md-img"[^>]*><img src="([^"]*)" alt="([^"]*)"[^>]*><\/span>/y
function imagesAsLinks(html: string): string {
  let out = "", link = 0, i = 0
  while (i < html.length) {
    const lt = html.indexOf("<", i)
    if (lt < 0) { out += html.slice(i); break }
    out += html.slice(i, lt)
    IMG.lastIndex = lt
    const img = IMG.exec(html)
    if (img) {
      const label = img[2] || img[1]!
      out += link ? label : `<a href="${img[1]}">${label}</a>`
      i = IMG.lastIndex
      continue
    }
    const end = html.indexOf(">", lt)
    const tag = end < 0 ? html.slice(lt) : html.slice(lt, end + 1)
    if (/^<a[\s>]/.test(tag)) link++
    else if (tag === "</a>") link = Math.max(0, link - 1)
    out += tag
    i = lt + tag.length
  }
  return out
}

const finish = (html: string) => unwrapBlocks(taskLists(externalLinks(imagesAsLinks(restoreAllowed(html)))))

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const DETAILS_OPEN = /^\s*<details(\s+open)?\s*>\s*(.*)$/i
const DETAILS_CLOSE = /^(.*?)<\/details>\s*$/i
const QUOTE = /^ {0,3}>/

/** The preview of one markdown source: `<details>`, quotes, task lists and links drawn the way forges draw them. */
export function renderPreview(md: string, engine: PreviewEngine): string {
  return blocks(md.replace(/\r\n/g, "\n").split("\n"), engine)
}

function blocks(lines: string[], E: PreviewEngine): string {
  const out: string[] = []
  let buf: string[] = []
  const flush = () => { if (buf.length) { out.push(finish(E.render(buf.join("\n")))); buf = [] } }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const fence = FENCE.exec(line)
    if (fence) {
      // code passes through whole, closing fence included
      const closer = new RegExp("^ {0,3}" + fence[1]![0] + "{" + fence[1]!.length + ",}\\s*$")
      buf.push(line); i++
      while (i < lines.length) { buf.push(lines[i]!); if (closer.test(lines[i]!)) { i++; break } i++ }
      continue
    }
    const open = DETAILS_OPEN.exec(line)
    if (open) {
      flush()
      i = details(lines, i, E, out)
      continue
    }
    if (QUOTE.test(line) && !E.ownQuotes) {
      flush()
      const inner: string[] = []
      while (i < lines.length && QUOTE.test(lines[i]!)) { inner.push(lines[i]!.replace(/^ {0,3}>\s?/, "")); i++ }
      out.push(`<blockquote>${blocks(inner, E)}</blockquote>`)
      continue
    }
    buf.push(line); i++
  }
  flush()
  return out.join("\n")
}

/** One `<details>` from its opening line to the matching close; returns the index of the line after it. */
function details(lines: string[], start: number, E: PreviewEngine, out: string[]): number {
  const first = DETAILS_OPEN.exec(lines[start]!)!
  const isOpen = !!first[1]
  const body: string[] = []
  let depth = 1, i = start + 1
  let fenceLen = 0
  const scan = (l: string) => {
    // a code fence hides its lines from the depth count
    const f = FENCE.exec(l)
    if (fenceLen) { if (f && f[1]!.length >= fenceLen && /^ {0,3}(?:`+|~+)\s*$/.test(l)) fenceLen = 0; return false }
    if (f) { fenceLen = f[1]!.length; return false }
    return true
  }
  // the opening line may already hold the whole block: <details><summary>x</summary>body</details>
  const pushLine = (l: string): boolean => {
    if (!scan(l)) { body.push(l); return false }
    if (DETAILS_OPEN.test(l)) depth++
    const close = DETAILS_CLOSE.exec(l)
    if (close) {
      depth--
      if (depth === 0) { if (close[1]!.trim()) body.push(close[1]!); return true }
    }
    body.push(l)
    return false
  }
  let done = false
  if (first[2]) done = pushLine(first[2])
  while (!done && i < lines.length) { done = pushLine(lines[i]!); i++ }

  // the summary: the first <summary>…</summary> of the body, on one line or several
  let summary = "", rest = body
  const text = body.join("\n")
  const sm = /^\s*<summary>([^]*?)<\/summary>\s*([^]*)$/i.exec(text)
  if (sm) { summary = sm[1]!.trim(); rest = sm[2]!.split("\n") }
  const sumHtml = summary ? finish(E.inline(summary.replace(/\s*\n\s*/g, " "))) : "Details"
  out.push(`<details${isOpen ? " open" : ""}><summary>${sumHtml}</summary>${blocks(rest, E)}</details>`)
  return i
}

/** A short stable id for a block, so the toggle's aria-controls points at its own panel. */
let ids = 0
export function resetPreviewIds(): void { ids = 0 }
export const nextPreviewId = (): string => `mdb${++ids}`
