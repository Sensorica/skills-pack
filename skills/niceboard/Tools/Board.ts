#!/usr/bin/env bun
/**
 * Board.ts: compile a brainstorm's markdown source into a sketch board, or into the plain
 * reference page, from the same file.
 *
 * The source is ordinary markdown. `# Title` and the paragraphs under it are the hero, every
 * `## Heading` opens a zone (`## Heading {wide}` spans the board), and fenced blocks named
 * `board-*` carry YAML for the pieces markdown cannot say: stickies, decisions, compare cards,
 * tallies, the idea callout and the sketch wall. Everything else goes through the renderer's
 * `render()`, so tables, code and links behave exactly as on any other page.
 *
 * Offline by construction: fonts, diagrams and the Excalidraw bundle are inlined. Colours come
 * from the repo the page lands in, through `resolveTheme()` in `render/projectTheme.ts`, the same rule every
 * rendered page follows. Its favicon comes from the same place, through `projectIcon.ts`, on the
 * board, the plain page and every page rendered into `.files/`.
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { COPY_SCRIPT, escapeHtml, inline, mermaidSvg, page, render } from "./render/RenderMarkdown.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./render/DiagramViewer.ts"
import { resolveTheme } from "./render/projectTheme.ts"
import { iconLink, resolveIcon, withIcon } from "./projectIcon.ts"
import { buildMeeting, isMeetingSource } from "./meeting/Meeting.ts"
import { parseMeeting } from "./meeting/parse.ts"
import { buildPR, isPRSource, parsePR, PRBoardError } from "./pr/PR.ts"

const HERE = import.meta.dir

// ── The model ─────────────────────────────────────────────────────────────────────────────────

export const STICKY_KINDS = ["risk", "habit", "works", "model", "gotcha", "idea", "fact"] as const
export type StickyKind = (typeof STICKY_KINDS)[number]
export type Sticky = { title: string; body?: string; so?: string; kind: StickyKind }
/** One option of a card: what the user picks, and what that pick changes, concretely. */
export type Option = { pick: string; effect: string }
/** A card answerable without the design doc: what is decided, each option's effect, why the lean. */
export type Decision = { q: string; context: string; options: Option[]; lean?: number; leanWhy?: string; image?: string; link?: string }
export type CompareSide = { title: string; who?: string; items: string[] }
export type Compare = { left: CompareSide; right: CompareSide; between?: string }
export type Tally = { n: string | number; label: string; pct?: number }
export type Idea = { headline: string; detail?: string }
/** The box where the user writes a message themselves (a facts page): who it goes to, in what language, and a hint. Never seeded. */
export type Reply = { to: string; lang?: string; hint?: string }
export type SeedItem = { text: string; shape?: "rectangle" | "ellipse" | "diamond" | "text"; link?: string; color?: string }
export type Sketch = { height?: string; hint?: string; seed?: SeedItem[]; library?: LibrarySpec[] }
export type LibrarySpec = SeedItem & { name: string }
/** One entry of a searchable list: a title (linked when `link` is set), a meta line, facet tags, and text searched but not shown. */
export type IndexItem = { title: string; link?: string; meta?: string; tags?: Record<string, string>; text?: string }
export type Index = { placeholder?: string; facets?: string[]; cap?: number; items: IndexItem[] }

export type Segment =
  | { kind: "markdown"; text: string }
  | { kind: "mermaid"; source: string }
  | { kind: "stickies"; items: Sticky[] }
  | { kind: "decisions"; items: Decision[] }
  | { kind: "compare"; value: Compare }
  | { kind: "tally"; items: Tally[] }
  | { kind: "idea"; value: Idea }
  | { kind: "sketch"; value: Sketch }
  | { kind: "reply"; value: Reply }
  | { kind: "index"; value: Index }

export type Zone = { title: string; wide: boolean; lede?: string; segments: Segment[] }
export type Board = { title: string; intro: Segment[]; zones: Zone[]; drawer?: boolean }

export class BoardError extends Error {}

// ── Parsing ───────────────────────────────────────────────────────────────────────────────────

const BLOCKS = ["stickies", "decisions", "compare", "tally", "idea", "sketch", "reply", "index"] as const

function fail(block: string, line: number, why: string): never {
  throw new BoardError(`board-${block} at line ${line}: ${why}`)
}

function str(v: unknown, block: string, line: number, field: string): string {
  if (typeof v === "string" && v.trim()) return v.trim()
  if (typeof v === "number") return String(v)
  fail(block, line, `"${field}" must be a non-empty string`)
}

function list(v: unknown, block: string, line: number, field = "the block"): unknown[] {
  if (Array.isArray(v) && v.length) return v
  fail(block, line, `${field} must be a non-empty YAML list`)
}

function obj(v: unknown, block: string, line: number, field: string): Record<string, unknown> {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>
  fail(block, line, `"${field}" must be a mapping`)
}

function side(v: unknown, line: number, name: string): CompareSide {
  const o = obj(v, "compare", line, name)
  return {
    title: str(o.title, "compare", line, `${name}.title`),
    who: o.who === undefined ? undefined : str(o.who, "compare", line, `${name}.who`),
    items: list(o.items, "compare", line, `${name}.items`).map((x, i) => str(x, "compare", line, `${name}.items[${i}]`)),
  }
}

/** One fenced `board-*` block, YAML-parsed and checked field by field. */
export function parseBlock(block: string, yaml: string, line: number): Segment {
  // YAML reads " #" as the start of a comment, so an unquoted "PR #10" or "on #9" silently loses
  // its tail: three labels on the first facts board came out cut. Refuse it instead.
  // lines inside a `|` or `>` block scalar are literal text, where "#" is no comment
  let blockIndent = -1
  yaml.split("\n").forEach((l, i) => {
    const indent = l.length - l.trimStart().length
    if (blockIndent >= 0) {
      if (!l.trim() || indent > blockIndent) return
      blockIndent = -1
    }
    const rest = l.trim().replace(/^-\s+/, "")
    if (!rest || rest.startsWith("#")) return
    const value = /^[\w-]+:\s*(.*)$/.exec(rest)?.[1] ?? rest
    if (/^[|>]/.test(value)) {
      blockIndent = indent + (l.trimStart().startsWith("- ") ? 2 : 0)
      return
    }
    if (/^["'[{]/.test(value)) return
    if (/\s#\d/.test(value)) fail(block, line + 1 + i, `quote this value: YAML reads " #" as a comment and cuts "${value}"`)
  })
  let data: unknown
  try {
    data = yaml.trim() ? Bun.YAML.parse(yaml) : {}
  } catch (e) {
    fail(block, line, `invalid YAML (${(e as Error).message.split("\n")[0]})`)
  }
  switch (block) {
    case "stickies":
      return {
        kind: "stickies",
        items: list(data, block, line).map((raw, i) => {
          const o = obj(raw, block, line, `item ${i + 1}`)
          const kind = (o.kind ?? "idea") as StickyKind
          if (!STICKY_KINDS.includes(kind)) fail(block, line, `item ${i + 1}: kind "${kind}" is not one of ${STICKY_KINDS.join(", ")}`)
          return {
            title: str(o.title, block, line, `item ${i + 1}.title`),
            body: o.body === undefined ? undefined : str(o.body, block, line, `item ${i + 1}.body`),
            so: o.so === undefined ? undefined : str(o.so, block, line, `item ${i + 1}.so`),
            kind,
          }
        }),
      }
    case "decisions":
      return {
        kind: "decisions",
        items: list(data, block, line).map((raw, i) => {
          const o = obj(raw, block, line, `item ${i + 1}`)
          const n = `item ${i + 1}`
          if (o.why !== undefined && o.context === undefined) fail(block, line, `${n}: "why" is now "context": say what is being decided and what it touches`)
          const context = str(o.context, block, line, `${n}.context`)
          const options = list(o.options, block, line, `${n}.options`).map((x, k): Option => {
            if (typeof x === "string") fail(block, line, `${n}.options[${k}]: an option is a mapping with "pick" and "effect" (what choosing it changes)`)
            const op = obj(x, block, line, `${n}.options[${k}]`)
            return { pick: str(op.pick, block, line, `${n}.options[${k}].pick`), effect: str(op.effect, block, line, `${n}.options[${k}].effect`) }
          })
          if (options.length < 2) fail(block, line, `${n}: a decision needs at least two options`)
          const lean = o.lean === undefined ? undefined : Number(o.lean)
          if (lean !== undefined && !(Number.isInteger(lean) && lean >= 0 && lean < options.length)) {
            fail(block, line, `${n}: lean ${o.lean} is not an option index (0 to ${options.length - 1})`)
          }
          if (lean !== undefined && o.lean_why === undefined) fail(block, line, `${n}: a lean needs "lean_why": the consequence of taking it`)
          // A card may carry a picture and a title link (a game cover, a product page). The picture is
          // https or a path relative to the page, so a board built offline keeps working offline.
          const image = o.image === undefined ? undefined : str(o.image, block, line, `${n}.image`)
          if (image !== undefined && (/^[a-z][a-z0-9+.-]*:/i.test(image) || /^[\\/]{2}/.test(image)) && !/^https:/i.test(image)) fail(block, line, `${n}.image: an image is https or a relative path`)
          const link = o.link === undefined ? undefined : str(o.link, block, line, `${n}.link`)
          if (link !== undefined && !/^https?:\/\//i.test(link)) fail(block, line, `${n}.link: a card link is http(s)`)
          const d: Decision = { q: str(o.q, block, line, `${n}.q`), context, options, lean, leanWhy: lean === undefined ? undefined : str(o.lean_why, block, line, `${n}.lean_why`) }
          if (image !== undefined) d.image = image
          if (link !== undefined) d.link = link
          return d
        }),
      }
    case "compare": {
      const o = obj(data, block, line, "the block")
      return { kind: "compare", value: { left: side(o.left, line, "left"), right: side(o.right, line, "right"), between: o.between === undefined ? undefined : str(o.between, block, line, "between") } }
    }
    case "tally":
      return {
        kind: "tally",
        items: list(data, block, line).map((raw, i) => {
          const o = obj(raw, block, line, `item ${i + 1}`)
          const pct = o.pct === undefined ? undefined : Number(o.pct)
          if (pct !== undefined && !(pct >= 0 && pct <= 100)) fail(block, line, `item ${i + 1}: pct must be 0 to 100`)
          return { n: str(o.n, block, line, `item ${i + 1}.n`), label: str(o.label, block, line, `item ${i + 1}.label`), pct }
        }),
      }
    case "reply": {
      const o = obj(data, block, line, "the block")
      // the box is their: a seeded text would be a draft of mine, which a facts page must never carry
      if (o.text !== undefined || o.seed !== undefined || o.draft !== undefined) fail(block, line, "a reply box takes no seeded text: the message is their")
      const value: Reply = { to: str(o.to, block, line, "to") }
      if (o.lang !== undefined) value.lang = str(o.lang, block, line, "lang")
      if (o.hint !== undefined) value.hint = str(o.hint, block, line, "hint")
      return { kind: "reply", value }
    }
    case "index": {
      const o = obj(data, block, line, "the block")
      const items = list(o.items, block, line, "items").map((raw, i): IndexItem => {
        const it = obj(raw, block, line, `item ${i + 1}`)
        const n = `item ${i + 1}`
        const out: IndexItem = { title: str(it.title, block, line, `${n}.title`) }
        if (it.link !== undefined) {
          const link = str(it.link, block, line, `${n}.link`)
          // browsers drop control characters, tabs and newlines inside a URL ("java\tscript:"), so the scheme is read without them
          const bare = link.replace(/[\x00-\x20\x7f]/g, "")
          if (/^[a-z][a-z0-9+.-]*:/i.test(bare) && !/^https?:/i.test(bare)) fail(block, line, `${n}.link: a link is http(s) or a path relative to the page`)
          out.link = link
        }
        if (it.meta !== undefined) out.meta = str(it.meta, block, line, `${n}.meta`)
        if (it.text !== undefined && it.text !== "") out.text = String(it.text)
        if (it.tags !== undefined) {
          const t = obj(it.tags, block, line, `${n}.tags`)
          out.tags = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, str(v, block, line, `${n}.tags.${k}`)]))
        }
        return out
      })
      const value: Index = { items }
      if (o.placeholder !== undefined) value.placeholder = str(o.placeholder, block, line, "placeholder")
      if (o.facets !== undefined) value.facets = list(o.facets, block, line, "facets").map((f, i) => str(f, block, line, `facets[${i}]`))
      if (o.cap !== undefined) {
        const cap = Number(o.cap)
        if (!(Number.isInteger(cap) && cap > 0)) fail(block, line, "cap must be a positive whole number")
        value.cap = cap
      }
      return { kind: "index", value }
    }
    case "idea": {
      const o = obj(data, block, line, "the block")
      return { kind: "idea", value: { headline: str(o.headline, block, line, "headline"), detail: o.detail === undefined ? undefined : str(o.detail, block, line, "detail") } }
    }
    case "sketch": {
      const o = data && typeof data === "object" ? (data as Record<string, unknown>) : {}
      const seed = o.seed === undefined ? undefined : list(o.seed, block, line, "seed").map((raw, i) => {
        const s = obj(raw, block, line, `seed ${i + 1}`)
        const shape = s.shape === undefined ? undefined : String(s.shape)
        if (shape && !["rectangle", "ellipse", "diamond", "text"].includes(shape)) fail(block, line, `seed ${i + 1}: shape "${shape}" is not rectangle, ellipse, diamond or text`)
        const link = s.link === undefined ? undefined : str(s.link, block, line, `seed ${i + 1}.link`)
        if (link && /^[a-z][a-z0-9+.-]*:/i.test(link) && !/^(https?|file|mailto):/i.test(link)) fail(block, line, `seed ${i + 1}: link scheme must be http(s), file or mailto, or the link relative`)
        return { text: str(s.text, block, line, `seed ${i + 1}.text`), shape: shape as SeedItem["shape"], link, color: s.color === undefined ? undefined : str(s.color, block, line, `seed ${i + 1}.color`) }
      })
      const library = o.library === undefined ? undefined : list(o.library, block, line, "library").map((raw, i) => {
        const s = obj(raw, block, line, `library ${i + 1}`)
        const shape = s.shape === undefined ? undefined : String(s.shape)
        if (shape && !["rectangle", "ellipse", "diamond", "text"].includes(shape)) fail(block, line, `library ${i + 1}: shape "${shape}" is not rectangle, ellipse, diamond or text`)
        const text = str(s.text, block, line, `library ${i + 1}.text`)
        return { name: s.name === undefined ? text : str(s.name, block, line, `library ${i + 1}.name`), text, shape: shape as SeedItem["shape"], color: s.color === undefined ? undefined : str(s.color, block, line, `library ${i + 1}.color`) }
      })
      // a bare number (YAML `height: 420`) is no CSS length and collapsed the wall to nothing, twice on 2026-10-06
      const h = o.height === undefined ? undefined : str(o.height, block, line, "height")
      return { kind: "sketch", value: { height: h !== undefined && /^\d+(\.\d+)?$/.test(h) ? h + "px" : h, hint: o.hint === undefined ? undefined : str(o.hint, block, line, "hint"), seed, library } }
    }
  }
  fail(block, line, `unknown block; known: ${BLOCKS.map((b) => `board-${b}`).join(", ")}`)
}

/** Split a chunk of markdown into segments: board blocks, mermaid fences, and plain runs. */
function segments(lines: string[], firstLine: number): Segment[] {
  const out: Segment[] = []
  let plain: string[] = []
  const flush = () => {
    if (plain.join("").trim()) out.push({ kind: "markdown", text: plain.join("\n") })
    plain = []
  }
  for (let i = 0; i < lines.length; i++) {
    const m = /^(`{3,}|~{3,})\s*([\w-]+)?\s*$/.exec(lines[i]!)
    const lang = m?.[2] ?? ""
    if (m && (lang === "mermaid" || lang.startsWith("board-"))) {
      const fence = m[1]!
      const start = i
      const body: string[] = []
      for (i++; i < lines.length && !lines[i]!.startsWith(fence); i++) body.push(lines[i]!)
      if (i >= lines.length) fail(lang.replace(/^board-/, ""), firstLine + start, "fence is never closed")
      flush()
      out.push(lang === "mermaid" ? { kind: "mermaid", source: body.join("\n") } : parseBlock(lang.slice(6), body.join("\n"), firstLine + start))
      continue
    }
    if (m) {
      // any other fence passes through whole, so a `## ` inside code never opens a zone
      plain.push(lines[i]!)
      const fence = m[1]!
      for (i++; i < lines.length; i++) {
        plain.push(lines[i]!)
        if (lines[i]!.startsWith(fence)) break
      }
      continue
    }
    plain.push(lines[i]!)
  }
  flush()
  return out
}

export function parseBoard(src: string): Board {
  let text = src
  let offset = 0
  let drawer: boolean | undefined
  const fm = /^---\n[\s\S]*?\n---\n/.exec(text)
  if (fm) {
    // `drawer: off` in the frontmatter turns the live Claude drawer off for this board
    if (/^drawer:\s*(off|false|no)\s*$/mi.test(fm[0])) drawer = false
    offset = fm[0].split("\n").length - 1
    text = text.slice(fm[0].length)
  }
  const lines = text.split("\n")
  let title = ""
  const intro: string[] = []
  const zones: { title: string; wide: boolean; start: number; lines: string[] }[] = []
  let inFence = ""
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const f = /^(`{3,}|~{3,})/.exec(l)
    if (f) inFence = inFence ? (l.startsWith(inFence) ? "" : inFence) : f[1]!
    if (!inFence && !f) {
      const h1 = /^#\s+(.+)$/.exec(l)
      if (h1 && !title && !zones.length) {
        title = h1[1]!.trim()
        continue
      }
      const h2 = /^##\s+(.+?)\s*(\{wide\})?\s*$/.exec(l)
      if (h2) {
        zones.push({ title: h2[1]!.trim(), wide: !!h2[2], start: offset + i + 2, lines: [] })
        continue
      }
    }
    if (zones.length) zones.at(-1)!.lines.push(l)
    else intro.push(l)
  }
  if (!title) throw new BoardError("the source needs a `# Title` line before the first zone")
  return {
    title,
    drawer,
    intro: segments(intro, offset + 1),
    zones: zones.map((z) => {
      const segs = segments(z.lines, z.start)
      let lede: string | undefined
      const first = segs[0]
      if (first?.kind === "markdown") {
        const paras = first.text.trim().split(/\n\s*\n/)
        // a list, table, quote or fenced block is content, never the zone's one-line lede
        if (!/^[\s]*([-*|>]|\d+\.|```|~~~)/.test(paras[0]!)) {
          lede = paras.shift()!.replace(/\n/g, " ")
          if (paras.join("").trim()) first.text = paras.join("\n\n")
          else segs.shift()
        }
      }
      return { title: z.title, wide: z.wide, lede, segments: segs }
    }),
  }
}

// ── The plain reference page: the same source, board blocks spelled as markdown ──────────────

export function toMarkdown(b: Board): string {
  const seg = (s: Segment): string => {
    switch (s.kind) {
      case "markdown": return s.text
      case "mermaid": return "```mermaid\n" + s.source + "\n```"
      case "idea": return `> **${s.value.headline.replace(/\n/g, " ")}**${s.value.detail ? `\n>\n> ${s.value.detail}` : ""}`
      case "stickies": return s.items.map((x) => `- **${x.title}** (${x.kind}). ${x.body ?? ""}${x.so ? ` *${x.so}*` : ""}`).join("\n\n")
      case "tally": return "| | |\n|---|---|\n" + s.items.map((t) => `| ${t.n} | ${t.label} |`).join("\n")
      case "compare": return [s.value.left, s.value.right].map((c) => `**${c.title}**${c.who ? ` (${c.who})` : ""}\n\n${c.items.map((i) => `- ${i}`).join("\n\n")}`).join("\n\n")
      case "decisions": return s.items.map((d, i) => `${i + 1}. **${d.link ? `[${d.q}](${d.link})` : d.q}** ${d.context}\n${d.options.map((o, k) => `   - **${o.pick}**${k === d.lean ? " (my lean)" : ""}: ${o.effect}`).join("\n")}${d.leanWhy ? `\n\n   *Why the lean:* ${d.leanWhy}` : ""}`).join("\n\n")
      case "reply": return `**Your reply to ${s.value.to}**${s.value.lang ? ` (${s.value.lang})` : ""}${s.value.hint ? `. ${s.value.hint}` : ""}\n\n*(written on the board)*`
      case "index": {
        const esc = (t: string) => t.replace(/[[\]\\]/g, "\\$&")
        return s.value.items.map((x) => `- ${x.link ? `[${esc(x.title)}](${x.link})` : esc(x.title)}${x.meta ? ` · ${x.meta}` : ""}`).join("\n")
      }
      case "sketch": return "*Sketch wall on the board.*" + (s.value.seed ? "\n\n" + s.value.seed.map((x) => `- ${x.link ? `[${x.text}](${x.link})` : x.text}`).join("\n") : "")
    }
  }
  return [`# ${b.title}`, ...b.intro.map(seg), ...b.zones.flatMap((z) => [`## ${z.title}`, ...(z.lede ? [z.lede] : []), ...z.segments.map(seg)])].join("\n\n") + "\n"
}

// ── Links: every file a board names opens in the browser ─────────────────────────────────────
//
// The renderer's `render()` refuses `file:` hrefs (it turns them into "#"), which is right for pages
// that travel and wrong for a board that lives beside the files it talks about. So the board
// resolves its local links itself, before rendering: a `file:` URL or a relative path becomes a
// path relative to the page, and a markdown file is replaced by its rendered page, which is built
// into the board's `.files/` folder when the markdown has no `.html` beside it.

export type LinkContext = { outDir: string; sourceDir: string; sidecar: string; themeFile?: string; iconFile?: string; rendered: Map<string, string> }

export function linkContext(sourcePath: string, out: string, themeFile?: string, iconFile?: string): LinkContext {
  const outDir = dirname(resolve(out))
  return { outDir, sourceDir: dirname(resolve(sourcePath)), sidecar: join(outDir, basename(sourcePath).replace(/\.md$/, "") + ".files"), themeFile, iconFile, rendered: new Map() }
}

function gitRoot(dir: string): string | null {
  for (let d = dir; d !== dirname(d); d = dirname(d)) if (existsSync(join(d, ".git"))) return d
  return null
}

/** The frontmatter as a two-column table, so a rendered artefact shows its metadata instead of hiding it. */
export function frontmatterTable(md: string): string {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(md.replace(/\r\n/g, "\n"))
  if (!m) return ""
  let data: unknown
  try { data = Bun.YAML.parse(m[1]!) } catch { return "" }
  if (!data || typeof data !== "object" || Array.isArray(data)) return ""
  const cell = (v: unknown): string => Array.isArray(v) ? v.map(cell).join(", ") : v && typeof v === "object" ? escapeHtml(JSON.stringify(v)) : escapeHtml(String(v ?? ""))
  const rows = Object.entries(data as Record<string, unknown>).map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${cell(v)}</td></tr>`).join("\n")
  return `<div class="wrap fm"><table>\n<caption>frontmatter</caption>\n<tbody>\n${rows}\n</tbody>\n</table></div>\n`
}

/** A markdown file's page in the board's `.files/` folder, rendered once per build. */
function renderedPage(md: string, ctx: LinkContext): string {
  const known = ctx.rendered.get(md)
  if (known) return known
  const out = join(ctx.sidecar, `${basename(md, ".md")}-${createHash("sha256").update(md).digest("hex").slice(0, 8)}.html`)
  const text = readFileSync(md, "utf8")
  const first = text.split("\n").find((l) => /^#\s+/.test(l))
  const theme = resolveTheme(out, { themeFile: ctx.themeFile })
  mkdirSync(ctx.sidecar, { recursive: true })
  writeFileSync(out, withIcon(page(frontmatterTable(text) + render(text), first ? first.replace(/^#\s+/, "").replace(/[*_`]/g, "") : basename(md), relative(ctx.outDir, md), theme.css, theme.source), resolveIcon(out, { iconFile: ctx.iconFile })))
  ctx.rendered.set(md, out)
  return out
}

/** Where a local path sends the reader: a markdown file's rendered page, else the file or folder itself; null when it does not exist. */
export function localTarget(path: string, ctx: LinkContext): string | null {
  if (!existsSync(path)) return null
  if (!path.endsWith(".md") || statSync(path).isDirectory()) return path
  const beside = path.replace(/\.md$/, ".html")
  return existsSync(beside) ? beside : renderedPage(path, ctx)
}

function hrefTo(target: string, ctx: LinkContext): string {
  const rel = relative(ctx.outDir, target) || basename(target)
  return rel.split("/").map(encodeURIComponent).join("/")
}

/** Rewrite the source's local markdown links so they survive rendering and open a page. Mermaid and code fences are left alone. */
export function relinkSource(src: string, ctx: LinkContext): string {
  // inside a board block the YAML carries links too; inside any other fence nothing is touched
  let mark = ""
  let inCode = false
  return src.split("\n").map((line) => {
    // an opening fence may carry an info string (```ts title="x"); a closing one carries nothing
    const f = /^ {0,3}(`{3,}|~{3,})\s*(\S*).*$/.exec(line)
    if (mark) {
      if (f && f[1]!.startsWith(mark) && f[1]![0] === mark[0] && !line.trim().slice(f[1]!.length).trim()) { mark = ""; inCode = false; return line }
      if (inCode) return line
    } else if (f) {
      mark = f[1]!
      inCode = !f[2]!.startsWith("board-")
      return line
    }
    return line.replace(/\]\(([^)\s]+)\)/g, (whole, url: string) => {
      const [bare, frag] = url.split("#") as [string, string | undefined]
      // a stray % is not an escape: leave such a link as written rather than fail the build
      const decode = (u: string) => { try { return decodeURIComponent(u) } catch { return null } }
      let path: string
      if (/^file:\/\//i.test(bare)) { const d = decode(bare.replace(/^file:\/\//i, "")); if (d === null) return whole; path = d }
      else if (!bare || /^[a-z][a-z0-9+.-]*:/i.test(bare)) return whole
      else { const d = decode(bare); if (d === null) return whole; path = resolve(ctx.sourceDir, d) }
      const target = localTarget(path, ctx)
      if (!target && !/^file:/i.test(bare)) return whole
      // a fragment survives on the file itself or its .html sibling; a page rendered here has its own anchors
      const keep = frag && target && !target.startsWith(ctx.sidecar)
      return `](${hrefTo(target ?? path, ctx)}${keep ? "#" + frag : ""})`
    })
  }).join("\n")
}

/** A code span naming a file that exists (`skills/git/SKILL.md`, `~/x/y.css`) becomes a link to it. */
export function linkCodePaths(html: string, ctx: LinkContext): string {
  const home = homedir()
  const root = gitRoot(ctx.sourceDir)
  const bases = [ctx.sourceDir, root, join(home, ".claude")].filter(Boolean) as string[]
  return html.replace(/(<a\b[^>]*>)?<code>([^<]+)<\/code>/g, (whole, open: string | undefined, code: string) => {
    if (open) return whole
    const text = code.replace(/&amp;/g, "&").trim()
    if (!/^[~\w.@/-]+$/.test(text) || !text.includes("/") || text.startsWith("//")) return whole
    const candidates = text.startsWith("~/") ? [join(home, text.slice(2))] : isAbsolute(text) ? [text] : bases.map((b) => join(b, text))
    for (const c of candidates) {
      const target = localTarget(c, ctx)
      if (target) return `<a class="flink" target="_blank" rel="noopener" href="${escapeHtml(hrefTo(target, ctx))}">${whole}</a>`
    }
    return whole
  })
}

// ── Diagrams ──────────────────────────────────────────────────────────────────────────────────

export function isFlowchart(source: string): boolean {
  const body = source.replace(/^---\n[\s\S]*?\n---\n/, "")
  const first = body.split("\n").find((l) => l.trim() && !l.trim().startsWith("%%"))?.trim() ?? ""
  return /^(flowchart|graph)\b/.test(first)
}

export function handDrawn(source: string): string {
  if (/^---\n/.test(source)) {
    return /\blook\s*:/.test(source) ? source : source.replace(/^---\nconfig:\n/, "---\nconfig:\n  look: handDrawn\n")
  }
  return `---\nconfig:\n  look: handDrawn\n---\n${source}`
}

/** Dagre, Mermaid's default layout, prints each edge label at its edge's midpoint, so two crossing
 * edges stack their labels into an unreadable block (the note lifecycle diagram of 2026-10-08). ELK
 * reserves room for every label. It becomes the default for the types it lays out, flowcharts, state
 * and ER diagrams; a source that sets its own `layout` keeps it. Runs after `handDrawn`, which
 * guarantees the config block. */
export function readableLayout(source: string): string {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(source)
  if (fm && /\blayout\s*:/.test(fm[1]!)) return source
  const body = fm ? source.slice(fm[0].length) : source
  const first = body.split("\n").find((l) => l.trim() && !l.trim().startsWith("%%"))?.trim() ?? ""
  if (!/^(flowchart|graph|stateDiagram(-v2)?|erDiagram)\b/.test(first)) return source
  return source.replace(/^---\nconfig:\n/, "---\nconfig:\n  layout: elk\n")
}

let svgCount = 0
function diagram(source: string, noDiagrams: boolean): string {
  const n = ++svgCount
  const pair = noDiagrams
    ? null
    : (["default", "dark"] as const).map((t) => mermaidSvg(readableLayout(handDrawn(source)), t)?.replaceAll("my-svg", `bsvg-${n}-${t}`) ?? null)
  const svgs = pair && pair[0] && pair[1]
    ? `<div class="m-light">${pair[0]}</div><div class="m-dark">${pair[1]}</div>`
    : `<pre class="m-src">${escapeHtml(source)}</pre>`
  const edit = isFlowchart(source)
    ? `<button class="btn edit" data-mermaid="${escapeHtml(Buffer.from(source).toString("base64"))}" data-key="flow-${n}">✎ edit as sketch</button>`
    : ""
  const copy = `<button class="btn copysrc" data-src="${escapeHtml(Buffer.from(mermaidBody(source)).toString("base64"))}" title="copy this diagram's Mermaid source">⧉ copy mermaid</button>`
  const cap = caption(source)
  return `<figure class="figwrap"><div class="figtools">${copy}${edit}</div><div class="fig" data-fig="${n}" data-zoom>${svgs}</div><figcaption><span class="fn">${n}</span>${inline(cap)}</figcaption></figure>`
}

const KIND_NAMES: Record<string, string> = { erDiagram: "entity-relationship", flowchart: "flowchart", graph: "flowchart", sequenceDiagram: "sequence", stateDiagram: "state", "stateDiagram-v2": "state", timeline: "timeline", classDiagram: "class", gantt: "gantt" }

/** The diagram as the reader would paste it elsewhere: the source without its frontmatter config, which styles it for this board only. */
export function mermaidBody(source: string): string {
  return source.replace(/^---\n[\s\S]*?\n---\n/, "")
}

/** `%% caption: text` in the source names the figure; otherwise its diagram type does. */
export function caption(source: string): string {
  const named = /^\s*%%\s*caption:\s*(.+)$/m.exec(source)
  if (named) return named[1]!.trim()
  const body = source.replace(/^---\n[\s\S]*?\n---\n/, "")
  const first = body.split("\n").find((l) => l.trim() && !l.trim().startsWith("%%"))?.trim().split(/\s+/)[0] ?? ""
  return `${KIND_NAMES[first] ?? first} diagram`
}

// ── HTML ──────────────────────────────────────────────────────────────────────────────────────

/** The order stickies are shown in, grouped by kind: what holds first, then what to copy, then what to watch. */
export const KIND_ORDER: StickyKind[] = ["fact", "works", "model", "habit", "idea", "gotcha", "risk"]

/** A stable sort by kind, so stickies of one colour sit together and keep their source order inside the group. */
export function byKind<T>(items: T[], kind: (t: T) => StickyKind): T[] {
  return items.map((t, i) => ({ t, i })).sort((a, b) => KIND_ORDER.indexOf(kind(a.t)) - KIND_ORDER.indexOf(kind(b.t)) || a.i - b.i).map((e) => e.t)
}

/** A sticky body is markdown: one line renders inline, several lines (a YAML `|` block) render as paragraphs and lists. */
export function stickyMarkdown(body: string): string {
  return body.includes("\n") ? `<div class="sb">${render(body)}</div>` : inline(body)
}

const STICKY_CLASS: Record<StickyKind, string> = { risk: "k-risk", habit: "k-habit", works: "k-works", model: "k-model", gotcha: "k-gotcha", idea: "k-idea", fact: "k-fact" }
const LEGEND: Record<StickyKind, string> = { risk: "risk", habit: "how you work", works: "already works", model: "model to copy", gotcha: "gotcha", idea: "idea", fact: "fact, with its source" }

/** Lower case without accents: the index's search text is stored folded, and the page folds the query the same way. */
export function foldText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
}

/** A searchable list: field, count, chips per facet (the busiest first, the rest behind "more"), then the items. */
export function indexHtml(x: Index): string {
  const facets = x.facets ?? [...new Set(x.items.flatMap((i) => Object.keys(i.tags ?? {})))]
  const SHOWN = 10
  const chips = facets.map((f) => {
    const counts = new Map<string, number>()
    for (const i of x.items) {
      const v = i.tags?.[f]
      if (v !== undefined) counts.set(v, (counts.get(v) ?? 0) + 1)
    }
    if (!counts.size) return ""
    const vals = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const more = vals.length > SHOWN ? `<button type="button" class="bidx-more" data-more="${vals.length - SHOWN} more">${vals.length - SHOWN} more</button>` : ""
    return `<div class="bidx-facet" data-f="${escapeHtml(f)}"><b>${escapeHtml(f)}</b>${vals.map(([v, n], k) => `<button type="button" class="bidx-chip${k >= SHOWN ? " extra" : ""}" data-v="${escapeHtml(v)}">${escapeHtml(v)}<i>${n}</i></button>`).join("")}${more}</div>`
  }).join("")
  const items = x.items.map((i) => {
    const tags = i.tags ?? {}
    const hay = foldText([i.title, i.meta ?? "", ...Object.values(tags), i.text ?? ""].join(" "))
    const title = i.link ? `<a href="${escapeHtml(i.link)}" target="_blank" rel="noopener">${escapeHtml(i.title)}</a>` : `<b>${escapeHtml(i.title)}</b>`
    const pills = Object.entries(tags).map(([k, v]) => `<span class="t-${escapeHtml(k)}" title="${escapeHtml(k)}">${escapeHtml(v)}</span>`).join("")
    return `<li class="bidx-item" data-tags="${escapeHtml(JSON.stringify(tags))}" data-s="${escapeHtml(hay)}">${title}${i.meta ? `<span class="bidx-meta">${escapeHtml(i.meta)}</span>` : ""}${pills ? `<span class="bidx-tags">${pills}</span>` : ""}<span class="bidx-snip"></span>${i.text ? `<span class="bidx-x">${escapeHtml(i.text)}</span>` : ""}</li>`
  }).join("")
  return `<div class="bidx"${x.cap ? ` data-cap="${x.cap}"` : ""}><div class="bidx-bar"><input type="search" class="bidx-q" placeholder="${escapeHtml(x.placeholder ?? "search this list…")}" aria-label="${escapeHtml(x.placeholder ?? "search this list")}"><span class="bidx-count" aria-live="polite">${x.items.length} listed</span><button type="button" class="btn bidx-clear" hidden>clear</button></div>${chips ? `<div class="bidx-facets">${chips}</div>` : ""}<ol class="bidx-list">${items}</ol><button type="button" class="btn bidx-show" hidden>show more</button><p class="bidx-none" hidden>Nothing matches.</p></div>`
}

let stickyCount = 0
let stickyBlocks = 0
let decisionCount = 0
let replyCount = 0
let replies: string[] = []

function segmentHtml(s: Segment, opts: BuildOptions): string {
  switch (s.kind) {
    case "markdown": return `<div class="md">${render(s.text)}</div>`
    case "mermaid": return diagram(s.source, opts.noDiagrams ?? false)
    case "idea": return `<div class="idea">${escapeHtml(s.value.headline).replace(/\n/g, "<br>")}${s.value.detail ? `<small>${inline(s.value.detail)}</small>` : ""}</div>`
    case "stickies": {
      // keys follow the source order, so a reader's saved edit stays on its sticky when the display order changes
      const keyed = s.items.map((x) => ({ x, k: `s${++stickyCount}` }))
      const sorted = byKind(keyed, (e) => e.x.kind)
      const kinds = [...new Set(sorted.map((e) => e.x.kind))]
      const legend = kinds.length > 1 ? `<div class="legend">${kinds.map((k) => `<span><i class="${STICKY_CLASS[k]}"></i>${LEGEND[k]}</span>`).join("")}</div>` : ""
      return `${legend}<div class="stickies" data-block="b${++stickyBlocks}">${sorted.map(({ x, k }) => `<div class="sticky ${STICKY_CLASS[x.kind]}" data-k="${k}" data-kind="${x.kind}"><b class="t">${inline(x.title)}</b>${x.body ? stickyMarkdown(x.body) : ""}${x.so ? `<span class="so">${inline(x.so)}</span>` : ""}</div>`).join("")}<button type="button" class="sticky add" title="add your own sticky here">+ add a sticky</button></div>`
    }
    case "index": return indexHtml(s.value)
    case "tally": return `<div class="tally">${s.items.map((t) => `<div><div class="big">${escapeHtml(String(t.n))}</div><div class="of">${inline(t.label)}</div>${t.pct === undefined ? "" : `<div class="bar2"><span style="width:${t.pct}%"></span></div>`}</div>`).join("")}</div>`
    case "compare": {
      const c = (x: CompareSide, cls: string) => `<div class="prof ${cls}"><h3>${inline(x.title)}</h3>${x.who ? `<p class="who">${inline(x.who)}</p>` : ""}<ul>${x.items.map((i) => `<li>${inline(i)}</li>`).join("")}</ul></div>`
      return `<div class="vs">${c(s.value.left, "left")}<div class="vsmid">${escapeHtml(s.value.between ?? "vs")}</div>${c(s.value.right, "right")}</div>`
    }
    case "decisions":
      return `<div class="decs">${s.items.map((d) => {
        const id = ++decisionCount
        return `<div class="dec" data-d="${id}"><span class="stamp">decided</span>${d.image ? `<img class="dec-img" src="${escapeHtml(d.image)}" alt="" loading="lazy">` : ""}<h3>${id}. ${d.link ? `<a href="${escapeHtml(d.link)}" target="_blank" rel="noopener">${inline(d.q)}</a>` : inline(d.q)}</h3><p class="ctx">${inline(d.context)}</p>${d.options.map((o, k) => `<label class="opt${k === d.lean ? " lean" : ""}"><input type="radio" name="d${id}" value="${escapeHtml(o.pick)}"><b class="pk">${k === d.lean ? '<span class="rec">★</span> ' : ""}${inline(o.pick)}</b><span class="fx">${inline(o.effect)}</span></label>`).join("")}${d.leanWhy ? `<p class="why-lean"><span class="rec">★</span> my lean, because ${inline(d.leanWhy)}</p>` : ""}<textarea placeholder="note: refines or overrides your pick…"></textarea></div>`
      }).join("")}</div>`
    case "reply": {
      // The box itself goes to the side drawer, so the facts stay in view while they write; its zone keeps a stub.
      const r = s.value, n = ++replyCount
      replies.push(`<div class="reply" data-r="${n}"><div class="reply-head"><b>Your reply to ${inline(r.to)}</b>${r.lang ? `<span class="reply-lang">${inline(r.lang)}</span>` : ""}<span class="reply-count" aria-live="polite">0 words</span></div>${r.hint ? `<p class="hint">${inline(r.hint)}</p>` : ""}<textarea class="reply-box" spellcheck="true" placeholder="your words…" aria-label="your reply to ${escapeHtml(r.to.replace(/[*_\`]/g, ""))}"></textarea></div>`)
      return `<div class="reply-stub" data-r="${n}"><b>Your reply to ${inline(r.to)}</b><span class="reply-count">0 words</span><button type="button" class="btn reply-open">write it in the side drawer →</button></div>`
    }
    case "sketch":
      return `<div class="sk-tools"><button type="button" class="btn sk-full" title="sketch on the whole page (Esc to leave)">⤢ full page</button></div><div class="sketch" style="height:${escapeHtml(s.value.height ?? "40rem")}"${s.value.seed ? ` data-seed="${escapeHtml(Buffer.from(JSON.stringify(s.value.seed)).toString("base64"))}"` : ""}><div class="sketch-mount"></div></div><p class="hint">${inline(s.value.hint ?? "Shapes, text, arrows, images, links (select an element, then Ctrl+K). It stays in this browser; the ☰ menu exports PNG or .excalidraw.")}</p>`
  }
}

/** Sticky paper colours, shared by the sticky notes on the board and their library twins. */
export const KIND_COLOR: Record<StickyKind, string> = { risk: "#ffc9c9", habit: "#ffec99", works: "#b2f2bb", model: "#a5d8ff", gotcha: "#ffd8a8", idea: "#eebefa", fact: "#c3fae8" }

/** The generic kit every board's library starts with. */
export const KIT: LibrarySpec[] = [
  { name: "Sticky: idea", text: "idea", color: KIND_COLOR.idea },
  { name: "Sticky: risk", text: "risk", color: KIND_COLOR.risk },
  { name: "Sticky: fact", text: "fact", color: KIND_COLOR.fact },
  { name: "Question", text: "?", shape: "diamond", color: "#ffec99" },
  { name: "Decision", text: "decide", shape: "diamond", color: "#b2f2bb" },
  { name: "Actor", text: "who", shape: "ellipse", color: "#a5d8ff" },
  { name: "Note", text: "note", shape: "text" },
]

/** The library for this board: the kit, then a component per sticky and per decision, then what the source adds. */
export function libraryFor(b: Board): LibrarySpec[] {
  const all = [...b.intro, ...b.zones.flatMap((z) => z.segments)]
  const plain = (s: string) => s.replace(/[*_`]/g, "")
  const fromBoard: LibrarySpec[] = all.flatMap((s): LibrarySpec[] => {
    if (s.kind === "stickies") return s.items.map((x) => ({ name: `${x.kind}: ${plain(x.title)}`, text: plain(x.title), color: KIND_COLOR[x.kind] }))
    if (s.kind === "decisions") return s.items.map((d) => ({ name: `decision: ${plain(d.q)}`, text: plain(d.q), shape: "diamond", color: "#b2f2bb" }))
    if (s.kind === "sketch") return s.value.library ?? []
    return []
  })
  return [...KIT, ...fromBoard]
}

export function needsIndex(b: Board): boolean {
  return [...b.intro, ...b.zones.flatMap((z) => z.segments)].some((s) => s.kind === "index")
}

export function needsSketch(b: Board): boolean {
  const all = [...b.intro, ...b.zones.flatMap((z) => z.segments)]
  return all.some((s) => s.kind === "sketch" || (s.kind === "mermaid" && isFlowchart(s.source)))
}

function b64(path: string): string {
  return readFileSync(path).toString("base64")
}

/** The Excalidraw bundle, built by bun from this skill's lockfile and cached outside git. */
export function sketchBundle(): { js: string; css: string; fonts: Record<string, string> } {
  const inputs = ["SketchEntry.tsx", "SketchFonts.ts", "bun.lock", "package.json"].map((f) => readFileSync(join(HERE, f)))
  // the build location is part of the key: bun bakes it into the bundle, so a moved or staged copy
  // of this folder must rebuild rather than reuse a bundle that names the old path
  const key = createHash("sha256").update(Buffer.concat([...inputs, Buffer.from(realpathSync(HERE))])).digest("hex").slice(0, 16)
  const cache = join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "niceboard")
  const out = join(cache, `sketch-${key}.js`)
  if (!existsSync(join(HERE, "node_modules", "@excalidraw", "excalidraw"))) {
    const r = Bun.spawnSync(["bun", "install", "--frozen-lockfile"], { cwd: HERE, stdout: "pipe", stderr: "pipe" })
    if (r.exitCode !== 0) throw new BoardError(`bun install failed in ${HERE}: ${r.stderr.toString().slice(0, 400)}`)
  }
  if (!existsSync(out)) {
    mkdirSync(cache, { recursive: true })
    const tmp = join(cache, `build-${key}`)
    const r = Bun.spawnSync(
      ["bun", "build", join(HERE, "SketchEntry.tsx"), "--target", "browser", "--minify", "--conditions", "production", "--define", 'process.env.NODE_ENV="production"', "--outdir", tmp],
      { cwd: HERE, stdout: "pipe", stderr: "pipe" },
    )
    if (r.exitCode !== 0) throw new BoardError(`bun build of the sketch bundle failed: ${r.stderr.toString().slice(0, 400)}`)
    writeFileSync(out, readFileSync(join(tmp, "SketchEntry.js")))
    Bun.spawnSync(["rm", "-rf", tmp])
    // one bundle per lockfile and entry state; older ones are 8 MB each and never read again
    for (const f of readdirSync(cache)) if (f.startsWith("sketch-") && join(cache, f) !== out) Bun.spawnSync(["rm", "-f", join(cache, f)])
  }
  const dist = join(HERE, "node_modules", "@excalidraw", "excalidraw", "dist", "prod")
  const fonts: Record<string, string> = {}
  for (const family of ["Excalifont", "Assistant"]) {
    for (const f of readdirSync(join(dist, "fonts", family))) fonts[f] = `data:font/woff2;base64,${b64(join(dist, "fonts", family, f))}`
  }
  // Inlined in a <script>, "</script" would end the element and "<!--" followed by "<script" puts
  // the HTML parser in its double-escaped state, swallowing the close. \x3C is "<" inside every
  // JS string, regex and template literal, which is the only place these sequences occur.
  // bun bakes the build folder into the bundle as __dirname; it names this machine's home and is
  // never read in a browser, so it goes before the bundle can travel with a published board. Any
  // home path leading into node_modules goes too, whichever folder the bundle was built from.
  const homePath = new RegExp(homedir().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^\"'`\\s]*?(?=/node_modules/)", "g")
  const js = [HERE, realpathSync(HERE)].reduce((t, dir) => t.replaceAll(dir, "."), readFileSync(out, "utf8")).replace(homePath, ".").replaceAll("</script", "\\x3C/script").replaceAll("<script", "\\x3Cscript").replaceAll("<!--", "\\x3C!--")
  return { js, css: readFileSync(join(dist, "index.css"), "utf8"), fonts }
}

export type BuildOptions = { out: string; source: string; themeFile?: string; iconFile?: string; noDiagrams?: boolean; noSketch?: boolean; links?: LinkContext; public?: boolean; drawer?: boolean }

// A public board names its theme by file name only: the page's footer and head comment would
// otherwise carry the absolute path of the machine that built it.
function themeFor(opts: BuildOptions) {
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile })
  return opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
}

export function buildBoard(b: Board, opts: BuildOptions): string {
  svgCount = stickyCount = stickyBlocks = decisionCount = replyCount = 0
  replies = []
  const theme = themeFor(opts)
  const css = readFileSync(join(HERE, "Board.css"), "utf8")
  const runtime = readFileSync(join(HERE, "BoardRuntime.js"), "utf8")
  const sketch = needsSketch(b) && !opts.noSketch ? sketchBundle() : null
  // the index block's styles and script ride only on a board that has one
  const index = needsIndex(b) ? { css: readFileSync(join(HERE, "BoardIndex.css"), "utf8"), js: readFileSync(join(HERE, "BoardIndex.js"), "utf8") } : null
  // a zone of many stickies earns more of its row, so the notes spread into columns instead of one long strip
  const roomy = (z: Zone) => z.segments.some((s) => s.kind === "stickies" && s.items.length >= 4)
  // Three or more decision cards stacked in one narrow column dwarf every zone beside them, so such a
  // zone takes a row of its own and its cards spread across it.
  const solo = (z: Zone) => z.segments.reduce((n, s) => n + (s.kind === "decisions" ? s.items.length : 0), 0) >= 3
  // a zone's stable key is its heading's slug (a pin anchored by it survives zones added, removed or reordered)
  const seen = new Map<string, number>()
  const zoneKey = (title: string) => {
    const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "zone", n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n > 1 ? `${base}-${n}` : base
  }
  const zones = b.zones.map((z, i) => `<section class="zone${z.wide || solo(z) ? " wide" : roomy(z) ? " roomy" : ""}" id="z${i + 1}" data-zk="${zoneKey(z.title)}"><h2><span class="n">${i + 1}</span>${inline(z.title)}</h2>${z.lede ? `<p class="lede">${inline(z.lede)}</p>` : ""}${z.segments.map((s) => segmentHtml(s, opts)).join("\n")}</section>`).join("\n")
  const nav = b.zones.map((z, i) => `<a href="#z${i + 1}">${escapeHtml(z.title.split(/[,:]/)[0]!.toLowerCase().slice(0, 18))}</a>`).join("") + `<a href="#zc">comments</a>`
  const comments = `<section class="zone wide comments" id="zc"><h2><span class="n">✎</span>Anything else</h2><p class="lede">General comments on the whole board: what is missing, what is wrong, what to do next. It goes out with your answers.</p><textarea id="comment" placeholder="your comments…"></textarea></section>`
  const key = `brainstorm:${basename(opts.out)}`
  const linked = (html: string) => (opts.links ? linkCodePaths(html, opts.links) : html)
  const drawer = replies.length ? `<aside class="drawer" id="replyDrawer" aria-label="your reply"><div class="drawer-grip" id="drawerGrip" role="separator" aria-orientation="vertical" aria-label="resize the drawer" tabindex="0" title="drag to resize (arrow keys too); double-click resets"></div><div class="drawer-head"><span>Your words, beside the facts</span><button class="btn" id="drawerClose" title="close the drawer (key: r)">✕</button></div>${linked(replies.join(""))}</aside>` : ""
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(b.title.replace(/[*_`=]/g, ""))}</title>
<!-- theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
@font-face{font-family:"Caveat";src:url(data:font/woff2;base64,${b64(join(HERE, "Caveat.woff2"))}) format("woff2");font-weight:400 700}
@font-face{font-family:"Kalam";src:url(data:font/woff2;base64,${b64(join(HERE, "Kalam.woff2"))}) format("woff2")}
${theme.css}
${css}
${VIEWER_CSS}
${sketch ? sketch.css : ""}${index ? "\n" + index.css : ""}
</style>
</head>
<body>
<nav class="bar">${nav}<span class="sp"></span><span class="saved" id="saved" title="everything you pick, write, pin or sketch is kept in this browser, per board"></span>${replies.length ? `<button class="btn" id="drawerToggle" title="open or close your reply beside the board (key: r)"><span class="l">your reply</span><kbd>r</kbd></button>` : ""}<button class="btn" id="pinMode" title="pick any part of the board and leave a comment on it (key: c, Esc to cancel)"><span class="l">comment on…</span><kbd>c</kbd></button><button class="btn" id="reset" title="clear picks, notes and sketches">reset</button><button class="btn" id="copyAll">copy my answers</button></nav>
<div class="wrap">
${linked(`<header class="hero"><div><h1>${inline(b.title)}</h1>${b.intro.filter((s) => s.kind !== "idea").map((s) => segmentHtml(s, opts)).join("")}</div>${b.intro.filter((s) => s.kind === "idea").map((s) => segmentHtml(s, opts)).join("")}</header>`)}
<div class="board">
${linked(zones)}
${comments}
</div>
<p class="src">Source: <code>${escapeHtml(opts.source)}</code> · theme: ${escapeHtml(theme.source)}</p>
</div>
${drawer}
<div class="toast" id="toast">copied</div>
${viewerHtml("btn")}
<div class="lb sk" id="skb"><div class="sk-mount" id="skMount"></div><div class="ctl"><button class="btn" id="skReset">redraw from diagram</button><button class="btn" id="skx">✕ close</button></div></div>
<div class="pins" id="pins"></div>
<div class="pinpop" id="pinpop" role="dialog" aria-label="comment on this part of the board"><p class="pp-where"></p><textarea placeholder="your comment on this part… (Ctrl+Enter saves)"></textarea><div class="pp-btns"><button class="btn" data-act="save">save</button><button class="btn" data-act="del">delete</button><button class="btn" data-act="close">close</button></div></div>
<div class="errs" id="errs" role="alert"></div>
<script>(function(){function show(m){var e=document.getElementById("errs");e.style.display="block";e.textContent+=(e.textContent?"\\n":"")+"board error: "+m}window.addEventListener("error",function(ev){show(ev.message+(ev.filename?" ("+ev.filename.split("/").pop()+":"+ev.lineno+")":""))});window.addEventListener("unhandledrejection",function(ev){show(String(ev.reason&&ev.reason.message||ev.reason))})})();window.BRAINSTORM_KEY=${JSON.stringify(key)};${opts.drawer === false || b.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}${sketch ? `window.__BRAINSTORM_FONTS=${JSON.stringify(sketch.fonts)};window.BRAINSTORM_LIBRARY=${JSON.stringify(libraryFor(b)).replaceAll("<", "\\u003c")};` : ""}</script>
${sketch ? `<script type="module">${sketch.js}</script>` : ""}
<script type="module">
${runtime}
</script>
${index ? `<script type="module">\n${index.js}</script>\n` : ""}<script>
${VIEWER_SCRIPT}
</script>
${zones.includes('<button class="copy"') ? COPY_SCRIPT : ""}
</body>
</html>
`
}

export function buildPlain(b: Board, opts: BuildOptions): string {
  const theme = themeFor(opts)
  // --no-diagrams holds on the plain page too: mmdc drives a headless browser per diagram.
  const body = render(toMarkdown(b), { mermaid: !opts.noDiagrams })
  return withIcon(page(opts.links ? linkCodePaths(body, opts.links) : body, b.title.replace(/[*_`=]/g, ""), opts.source, theme.css, theme.source), resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const VALUED = ["--out", "--theme", "--icon", "--template"]
  const src = argv.find((a, i) => !a.startsWith("--") && !VALUED.includes(argv[i - 1]!))
  if (!src || argv.includes("--help")) {
    console.error("usage: bun Board.ts <source.md> [--out <page.html>] [--plain] [--theme <file.css>] [--icon <file>] [--template meeting|pr] [--public] [--no-diagrams] [--no-sketch] [--no-drawer] [--check]")
    process.exit(src ? 0 : 64)
  }
  const at = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined)
  const plain = argv.includes("--plain")
  // a PR board is named pr<N>.html, the name its stack links, Watch and its stored drafts use
  const prOut = at("--template") === "pr" || /^---\n[\s\S]*?^template:\s*pr\s*$/m.test((() => { try { return readFileSync(src, "utf8") } catch { return "" } })())
  const out = at("--out") ?? src.replace(/\.md$/, plain || prOut ? ".html" : ".board.html")
  if (at("--template") && !["meeting", "pr"].includes(at("--template")!)) {
    console.error(`Board: unknown template \`${at("--template")}\`; the templates are \`meeting\` and \`pr\``)
    process.exit(64)
  }
  let text = ""
  try {
    text = readFileSync(src, "utf8")
  } catch {
    console.error(`Board: cannot read ${src}`)
    process.exit(1)
  }
  // A meeting journal (`template: meeting` in its frontmatter, or --template meeting) compiles to the
  // Meeting Niceboard: the journal itself is the source, so the plain page and the board cannot drift.
  if (at("--template") === "meeting" || isMeetingSource(text)) {
    if (argv.includes("--check")) {
      const m = parseMeeting(text)
      console.log(JSON.stringify({ template: "meeting", title: m.title, lang: m.lang, sections: m.sections.length, actions: m.actions.length, words: m.words }))
      process.exit(0)
    }
    const theme = resolveTheme(out, { themeFile: at("--theme") })
    const icon = resolveIcon(out, { iconFile: at("--icon") })
    const pub = argv.includes("--public")
    const title = parseMeeting(text).title.replace(/[*_`]/g, "")
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, plain
      ? withIcon(page(render(text.replace(/^---\n[\s\S]*?\n---\n/, "")), title, basename(src), theme.css, pub && isAbsolute(theme.source) ? basename(theme.source) : theme.source), icon, pub)
      : buildMeeting(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: pub, drawer: argv.includes("--no-drawer") ? false : undefined }))
    console.log(out)
    process.exit(0)
  }
  // A PR source (`template: pr`) compiles to the PR Niceboard: an editor over the diff the JSON from
  // pr/Gather.ts holds, with the review written in the source. There is no plain page: the forge is it.
  if (at("--template") === "pr" || isPRSource(text)) {
    try {
      if (argv.includes("--check")) {
        const p = parsePR(text)
        console.log(JSON.stringify({ template: "pr", data: p.frontmatter.data, findings: p.findings.length, claims: p.claims.length, verdict: p.verdict?.lean ?? null }))
        process.exit(0)
      }
      if (plain) { console.error("Board: a PR board has no plain page; the forge's own page is that"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, buildPR(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof PRBoardError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  try {
    // --public: a board meant to leave the machine resolves no local file and renders nothing into .files/
    const links = argv.includes("--check") || argv.includes("--public") ? undefined : linkContext(src, out, at("--theme"), at("--icon"))
    const board = parseBoard(links ? relinkSource(readFileSync(src, "utf8"), links) : readFileSync(src, "utf8"))
    if (argv.includes("--check")) {
      console.log(JSON.stringify({ title: board.title, zones: board.zones.length, sketch: needsSketch(board) }))
      process.exit(0)
    }
    const opts: BuildOptions = { out, source: basename(src), themeFile: at("--theme"), iconFile: at("--icon"), noDiagrams: argv.includes("--no-diagrams"), noSketch: argv.includes("--no-sketch"), drawer: argv.includes("--no-drawer") ? false : undefined, links, public: argv.includes("--public") }
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, plain ? buildPlain(board, opts) : buildBoard(board, opts))
    console.log(out)
  } catch (e) {
    console.error(e instanceof BoardError ? `Board: ${e.message}` : e)
    process.exit(1)
  }
}
