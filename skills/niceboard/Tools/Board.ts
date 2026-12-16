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
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { COPY_SCRIPT, escapeHtml, imageRefusal, inline, MDB_CSS, MDB_SCRIPT, mermaidSvg, page, render } from "./render/RenderMarkdown.ts"
import { resetPreviewIds } from "./render/MarkdownPreview.ts"
import { MD_CLIENT_JS } from "./render/MdClient.ts"
import { corkHtml, RELS, ROUTE_JS, type CorkAnchor, type CorkEdge, type CorkNote, type Link, type Rel } from "./cork.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./render/DiagramViewer.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "./render/ErrorBanner.ts"
import { ChantierError, chantierFrom, chantierIn, chantierOf, recordChantier, setChantier, withChantier } from "./chantier.ts"
import { resolveTheme } from "./render/projectTheme.ts"
import { iconLink, resolveIcon, withIcon } from "./projectIcon.ts"
import { getClaudeHome } from "./claudeHome.ts"
import { MOTION_CSS } from "./shared/motion.ts"
import { I18N_JS } from "./shared/chrome.ts"
import { buildMeeting, isMeetingSource } from "./meeting/Meeting.ts"
import { MeetingError, parseMeeting } from "./meeting/parse.ts"
import { buildPR, isPRSource, parsePR, PRBoardError } from "./pr/PR.ts"
import { buildRequirementsWith, isRequirementsSource, parseRequirements, RequirementsError } from "./requirements/Requirements.ts"
import { ArchitectureError, buildArchitectureWith, isArchitectureSource, parseArchitecture } from "./architecture/Architecture.ts"
import { CodeExplainError, buildCodeExplain, isCodeExplainSource, parseCodeExplain } from "./codeexplain/CodeExplain.ts"
import { embedPage } from "./shared/embed.ts"
import { itemFieldLine, pickedIndex } from "./shared/questionfields.ts"
import { boardOf, frontmatterOf, LifecycleError, lifecycleHtml, lifecycleOf, syncSiblings } from "./shared/lifecycle.ts"
import { boardCommit, codeLink, codeLinkHtml, codeRefOf, fileLink } from "./shared/codelink.ts"
import type { BoardDoc } from "./shared/board-json.ts"
import { compareCaption, toBoardDoc } from "./shared/board-doc.ts"
import { PINS_CSS, PINS_JS, pinButtonHtml, pinPopHtml, pinsLayerHtml } from "./shared/pins.ts"
import { buildIssuesWith, isIssuesSource } from "./issues/Issues.ts"
import { BatchBoardError, buildBatchBoard, isBatchSource, parseBatchBoard } from "./batch/BatchBoard.ts"
import { PrototypeError, buildPrototype, isPrototypeSource } from "./prototype/Prototype.ts"
import { ProofsError, buildProofs, isDeploymentsSource, isProofsSource, parseProofs } from "./proofs/Proofs.ts"
import { DogfoodError, buildDogfood, isDogfoodSource, parseDogfood } from "./dogfood/Dogfood.ts"
import { isSessionSource, parseSession, placeholdersOf } from "./dogfood/Session.ts"
import { DesignError, designBoard, designFrontmatter, isDesignSource } from "./design/Design.ts"
import { ReleaseError, buildRelease, isReleaseSource, parseRelease } from "./release/Release.ts"
import { IssuesError, parseIssues } from "./issues/parse.ts"
import { InterfacesError, buildInterfaces, isInterfacesSource, parseInterfaces } from "./interfaces/Interfaces.ts"
import { curriculumHtml, curriculumRuntime, parseCurriculum, type Curriculum } from "./BoardCurriculum.ts"
import { withBuildFlags } from "./shared/buildflags.ts"
import { previewFlags, withBoardPreviews, writeBoardFile } from "./shared/writeboard.ts"

const HERE = import.meta.dir

// ── The model ─────────────────────────────────────────────────────────────────────────────────

export const STICKY_KINDS = ["risk", "habit", "works", "model", "gotcha", "idea", "fact"] as const
export type StickyKind = (typeof STICKY_KINDS)[number]
export type Sticky = { title: string; body?: string; so?: string; kind: StickyKind; links?: Link[] }
/** One option of a card: what the user picks, and what that pick changes, concretely. */
export type Option = { pick: string; effect: string }
/** A card answerable without the design doc: what is decided, each option's effect, why the lean. */
/** `n`: the card's stable number (Format.md § The design template), fixed when the card is created and never reused; without it a card is numbered by its place. */
/** `picked` (the option index the user chose) and `answer` (markdown: their words, or the decision as recorded), once folded into the source: a card with either is decided (Format.md § Decided cards). */
export type Decision = { n?: number; q: string; context: string; options: Option[]; lean?: number; leanWhy?: string; image?: string; link?: string; title?: string; stamp?: string; tick?: boolean; fields?: DField[]; picked?: number; answer?: string }
/** A card is decided once its source carries `picked` or `answer`: it is no longer the reader's to answer. */
export const isDecided = (d: Decision) => d.picked !== undefined || d.answer !== undefined
/** A labelled row on a card: a dim label, the value in contrast, and when `copy` is set a button that puts exactly `value` on the clipboard. */
export type DField = { label: string; value: string; copy?: boolean; link?: string; long?: boolean; editable?: boolean; placeholder?: string }
export type CompareSide = { title: string; who?: string; items: string[] }
export type Compare = { left: CompareSide; right: CompareSide; middle?: CompareSide; between?: string; caption?: string }
export type Tally = { n: string | number; label: string; pct?: number }
export type Idea = { headline: string; detail?: string }
/** The box where the user writes a message themselves (a facts page): who it goes to, in what language, and a hint. Never seeded. */
export type Reply = { to: string; lang?: string; hint?: string }
export type SeedItem = { text: string; shape?: "rectangle" | "ellipse" | "diamond" | "text"; link?: string; color?: string }
/** `scene` is the path of an Excalidraw file, relative to the board source; it is inlined at build and wins over `seed`. */
export type Sketch = { height?: string; hint?: string; seed?: SeedItem[]; library?: LibrarySpec[]; scene?: string }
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
  | { kind: "curriculum"; value: Curriculum }

export type Zone = { title: string; wide: boolean; lede?: string; segments: Segment[] }
/** `chantier` is the Orient `chantier` the board belongs to (`chantier: <slug>`, `chantier.ts`) */
/** `surface: "reading"`: the board is read, not brainstormed on (demo#668); shared/reading.css drops the brainstorm look and
 * its diagrams take the classic look. Set by the templates that compile through this board (design/Design.ts). */
export type Board = { title: string; intro: Segment[]; zones: Zone[]; drawer?: boolean; lang?: string; chantier?: string; frontmatter?: Record<string, string>; surface?: "reading" }

export class BoardError extends Error {}

// ── Parsing ───────────────────────────────────────────────────────────────────────────────────

const BLOCKS = ["stickies", "decisions", "compare", "tally", "idea", "sketch", "reply", "index", "curriculum"] as const

function fail(block: string, line: number, why: string): never {
  throw new BoardError(`board-${block} at line ${line}: ${why}`)
}

// a sticky's strings to other stickies: `links: [{ to: <title>, rel: <relation> }]`; every message names the
// sticky by its title and the link by its place in the list, counted from 1
function linksOf(v: unknown, block: string, line: number, who: string): Link[] {
  if (!Array.isArray(v)) fail(block, line, `${who}: links must be a list of { to, rel }`)
  return v.map((raw, j) => {
    const at = `${who}, link ${j + 1} of ${v.length}`
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(block, line, `${at} must be { to, rel }`)
    const o = raw as Record<string, unknown>
    const to = str(o.to, block, line, `${at}: to`), rel = str(o.rel, block, line, `${at}: rel`)
    if (!(RELS as readonly string[]).includes(rel)) fail(block, line, `${at}: rel "${rel}" is not one of ${RELS.join(", ")}`)
    return { to, rel: rel as Rel }
  })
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

/** A fenced block's YAML, refusing an unquoted " #" first. Shared with the templates beside this file. */
export function parseYaml(block: string, yaml: string, line: number): unknown {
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
  return data
}

/** One fenced `board-*` block, YAML-parsed and checked field by field. */
export function parseBlock(block: string, yaml: string, line: number): Segment {
  const data = parseYaml(block, yaml, line)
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
            ...(o.links === undefined ? {} : { links: linksOf(o.links, block, line, `sticky "${String(o.title)}"`) }),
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
          // a `tick` card is a check box: one option, picked when ticked and cleared when unticked (the pick and its export are an option's);
          // a second option is a second box beside it, the alternative (a "not to file" box beside a "filed" one): ticking one clears the other,
          // and ticking the second opens the card's note, so the reason travels with the pick
          const tick = o.tick === true
          if (o.tick !== undefined && typeof o.tick !== "boolean") fail(block, line, `${n}.tick: true or false`)
          if (options.length < (tick ? 1 : 2) || (tick && options.length > 2)) fail(block, line, tick ? `${n}: a tick card has one or two options, one check box each` : `${n}: a decision needs at least two options`)
          const fields = o.fields === undefined ? undefined : list(o.fields, block, line, `${n}.fields`).map((raw2, k): DField => {
            const f = obj(raw2, block, line, `${n}.fields[${k}]`)
            const link = f.link === undefined ? undefined : str(f.link, block, line, `${n}.fields[${k}].link`)
            if (link !== undefined && !/^https?:\/\//i.test(link)) fail(block, line, `${n}.fields[${k}].link: a field link is http(s)`)
            if (f.editable !== undefined && typeof f.editable !== "boolean") fail(block, line, `${n}.fields[${k}].editable: true or false`)
            // an editable row may start empty, its `placeholder` saying what to write; any other row needs a value
            const placeholder = f.placeholder === undefined ? undefined : str(f.placeholder, block, line, `${n}.fields[${k}].placeholder`)
            const value = f.editable === true && f.value === "" ? "" : str(f.value, block, line, `${n}.fields[${k}].value`)
            return { label: str(f.label, block, line, `${n}.fields[${k}].label`), value, ...(placeholder && f.editable === true ? { placeholder } : {}), ...(f.copy === true ? { copy: true } : {}), ...(f.long === true ? { long: true } : {}), ...(f.editable === true ? { editable: true } : {}), ...(link ? { link } : {}) }
          })
          // an edit goes out under its row's label, so two editable rows of one card never share one
          const editables = (fields ?? []).filter((f) => f.editable).map((f) => f.label)
          const twice = editables.find((l, k) => editables.indexOf(l) !== k)
          if (twice !== undefined) fail(block, line, `${n}.fields: two editable rows are both labelled "${twice}", and an edit is exported under its label`)
          const lean = o.lean === undefined ? undefined : Number(o.lean)
          if (lean !== undefined && !(Number.isInteger(lean) && lean >= 0 && lean < options.length)) {
            fail(block, line, `${n}: lean ${o.lean} is not an option index (0 to ${options.length - 1})`)
          }
          if (lean !== undefined && o.lean_why === undefined) fail(block, line, `${n}: a lean needs "lean_why": the consequence of taking it`)
          // A card may carry a picture and a title link (a game cover, a product page). The picture is
          // https or a path relative to the page, so a board built offline keeps working offline.
          const image = o.image === undefined ? undefined : str(o.image, block, line, `${n}.image`)
          // the same rule as a markdown picture (imageRefusal): https, or a relative path inside the board's folder
          const imageWhy = image === undefined ? null : imageRefusal(image)
          if (imageWhy) fail(block, line, `${n}.image: an image is https or a relative path inside the board's folder: ${imageWhy}`)
          const link = o.link === undefined ? undefined : str(o.link, block, line, `${n}.link`)
          if (link !== undefined && !/^https?:\/\//i.test(link)) fail(block, line, `${n}.link: a card link is http(s)`)
          const d: Decision = { q: str(o.q, block, line, `${n}.q`), context, options, lean, leanWhy: lean === undefined ? undefined : str(o.lean_why, block, line, `${n}.lean_why`) }
          if (image !== undefined) d.image = image
          if (link !== undefined) d.link = link
          if (o.title !== undefined) d.title = str(o.title, block, line, `${n}.title`)
          if (o.stamp !== undefined) d.stamp = str(o.stamp, block, line, `${n}.stamp`)
          if (tick) d.tick = true
          if (fields) d.fields = fields
          // a decided card has `picked` (an option index) or `answer` (markdown) or both; either alone settles it
          const picked = pickedIndex(o.picked, options.length)
          if (picked === null) fail(block, itemFieldLine(yaml, line, i, "picked"), `${n}: picked must be an option index, 0 to ${options.length - 1}`)
          if (picked !== undefined) d.picked = picked
          if (o.answer !== undefined) d.answer = str(o.answer, block, line, `${n}.answer`)
          if (o.n !== undefined) {
            if (!(typeof o.n === "number" && Number.isInteger(o.n) && o.n > 0)) fail(block, line, `${n}.n: a card's number is a whole number from 1 (got "${String(o.n)}")`)
            d.n = o.n
          }
          return d
        }),
      }
    case "compare": {
      const o = obj(data, block, line, "the block")
      const value: Compare = { left: side(o.left, line, "left"), right: side(o.right, line, "right"), between: o.between === undefined ? undefined : str(o.between, block, line, "between") }
      // A third option is a card of its own, in the middle. The two exclude each other: with three cards there is no "vs".
      if (o.middle !== undefined) {
        if (o.between !== undefined) fail(block, line, `"middle" and "between" exclude each other: with three cards, put the third option in "middle" and drop "between"`)
        value.middle = side(o.middle, line, "middle")
      }
      if (o.caption !== undefined) value.caption = str(o.caption, block, line, "caption")
      return { kind: "compare", value }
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
    case "curriculum":
      return { kind: "curriculum", value: parseCurriculum(data, line, (why) => fail(block, line, why)) }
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
      let scene: string | undefined
      if (o.scene !== undefined) {
        scene = str(o.scene, block, line, "scene")
        if (/^[a-z][a-z0-9+.-]*:/i.test(scene) || scene.startsWith("//")) fail(block, line, `scene must be a path relative to the board source, not a URL: "${scene}"`)
      }
      // a bare number (YAML `height: 420`) is no CSS length and collapsed the wall to nothing, twice on 2026-10-06
      const h = o.height === undefined ? undefined : str(o.height, block, line, "height")
      return { kind: "sketch", value: { height: h !== undefined && /^\d+(\.\d+)?$/.test(h) ? h + "px" : h, hint: o.hint === undefined ? undefined : str(o.hint, block, line, "hint"), seed, library, scene } }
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

/**
 * The longest a sticky may be, body plus `so`, before the compiler asks for a split.
 * Measured 2026-11-10 03:37 over every `.md` under `.local/` holding a `board-stickies` block, `.attic/` (quarantined copies) excluded:
 * 663 stickies in 28 boards, median 219, p90 401, p95 476, p99 845.
 * 500 sits just above the 95th percentile (28 stickies in 6 boards warn); 600 would be the 97th (20 in 5).
 * It only warns, so no board that builds today stops building.
 */
export const STICKY_LIMIT = 500

export type LongSticky = { line: number; title: string; length: number }

/** The stickies over the limit in a board source, each with the source line of its `- title:` entry. Pure; the compiler prints them. */
export function longStickies(src: string, limit = STICKY_LIMIT): LongSticky[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n")
  const found: LongSticky[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^(`{3,}|~{3,})\s*board-stickies\s*$/.exec(lines[i]!)
    if (!m) continue
    const start = i
    const body: string[] = []
    for (i++; i < lines.length && !lines[i]!.startsWith(m[1]!); i++) body.push(lines[i]!)
    let seg: Segment
    try { seg = parseBlock("stickies", body.join("\n"), start + 1) } catch { continue }
    if (seg.kind !== "stickies") continue
    const dashes = body.map((l, j) => (/^\s*-\s/.test(l) ? j : -1)).filter((j) => j >= 0)
    const top = Math.min(...dashes.map((j) => body[j]!.length - body[j]!.trimStart().length))
    const items = dashes.filter((j) => body[j]!.length - body[j]!.trimStart().length === top)
    seg.items.forEach((x, k) => {
      const length = (x.body ?? "").length + (x.so ?? "").length
      if (length > limit) found.push({ line: start + 2 + (items[k] ?? 0), title: x.title, length })
    })
  }
  return found
}

/** One warning per long sticky: where it is, how long, and what to do. */
export function longStickyWarnings(src: string, limit = STICKY_LIMIT): string[] {
  return longStickies(src, limit).map((x) => `Board: line ${x.line}: sticky "${x.title}" is ${x.length} characters (limit ${limit}); split it into several stickies, one idea each, or pass --allow-long-stickies`)
}

/** WCAG relative luminance of a `#rgb` or `#rrggbb` colour; `null` for anything else (a name, a variable). */
export function luminance(hex: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

export type DiagramContrast = { line: number; cls: string; fill: string; color: string; ratio: number | null; why: string }

/**
 * Diagram classes a reader cannot read, from every `classDef` in a Mermaid block of the source.
 * Two failures, both seen on real boards:
 * text under 4.5:1 against its own fill (WCAG AA), and a dark fill at all, because the hand-drawn
 * look hatches the fill in strokes that bury light text, and a theme that forces the light
 * rendering shows that variant even on a dark page. A light fill (luminance at least 0.5) with
 * dark text reads in every theme.
 * Pure; the compiler prints them.
 */
export function diagramContrastIssues(src: string): DiagramContrast[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n")
  const found: DiagramContrast[] = []
  let inMermaid = false
  lines.forEach((l, i) => {
    if (/^(`{3,}|~{3,})\s*mermaid\s*$/.test(l)) { inMermaid = true; return }
    if (inMermaid && /^(`{3,}|~{3,})\s*$/.test(l)) { inMermaid = false; return }
    if (!inMermaid) return
    const m = /^\s*classDef\s+([\w,-]+)\s+(.*)$/.exec(l)
    if (!m) return
    const props = Object.fromEntries(m[2]!.replace(/;\s*$/, "").split(",").map((kv) => kv.split(":").map((x) => x.trim())).filter((kv) => kv.length === 2))
    const fill = props.fill
    if (!fill) return
    const color = props.color ?? "#333333"
    const lf = luminance(fill), lc = luminance(color)
    if (lf === null) return
    const ratio = lc === null ? null : (Math.max(lf, lc) + 0.05) / (Math.min(lf, lc) + 0.05)
    const why: string[] = []
    if (lf < 0.5) why.push(`fill ${fill} is dark (luminance ${lf.toFixed(2)}, want at least 0.50): the hand-drawn hatching buries text on it`)
    if (ratio !== null && ratio < 4.5) why.push(`text ${color} on ${fill} is ${ratio.toFixed(1)}:1 (want at least 4.5:1)`)
    if (why.length) found.push({ line: i + 1, cls: m[1]!, fill, color, ratio, why: why.join("; ") })
  })
  return found
}

/** One warning per unreadable diagram class: where, which, and the fix. */
export function diagramContrastWarnings(src: string): string[] {
  return diagramContrastIssues(src).map((x) => `Board: line ${x.line}: classDef ${x.cls}: ${x.why}; use a light fill with dark text (for instance fill:#e4eefa,stroke:#1F5FAD,color:#111)`)
}

export function parseBoard(src: string): Board {
  let text = src
  let offset = 0
  let drawer: boolean | undefined
  let lang: string | undefined
  let chantier: string | undefined
  let frontmatter: Record<string, string> | undefined
  let surface: "reading" | undefined
  const fm = /^---\n[\s\S]*?\n---\n/.exec(text)
  if (fm) {
    // flat `key: value` lines, as every template reads them: the lifecycle keys need nothing deeper (pm#84)
    frontmatter = Object.fromEntries([...fm[0].matchAll(/^([A-Za-z][\w-]*):[ \t]*(.*?)[ \t]*$/gm)].map((m) => [m[1]!, m[2]!.replace(/^(["'])(.*)\1$/, "$2")]))
    // `drawer: off` in the frontmatter turns the live Claude drawer off for this board
    if (/^drawer:\s*(off|false|no)\s*$/mi.test(fm[0])) drawer = false
    // `lang: fr` is the page's language: <html lang>, and the words the runtime writes on it
    // `surface: reading` asks for the reading page (demo#668): a text read top to bottom, such as talk notes, never the brainstorm look
    if (/^surface:\s*reading\s*$/m.test(fm[0])) surface = "reading"
    lang = /^lang:\s*([a-z]{2,3}(?:-[A-Za-z0-9]+)?)\s*$/m.exec(fm[0])?.[1]
    // `chantier: <slug>` names the Orient `chantier` the board belongs to, by Orient's own rule (`chantier.ts`)
    try { chantier = chantierIn(fm[0]) } catch (e) { throw new BoardError((e as Error).message) }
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
  const board: Board = {
    title,
    drawer,
    lang,
    ...(chantier ? { chantier } : {}),
    ...(frontmatter ? { frontmatter } : {}),
    ...(surface ? { surface } : {}),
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
  checkLinks(board)
  checkCardNumbers(board)
  const blocks = [...board.intro, ...board.zones.flatMap((z) => z.segments)].flatMap((s) => (s.kind === "curriculum" ? [s.value] : []))
  if (blocks.length > 1) fail("curriculum", blocks[1]!.line, "only one curriculum block per board: a module's verdict is kept under its id")
  return board
}

/** Stable card numbers (`n:`): given on every card or on none, and never two cards under one number. */
function checkCardNumbers(b: Board) {
  const cards = [...b.intro, ...b.zones.flatMap((z) => z.segments)].flatMap((s) => (s.kind === "decisions" ? s.items : []))
  const numbered = cards.filter((d) => d.n !== undefined)
  if (!numbered.length) return
  if (numbered.length < cards.length) throw new BoardError(`card « ${cards.find((d) => d.n === undefined)!.q} » has no n:: give every card its number, or none`)
  const seen = new Map<number, string>()
  for (const d of numbered) {
    if (seen.has(d.n!)) throw new BoardError(`card number ${d.n} is used twice: « ${seen.get(d.n!)} » and « ${d.q} »; a number names one card`)
    seen.set(d.n!, d.q)
  }
}

/** Every string ties two stickies of this board: a `to` that names no sticky, or names the sticky itself, fails the build. */
function checkLinks(b: Board) {
  const all = [...b.intro, ...b.zones.flatMap((z) => z.segments)].flatMap((s) => (s.kind === "stickies" ? s.items : []))
  const titles = new Set(all.map((x) => x.title))
  for (const x of all) for (const l of x.links ?? []) {
    if (!titles.has(l.to)) throw new BoardError(`sticky "${x.title}": its link "${l.rel}" goes to "${l.to}", which is no sticky's title on this board`)
    if (l.to === x.title) throw new BoardError(`sticky "${x.title}": a link cannot go to the sticky itself`)
  }
}

// ── The plain reference page: the same source, board blocks spelled as markdown ──────────────

export function toMarkdown(b: Board): string {
  const seg = (s: Segment): string => {
    switch (s.kind) {
      case "markdown": return s.text
      case "mermaid": return "```mermaid\n" + s.source + "\n```"
      case "idea": return `> **${s.value.headline.replace(/\n/g, " ")}**${s.value.detail ? `\n>\n> ${s.value.detail}` : ""}`
      case "stickies": return s.items.map((x) => `- **${x.title}** (${x.kind}). ${x.body ?? ""}${x.so ? ` *${x.so}*` : ""}${(x.links ?? []).map((l) => `\n  - ${l.rel} → *${l.to}*`).join("")}`).join("\n\n")
      case "tally": return "| | |\n|---|---|\n" + s.items.map((t) => `| ${t.n} | ${t.label} |`).join("\n")
      case "compare": return [s.value.left, ...(s.value.middle ? [s.value.middle] : []), s.value.right].map((c) => `**${c.title}**${c.who ? ` (${c.who})` : ""}\n\n${c.items.map((i) => `- ${i}`).join("\n\n")}`).join("\n\n")
      case "decisions": return s.items.map((d, i) => `${i + 1}. **${d.link ? `[${d.q}](${d.link})` : d.q}** ${d.context}\n${d.options.map((o, k) => `   - **${o.pick}**${k === d.lean ? " (my lean)" : ""}: ${o.effect}`).join("\n")}${d.leanWhy ? `\n\n   *Why the lean:* ${d.leanWhy}` : ""}${isDecided(d) ? `\n\n   *Decided${d.picked !== undefined ? `: ${d.options[d.picked]!.pick}` : ""}.*${d.answer ? ` ${d.answer}` : ""}` : ""}`).join("\n\n")
      case "reply": return `**Your reply to ${s.value.to}**${s.value.lang ? ` (${s.value.lang})` : ""}${s.value.hint ? `. ${s.value.hint}` : ""}\n\n*(written on the board)*`
      case "index": {
        const esc = (t: string) => t.replace(/[[\]\\]/g, "\\$&")
        return s.value.items.map((x) => `- ${x.link ? `[${esc(x.title)}](${x.link})` : esc(x.title)}${x.meta ? ` · ${x.meta}` : ""}`).join("\n")
      }
      case "curriculum": return s.value.tracks.map((t) => `**${t.name}**\n\n${s.value.modules.filter((m) => m.track === t.id).map((m) => `- \`${m.id}\` ${m.name} (N${m.level}${m.status === "sketch" ? "" : `, ${m.status}`})${m.requires.length ? `, after ${m.requires.join(", ")}` : ""}${m.summary ? `. ${m.summary.replace(/\n+/g, " ")}` : ""}`).join("\n\n")}`).join("\n\n") + (s.value.series.length ? "\n\n" + s.value.series.map((x) => `**${x.name}**${x.audience ? ` (${x.audience})` : ""}\n\n${x.modules.map((id) => `1. \`${id}\``).join("\n")}`).join("\n\n") : "")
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

/** `sha`: the commit the board's code refs are read at (its `sha:` frontmatter), else the repository's HEAD. */
export type LinkContext = { outDir: string; sourceDir: string; sidecar: string; themeFile?: string; iconFile?: string; rendered: Map<string, string>; sha?: string; preview?: { noGh: boolean; public: boolean } }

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
  // the plain page is drawn by page(), which declares lang="fr"
  const theme = resolveTheme(out, { themeFile: ctx.themeFile, lang: "fr" })
  mkdirSync(ctx.sidecar, { recursive: true })
  writeBoardFile(out, withIcon(page(frontmatterTable(text) + render(text), first ? first.replace(/^#\s+/, "").replace(/[*_`]/g, "") : basename(md), relative(ctx.outDir, md), theme.css, theme.source), resolveIcon(out, { iconFile: ctx.iconFile })), { ...(ctx.preview ?? previewFlags(process.argv.slice(2))), runtime: true })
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

/**
 * A picture is written as the source wrote it, relative to the source's folder, and is not rebased (an image must stay inside the
 * folder it names). Built into another folder with `--out`, the page then cannot find its pictures: say so, with the count
 * and where the page went, rather than ship a board of broken-image marks (pm#146).
 */
export function relativePictureWarning(raw: string, source: string, out: string): string | null {
  const outDir = dirname(resolve(out))
  if (outDir === dirname(resolve(source))) return null
  // fenced code shows pictures, it does not use them (a board-* block is YAML the board reads, so it stays)
  let fence = ""
  let board = false
  const kept: string[] = []
  for (const line of raw.split("\n")) {
    const f = /^ {0,3}(`{3,}|~{3,})\s*(\S*).*$/.exec(line)
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && !f[2]) { fence = ""; board = false } else if (board) kept.push(line)
      continue
    }
    if (f) { fence = f[1]!; board = f[2]!.startsWith("board-"); continue }
    kept.push(line)
  }
  const text = kept.join("\n").replace(/`[^`\n]*`/g, " ")
  const srcs = [
    ...[...text.matchAll(/!\[[^\]]*\]\(((?:[^()\s]|\([^()\s]*\))+)/g)].map((m) => m[1]!),
    ...[...text.matchAll(/^\s*(?:-\s+)?image:\s*["']?([^\s"']+)/gm)].map((m) => m[1]!),
  ].filter((s) => !/^[a-z][a-z0-9+.-]*:/i.test(s) && !s.startsWith("/"))
    // a picture that exists beside the page it is written to loads there: nothing to say
    .filter((s) => !existsSync(join(outDir, s.replace(/[?#].*$/s, ""))))
  if (!srcs.length) return null
  return `Board: ${srcs.length} picture${srcs.length === 1 ? "" : "s"} in ${basename(source)} use a path relative to its folder, and the page is written to ${outDir}: ${srcs.length === 1 ? "it" : "they"} will not load there. Build beside the source, or put the pictures beside the page.`
}

/** Whether the `]` at `close` ends the text of an image, `![alt]`, rather than of a link: the matching `[` is found by depth, so `[![a](s.png)](u)` is a link around an image. */
function closesImage(line: string, close: number): boolean {
  let depth = 0
  for (let i = close - 1; i >= 0; i--) {
    if (line[i] === "]") depth++
    else if (line[i] === "[") { if (depth === 0) return line[i - 1] === "!"; depth-- }
  }
  return false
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
    return line.replace(/\]\(([^)\s]+)\)/g, (whole, url: string, at: number, all: string) => {
      // An image is not a link to a page: its source stays as written, beside the board, and the renderer's image rule
      // (https or a path inside the board's folder) judges it. Rebasing it would send it above the folder it must stay in.
      if (closesImage(all, at)) return whole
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
  const bases = [ctx.sourceDir, root, getClaudeHome()].filter(Boolean) as string[]
  return html.replace(/(<a\b[^>]*>)?<code>([^<]+)<\/code>/g, (whole, open: string | undefined, code: string) => {
    if (open) return whole
    const text = code.replace(/&amp;/g, "&").trim()
    // `path:line` or `path:a-b` naming a file of the repository opens in the IDE at its lines (shared/codelink.ts);
    // prose that only looks like one (an address, a ratio) names no file at the commit and stays code. A ref that does
    // name a file says why it cannot open beside it, as Format.md § Code references asks: lines past its end, or the
    // IDE not built yet (#247)
    if (codeRefOf(text) && root) {
      const o = { sourcePath: join(ctx.sourceDir, "_.md"), out: join(ctx.outDir, "_.html"), sha: ctx.sha }
      const l = codeLink(text, o)
      if (l.href || l.state === "unbuilt" || l.state === "past-end") return codeLinkHtml(text, o, {}, l)
      return whole
    }
    if (!/^[~\w.@/-]+$/.test(text) || !text.includes("/") || text.startsWith("//")) return whole
    const candidates = text.startsWith("~/") ? [join(home, text.slice(2))] : isAbsolute(text) ? [text] : bases.map((b) => join(b, text))
    for (const c of candidates) {
      // a file of the repository at the board's commit opens in the IDE, as a `path:line` does, once its instance is built;
      // it is read at that commit, so a file the working tree has moved or not yet checked out still opens
      const ide = root ? fileLink(text, c, { sourcePath: join(ctx.sourceDir, "_.md"), out: join(ctx.outDir, "_.html"), sha: ctx.sha }) : null
      if (ide) return codeLinkHtml(text, { out: join(ctx.outDir, "_.html") }, {}, ide)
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

export function handDrawn(source: string, look: "handDrawn" | "classic" = "handDrawn"): string {
  if (/^---\n/.test(source)) {
    return /\blook\s*:/.test(source) ? source : source.replace(/^---\nconfig:\n/, `---\nconfig:\n  look: ${look}\n`)
  }
  return `---\nconfig:\n  look: ${look}\n---\n${source}`
}

/** The look the board being drawn gives its diagrams: hand-drawn on a brainstorm, classic on a reading surface. */
let diagramLook: "handDrawn" | "classic" = "handDrawn"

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
let compareCount = 0
/** One figure: the source drawn light and dark (hand-drawn, ELK), its copy and sketch tools, its caption.
 * Exported for the templates beside this file; `edit: false` leaves out the sketch editor, which only a
 * brainstorm board's runtime opens. */
export function diagram(source: string, noDiagrams: boolean, edit = true): string {
  const n = ++svgCount
  const pair = noDiagrams
    ? null
    : (["default", "dark"] as const).map((t) => mermaidSvg(readableLayout(handDrawn(source, diagramLook)), t)?.replaceAll("my-svg", `bsvg-${n}-${t}`) ?? null)
  const svgs = pair && pair[0] && pair[1]
    ? `<div class="m-light">${pair[0]}</div><div class="m-dark">${pair[1]}</div>`
    : `<pre class="m-src">${escapeHtml(source)}</pre>`
  const sketch = edit && isFlowchart(source)
    ? `<button class="btn edit" data-mermaid="${escapeHtml(Buffer.from(source).toString("base64"))}" data-key="flow-${n}">✎ edit as sketch</button>`
    : ""
  const copy = `<button class="btn copysrc" data-src="${escapeHtml(Buffer.from(mermaidBody(source)).toString("base64"))}" title="copy this diagram's Mermaid source">⧉ copy mermaid</button>`
  const cap = caption(source)
  // the export buttons: shared/figexport.js hears them on every template; the file is named by the caption only when the source gives one
  const named = /^\s*%%\s*caption:\s*(.+)$/m.exec(source)
  const exp = (kind: string, label: string, hint: string) => `<button type="button" class="btn figexport" data-export="${kind}" title="${hint}">${label}</button>`
  const exports = exp("svg", "⬇ SVG", "download this diagram as a standalone SVG file") + exp("png", "⬇ PNG", "download this diagram as a PNG image (2x)") + exp("copy", "⧉ copy image", "copy this diagram as an image, to paste into Discord or a pad")
  return `<figure class="figwrap" id="nb-f${n}"${nk("figure", cap, source)}><div class="figtools"${named ? ` data-caption="${escapeHtml(named[1]!.trim())}"` : ""}>${copy}${exports}${sketch}</div><div class="fig" data-fig="${n}" data-zoom>${svgs}</div><figcaption><span class="fn">${n}</span>${inline(cap)}</figcaption></figure>`
}

/** shared/motion.css: the motion layer every template inlines. */
export { MOTION_CSS }

/** shared/page.js: the helpers every niceboard runtime shares (window.NB), inlined before them. */
export const SHARED_JS = readFileSync(join(import.meta.dir, "shared/page.js"), "utf8") + "\n" +
  // shared/chrome.json + shared/i18n.js: NB.t, the board chrome's words in the page's language
  I18N_JS + "\n" +
  // shared/drafts.js: NB.drafts, the one helper that keeps a box's unsent words in localStorage (threads keep an edit's there)
  readFileSync(join(import.meta.dir, "shared/drafts.js"), "utf8") + "\n" +
  // shared/viewhistory.js: NB.viewHistory, Back and Forward step through the view tabs a reader opened (state only, the hash stays free)
  readFileSync(join(import.meta.dir, "shared/viewhistory.js"), "utf8") + "\n" +
  // shared/attachments.js: NB.attachments, paste or drop a file into any text box (the reply box, the drawer's chat)
  readFileSync(join(import.meta.dir, "shared/attachments.js"), "utf8") + "\n" +
  // shared/figexport.js: NB.figexport, a diagram figure as an SVG file, a PNG file or a copied image (needs NB.attachments for the copy)
  readFileSync(join(import.meta.dir, "shared/figexport.js"), "utf8") + "\n" +
  // mdlive's styles ride with it, so every textarea marked data-md gets its live box styled on any template
  `window.NB_MDLIVE_CSS=${JSON.stringify(readFileSync(join(import.meta.dir, "shared/mdlive.css"), "utf8")).replaceAll("<", "\\u003c")};\n` +
  readFileSync(join(import.meta.dir, "shared/mdlive.js"), "utf8")
/**
 * The page's markdown bundle (render/MdClient.ts) as its script element: the CommonMark and GFM parser every text box reads with,
 * for its live box (NB.mdSource), its Preview (NB.mdPreview) and the drawer (NB.mdChat). Every template that draws a `data-md` box
 * ships it before its runtime, so no box on any board falls back to the line patterns of shared/mdlive.js.
 */
export const MDCLIENT_TAG = `<script id="mdclient">\n${MD_CLIENT_JS}\n</script>\n`
/** shared/mdlive.css: the look of a box that takes its Markdown live (#109), for a template that attaches one. */
/** shared/tally.css: the tally block's look, for every template that renders tallyHtml(). */
export const TALLY_CSS = readFileSync(join(import.meta.dir, "shared/tally.css"), "utf8")
export const MDLIVE_CSS = readFileSync(join(import.meta.dir, "shared/mdlive.css"), "utf8")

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
  return `<div class="bidx"${x.cap ? ` data-cap="${x.cap}"` : ""}><div class="bidx-bar"><input type="search" class="bidx-q" name="board-index-search" placeholder="${escapeHtml(x.placeholder ?? "search this list…")}" aria-label="${escapeHtml(x.placeholder ?? "search this list")}"><span class="bidx-count" aria-live="polite">${x.items.length} listed</span><button type="button" class="btn bidx-clear" hidden>clear</button></div>${chips ? `<div class="bidx-facets">${chips}</div>` : ""}<ol class="bidx-list">${items}</ol><button type="button" class="btn bidx-show" hidden>show more</button><p class="bidx-none" hidden>Nothing matches.</p></div>`
}

// ── What changed since the last build ────────────────────────────────────────────────────────
//
// Every element a reader would notice moving gets a stable key and a content hash. The key is a
// content identity scoped by its zone (a sticky by its title, a card by its question), never the
// s1, s2 counters, which shift when a sticky is inserted above and would mark everything after it.
// A build diffs its hashes against the manifest beside the board and stamps what was added or
// changed with `data-new="<content hash>"`, so a badge belongs to one version of one element. A stamp
// stays across builds for as long as that version stands (the reader reads them one at a
// time, so one not yet reached must still be there after the next update); the reader's browser
// keeps which versions they dismissed. The stamp is an attribute, never a script value: the live layer
// reloads whenever a script differs.

/** Key to content hash, per element. */
export type Hashes = Record<string, string>
/** What sits beside the board as `<board>.manifest.json`: an id for this state, the versions still stamped, and every element's hash. */
export type Manifest = { build: string; stamped: string[]; elements: Hashes; chantier?: string; lang?: string }

let hashes: Hashes = {}
let zoneNow = "hero"
// What board.json takes from the HTML pass (demo#828): the `data-nk` key and the element id drawn for each node of the
// tree, by object identity. Recorded as a side effect of drawing; nothing here is read back into the html (J4).
let keyOf = new Map<object, string>()
let anchorOf = new Map<object, string>()
let drawing: Segment | null = null
const ordinals = new Map<string, number>()
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16)

/** Register an element under a key unique in this build, and return the attribute that names it. */
function nk(kind: string, id: string, content: unknown): string {
  const base = `${zoneNow}/${kind}/${id}`
  const n = (ordinals.get(base) ?? 0) + 1
  ordinals.set(base, n)
  const key = n > 1 ? `${base}~${n}` : base
  hashes[key] = hash(content)
  if (drawing && !keyOf.has(drawing)) keyOf.set(drawing, key)
  if (content && typeof content === "object") keyOf.set(content, key)
  return ` data-nk="${escapeHtml(key)}"`
}
/** An ordinal id for kinds with no natural name (the second tally in a zone is `tally/2`). */
function nth(kind: string): string {
  const base = `${zoneNow}/${kind}#`
  const n = (ordinals.get(base) ?? 0) + 1
  ordinals.set(base, n)
  return String(n)
}

/**
 * The stamps for this build. No previous manifest stamps nothing: a first build has no "before".
 * After that, an element is stamped when it is new or changed, and stays stamped for as long as its
 * content is the one that was stamped; an element that is gone takes its stamp with it. Whether they
 * dismissed a stamped version is the browser's to know, never the compiler's.
 * A translation is not news (#722): when both builds name a language and it differs, every hash moved
 * because the words did, so nothing is stamped and the new language is recorded. A manifest that names
 * no language, or a build that names none, diffs as before.
 */
export function diffBuild(prev: Manifest | null, elements: Hashes, lang?: string): Manifest {
  const tag = lang ? { lang } : {}
  if (!prev) return { build: hash({ first: elements }).slice(0, 12), stamped: [], elements, ...tag }
  if (translated(prev, lang)) return { build: hash({ translated: lang, elements }).slice(0, 12), stamped: [], elements, ...tag }
  const kept = new Set(prev.stamped)
  const stamped = Object.keys(elements).filter((k) => prev.elements[k] !== elements[k] || kept.has(k))
  return { build: hash({ stamped, elements }).slice(0, 12), stamped, elements, ...tag }
}

/** Whether this build is the previous one in another language: both name one and they differ. */
export function translated(prev: Manifest, lang?: string): boolean {
  return !!prev.lang && !!lang && prev.lang !== lang
}

/**
 * The other manifests that belong to the same source: `x.md` is built to `x.board.html` by default and to
 * whatever `--out` names otherwise, so a board built both ways keeps two manifests and a build diffs against
 * only one. Returns those beside the output other than the one this build uses; never touches them.
 */
export function siblingManifests(src: string, out: string, exists: (p: string) => boolean = existsSync): string[] {
  const stem = basename(src).replace(/\.md$/, "")
  const mine = manifestPath(out)
  return [`${stem}.manifest.json`, `${stem}.board.manifest.json`].map((n) => join(dirname(out), n)).filter((p) => p !== mine && exists(p))
}

/** The warning for a build that finds a second manifest for its source, naming both files; null when there is none. */
export function secondManifestWarning(src: string, out: string, exists?: (p: string) => boolean): string | null {
  const others = siblingManifests(src, out, exists)
  return others.length ? `Board: ${others.join(", ")} also belongs to ${basename(src)}; this build diffs against ${manifestPath(out)} only, so the "new" badges of the two can disagree. Delete the one you no longer build to.` : null
}

/** Put the stamps and the build id into the html; keys are matched in their escaped attribute form. */
export function stampHtml(html: string, m: Manifest): string {
  let out = html
  for (const k of m.stamped) out = out.replaceAll(`data-nk="${escapeHtml(k)}"`, `data-nk="${escapeHtml(k)}" data-new="${m.elements[k]}"`)
  return out
}

/** The manifest beside a board: `x.board.html` keeps `x.board.manifest.json`. */
export function manifestPath(out: string): string {
  return out.replace(/\.html?$/, "") + ".manifest.json"
}

/**
 * After any template wrote its page: a `--chantier` the page does not carry yet goes into its head (a template built
 * in a child process, such as implementation, never saw the flag), and the manifest beside it says the page's `chantier`.
 * A page that is no board is left alone.
 */
export function stampChantier(out: string, flag?: string): void {
  let html = ""
  try { html = readFileSync(out, "utf8") } catch { return }
  if (!/window\.BRAINSTORM_KEY=/.test(html)) return
  if (flag && chantierOf(html) !== flag) { html = withChantier(html, flag); writeFileSync(out, html) /* writeboard-ok: the page already carries its cards */ }
  recordChantier(manifestPath(out), chantierOf(html))
}

export function readManifest(path: string): Manifest | null {
  try {
    const m = JSON.parse(readFileSync(path, "utf8")) as Manifest
    return m && typeof m.build === "string" && Array.isArray(m.stamped) && m.elements && typeof m.elements === "object" ? m : null
  } catch {
    return null
  }
}

let stickyCount = 0
let stickyBlocks = 0
// the strings between stickies: where each sticky is drawn (its key, zone and block), and every link resolved
type StickyAt = { k: string; zone: string; block: string; title: string; kind: StickyKind; excerpt: string }
let stickyAt = new WeakMap<Sticky, StickyAt>()
let links: { from: StickyAt; to: StickyAt; rel: Rel }[] = []
let boardFr = false
/**
 * Keys and blocks in the order the build draws them (the zones, then the hero, as buildBoardWith does), so a link
 * knows the key of the sticky it ends on before that sticky is drawn; a title shared by two stickies resolves to
 * the one in the linking sticky's own block first.
 */
function indexLinks(b: Board) {
  stickyAt = new WeakMap(); links = []
  let k = 0, blk = 0
  const placed: { x: Sticky; at: StickyAt }[] = []
  const visit = (segs: Segment[], zone: string) => segs.forEach((s) => {
    if (s.kind !== "stickies") return
    const block = `b${++blk}`
    for (const x of s.items) { const at = { k: `s${++k}`, zone, block, title: x.title, kind: x.kind, excerpt: [x.body ?? "", x.so ?? ""].join(" ") }; stickyAt.set(x, at); placed.push({ x, at }) }
  })
  b.zones.forEach((z) => visit(z.segments, z.title))
  visit(b.intro, b.title)
  for (const { x, at } of placed) for (const l of x.links ?? []) {
    const same = placed.filter((p) => p.x.title === l.to)
    const to = (same.find((p) => p.at.block === at.block) ?? same[0])?.at
    if (to) links.push({ from: at, to, rel: l.rel })
  }
}
/** The corkboard of one block and its cards / corkboard switch, both empty when no string touches the block. */
function corkFor(block: string, items: { x: Sticky; k: string }[]): { bar: string; html: string } {
  const mine = links.filter((l) => l.from.block === block || l.to.block === block)
  if (!mine.length) return { bar: "", html: "" }
  const notes: CorkNote[] = items.map(({ x, k }) => ({ k, title: x.title, kind: STICKY_CLASS[x.kind], excerpt: stickyAt.get(x)?.excerpt ?? "" }))
  const at = new Map(notes.map((n, i) => [n.k, i]))
  const anchors: CorkAnchor[] = []
  const end = (s: StickyAt, dir: "out" | "in") => {
    if (s.block === block) return at.get(s.k)!
    const key = dir + ":" + s.k
    if (!at.has(key)) { anchors.push({ k: s.k, title: s.title, zone: s.zone, dir }); at.set(key, notes.length + anchors.length - 1) }
    return at.get(key)!
  }
  const edges: CorkEdge[] = mine.map((l) => ({ from: end(l.from, "in"), to: end(l.to, "out"), rel: l.rel }))
  const [cards, cork] = boardFr ? ["cartes", "liège"] : ["cards", "corkboard"]
  // the switch sits above the block's legend and cards, so it is in view before a long block of cards, not after it
  return {
    bar: `<div class="viewbar" data-block="${block}" role="group" aria-label="${boardFr ? "vue" : "view"}"><button type="button" class="vb on" data-view="cards" aria-pressed="true">${cards}</button><button type="button" class="vb" data-view="cork" aria-pressed="false">${cork}</button></div>`,
    html: corkHtml(block, notes, anchors, edges, boardFr),
  }
}
let decisionCount = 0

/**
 * A reply box's Source / Preview pair (demo: the preview the user asked for in the box itself). The markup is the one a fenced
 * markdown block carries (render/RenderMarkdown.ts), so the same script (shared/mdpreview.js) drives the tabs and their keys; the
 * Source panel holds the box as it always was, the Preview panel is filled from its text when the tab is pressed (BoardRuntime.js).
 * Both stay hidden until the scripts run: a page without them keeps the bare box.
 */
function replyBox(n: number, box: string): string {
  const id = `rp${n}`
  const tab = (name: string, label: string, on: boolean) =>
    `<button type="button" role="tab" class="mdb-tab" id="${id}-tab-${name}" aria-selected="${on}" aria-controls="${id}-${name}" tabindex="${on ? 0 : -1}">${label}</button>`
  return `<div class="mdb mdb-reply"><div class="mdb-bar" role="tablist" aria-label="View of your reply" hidden>${tab("src", "Source", true)}${tab("prev", "Preview", false)}</div>` +
    `<div class="mdb-src" role="tabpanel" id="${id}-src" aria-labelledby="${id}-tab-src">${box}</div>` +
    `<div class="mdb-preview" role="tabpanel" id="${id}-prev" aria-labelledby="${id}-tab-prev" tabindex="0" hidden></div></div>`
}

let replyCount = 0
let tableCount = 0
/**
 * A table in a markdown run gets an id on each body row, `nb-t<table>r<row>` in page order, so a row has an anchor a
 * link can land on (a row dragged into the drawer's chat names it).
 */
function rowIds(html: string): string {
  return html.replace(/<table[\s\S]*?<\/table>/g, (t) => {
    const n = ++tableCount
    let r = 0
    return t.replace(/<tbody>[\s\S]*?<\/tbody>/g, (body) => body.replace(/<tr>/g, () => `<tr id="nb-t${n}r${++r}">`))
  })
}
let replies: string[] = []
/** whom each reply box answers, in page order: the drawer's tabs when there is more than one */
let replyTos: string[] = []

export const tallyHtml = (items: Tally[]) => `<div class="tally">${items.map((t) => `<div><div class="big">${escapeHtml(String(t.n))}</div><div class="of">${inline(t.label)}</div>${t.pct === undefined ? "" : `<div class="bar2"><span style="width:${t.pct}%"></span></div>`}</div>`).join("")}</div>`

/** Read a sketch's Excalidraw file and inline it as a base64 `data-scene` attribute (offline: never fetched at runtime). */
function sceneAttr(sk: Sketch, opts: BuildOptions): string | null {
  if (!sk.scene) return null
  const file = resolve(opts.sourcePath ? dirname(resolve(opts.sourcePath)) : process.cwd(), sk.scene)
  let raw: string
  try { raw = readFileSync(file, "utf8") } catch { throw new BoardError(`board-sketch scene: cannot read ${file}`) }
  let j: any
  try { j = JSON.parse(raw) } catch { throw new BoardError(`board-sketch scene: ${file} is not valid JSON`) }
  if (!j || !Array.isArray(j.elements)) throw new BoardError(`board-sketch scene: ${file} has no "elements" list, so it is no Excalidraw scene`)
  const bg = j.appState?.viewBackgroundColor, gs = j.appState?.gridSize
  const scene = { elements: j.elements.filter((e: any) => !e?.isDeleted), files: j.files && typeof j.files === "object" ? j.files : {}, ...(typeof bg === "string" ? { background: bg } : {}), ...(typeof gs === "number" && gs > 0 ? { gridSize: gs } : {}) }
  return ` data-scene="${escapeHtml(Buffer.from(JSON.stringify(scene)).toString("base64"))}"`
}

function segmentHtml(s: Segment, opts: BuildOptions): string {
  drawing = s
  try { return drawSegment(s, opts) } finally { drawing = null }
}

function drawSegment(s: Segment, opts: BuildOptions): string {
  switch (s.kind) {
    case "markdown": return `<div class="md"${nk("md", nth("md"), s.text)}>${rowIds(render(s.text))}</div>`
    case "mermaid": {
      const figure = diagram(s.source, opts.noDiagrams ?? false)
      anchorOf.set(s, `nb-f${svgCount}`)
      return figure
    }
    case "idea": return `<div class="idea"${nk("idea", nth("idea"), s.value)}>${escapeHtml(s.value.headline).replace(/\n/g, "<br>")}${s.value.detail ? `<small>${inline(s.value.detail)}</small>` : ""}</div>`
    case "stickies": {
      const blockId = `b${stickyBlocks + 1}`
      // keys follow the source order, so a reader's saved edit stays on its sticky when the display order changes
      const keyed = s.items.map((x) => ({ x, k: `s${++stickyCount}` }))
      const sorted = byKind(keyed, (e) => e.x.kind)
      const kinds = [...new Set(sorted.map((e) => e.x.kind))]
      const legend = kinds.length > 1 ? `<div class="legend">${kinds.map((k) => `<span><i class="${STICKY_CLASS[k]}"></i>${LEGEND[k]}</span>`).join("")}</div>` : ""
      const cork = corkFor(blockId, keyed)
      if (keyed[0]) anchorOf.set(s, `nb-${keyed[0].k}`)
      return `${cork.bar}${legend}<div class="stickies" data-block="b${++stickyBlocks}">${sorted.map(({ x, k }) => `<div class="sticky ${STICKY_CLASS[x.kind]}" data-k="${k}" data-kind="${x.kind}" id="nb-${k}"${nk("sticky", x.title, x)}><b class="t">${inline(x.title)}</b>${x.body ? stickyMarkdown(x.body) : ""}${x.so ? `<span class="so">${inline(x.so)}</span>` : ""}</div>`).join("")}<button type="button" class="sticky add" title="add your own sticky here">+ add a sticky</button></div>${cork.html}`
    }
    case "index": return indexHtml(s.value).replace('<div class="bidx"', `<div class="bidx"${nk("index", nth("index"), s.value)}`)
    case "curriculum": return curriculumHtml(s.value, { fr: boardFr, nk })
    case "tally": return tallyHtml(s.items).replace('<div class="tally"', `<div class="tally"${nk("tally", nth("tally"), s.items)}`)
    case "compare": {
      const c = (x: CompareSide, cls: string) => `<div class="prof ${cls}"><h3>${inline(x.title)}</h3>${x.who ? `<p class="who">${inline(x.who)}</p>` : ""}<ul>${x.items.map((i) => `<li>${inline(i)}</li>`).join("")}</ul></div>`
      // A compare is a figure: framed, numbered,
      // captioned, and it opens in the shared viewer. Its numbers are their own sequence, c1, c2, because pins on
      // diagram parts are keyed by the diagram's number, and a compare taking one would move every later diagram's.
      const n = ++compareCount
      anchorOf.set(s, `nb-fc${n}`)
      const mid = s.value.middle
      const cap = compareCaption(s.value)
      const cards = mid
        ? `<div class="vs three">${c(s.value.left, "left")}${c(mid, "middle")}${c(s.value.right, "right")}</div>`
        : `<div class="vs">${c(s.value.left, "left")}<div class="vsmid${(s.value.between ?? "vs").length > 8 ? " long" : ""}">${escapeHtml(s.value.between ?? "vs")}</div>${c(s.value.right, "right")}</div>`
      return `<figure class="figwrap cmpfig" id="nb-fc${n}"${nk("compare", nth("compare"), s.value)}><div class="fig" data-fig="c${n}" data-zoom data-zoom-html aria-label="zoom comparison ${n}">${cards}</div><figcaption><span class="fn">C${n}</span>${inline(cap)}</figcaption></figure>`
    }
    case "decisions": {
      const archive: string[] = []
      const cards = s.items.map((d) => {
        // a stable number (`n:`) is the card's own; otherwise its place in the page
        const id = d.n ?? ++decisionCount
        anchorOf.set(d, `nb-d${id}`)
        const opts = d.options.map((o, k) => `<label class="opt${k === d.lean ? " lean" : ""}"><input type="radio" name="d${id}" value="${escapeHtml(o.pick)}"><b class="pk">${k === d.lean ? '<span class="rec">★</span> ' : ""}${inline(o.pick)}</b><span class="fx">${inline(o.effect)}</span></label>`).join("")
        // labelled rows: a dim label, the value in contrast, and for `copy` a button just before the value (COPY_SCRIPT copies the next sibling)
        // an `editable` row is a text box holding the value: the Copy button copies what is in it now, the page keeps what the reader
        // changed (in the card's state, under the row's label) and the export carries it; a link stays beside it, never in it
        const value = (f: DField) => f.editable && !isDecided(d)
          ? `<textarea class="fv fedit${f.long ? " long" : ""}" data-fe="${escapeHtml(f.label)}" data-orig="${escapeHtml(f.value)}" data-noslash${f.placeholder ? ` placeholder="${escapeHtml(f.placeholder)}"` : ""} rows="1" spellcheck="false" aria-label="${escapeHtml(f.label)}">${escapeHtml(f.value)}</textarea>${f.link ? `<a class="flink" href="${escapeHtml(f.link)}" target="_blank" rel="noopener" title="open ${escapeHtml(f.link)}">open</a>` : ""}`
          : `<span class="fv${f.long ? " long" : ""}">${f.link ? `<a href="${escapeHtml(f.link)}" target="_blank" rel="noopener">${escapeHtml(f.value)}</a>` : escapeHtml(f.value)}</span>`
        const rows = d.fields ? `<div class="dfields">${d.fields.map((f) => `<div class="frow${f.editable && !isDecided(d) ? " editable" : ""}"><span class="fl">${escapeHtml(f.label)}</span>${f.copy ? '<button class="copy" type="button">Copy</button>' : ""}${value(f)}</div>`).join("")}</div>` : ""
        const head = `<h3>${id}. ${d.link ? `<a href="${escapeHtml(d.link)}" target="_blank" rel="noopener">${inline(d.title ?? d.q)}</a>` : inline(d.title ?? d.q)}</h3>`
        // a decided card (`picked`, `answer`) folds into the archive at the foot of its group: one line, then the card with the pick marked, the answer and no button;
        // its `editable` rows read as values (#1083): the runtime binds edits on open cards only, so a box here would keep nothing
        if (isDecided(d)) {
          const chosen = d.picked !== undefined ? ` → <b>${inline(d.options[d.picked]!.pick)}</b>` : ""
          const list = `<ul class="opts-done">${d.options.map((o, k) => `<li data-pick="${escapeHtml(o.pick)}"${k === d.picked ? ' class="picked"' : ""}>${k === d.picked ? "✓ " : ""}<b>${inline(o.pick)}</b> <span class="fx">${inline(o.effect)}</span></li>`).join("")}</ul>`
          archive.push(`<details class="dec dec-done" data-d="${id}" id="nb-d${id}"${d.title ? ` data-q="${escapeHtml(d.q)}"` : ""}${nk("card", d.q, d)}><summary><span class="dno">${id}.</span> ${inline(d.title ?? d.q)}${chosen} <span class="chip decided">✓ ${boardFr ? "tranché" : "decided"}</span></summary>${d.image ? `<img class="dec-img" src="${escapeHtml(d.image)}" alt="" loading="lazy">` : ""}${head}${rows}<p class="ctx">${inline(d.context)}</p>${list}${d.answer ? `<div class="q-answer"><b>${boardFr ? "Réponse" : "Answer"}</b>${render(d.answer)}</div>` : ""}</details>`)
          return ""
        }
        const inner = d.tick
          ? `<span class="stamp">${escapeHtml(d.stamp ?? "decided")}</span>${opts}<textarea data-md hidden placeholder="note: the reason, sent with the pick…"></textarea>${d.image ? `<img class="dec-img" src="${escapeHtml(d.image)}" alt="" loading="lazy">` : ""}${head}${rows}<p class="ctx">${inline(d.context)}</p>`
          : `<span class="stamp">${escapeHtml(d.stamp ?? "decided")}</span>${d.image ? `<img class="dec-img" src="${escapeHtml(d.image)}" alt="" loading="lazy">` : ""}${head}${rows}<p class="ctx">${inline(d.context)}</p>${opts}${d.leanWhy ? `<p class="why-lean"><span class="rec">★</span> my lean, because ${inline(d.leanWhy)}</p>` : ""}<textarea data-md placeholder="note: refines or overrides your pick…"></textarea>`
        return `<div class="dec${d.tick ? " tick" : ""}" data-d="${id}" id="nb-d${id}"${d.title ? ` data-q="${escapeHtml(d.q)}"` : ""}${nk("card", d.q, d)}>${inner}</div>`
      }).join("")
      return `<div class="decs${s.items.every((d) => d.tick) ? " ticks" : ""}">${cards}${archive.length ? `<details class="dec-archive" open><summary>${boardFr ? "Tranchées" : "Decided"} <b>${archive.length}</b></summary><div class="decs-done">${archive.join("")}</div></details>` : ""}</div>`
    }
    case "reply": {
      // The box itself goes to the side drawer, so the facts stay in view while they write; its zone keeps a stub. With
      // the live drawer on, the box and the drawer's chat coexist (demo#561): the chat is where they talk to Claude,
      // the box is the message they write in their own words, and both share the right-hand column (Board.css § Two drawers).
      const r = s.value, n = ++replyCount
      replyTos.push(r.to)
      replies.push(`<div class="reply" data-r="${n}"><div class="reply-head"><b>Your reply to ${inline(r.to)}</b>${r.lang ? `<span class="reply-lang">${inline(r.lang)}</span>` : ""}<span class="reply-count" aria-live="polite">0 words</span></div>${r.hint ? `<p class="hint">${inline(r.hint)}</p>` : ""}${replyBox(n, `<textarea class="reply-box" spellcheck="true" placeholder="your words…" aria-label="your reply to ${escapeHtml(r.to.replace(/[*_\`]/g, ""))}"></textarea>`)}<div class="reply-atts" hidden></div></div>`)
      return `<div class="reply-stub" data-r="${n}"><b>Your reply to ${inline(r.to)}</b><span class="reply-count">0 words</span><button type="button" class="btn reply-open">write it in the side drawer →</button></div>`
    }
    case "sketch":
      return `<div class="sk-tools"><button type="button" class="btn sk-full" title="sketch on the whole page (Esc to leave)">⤢ full page</button></div><div class="sketch" style="height:${escapeHtml(s.value.height ?? "40rem")}"${sceneAttr(s.value, opts) ?? (s.value.seed ? ` data-seed="${escapeHtml(Buffer.from(JSON.stringify(s.value.seed)).toString("base64"))}"` : "")}><div class="sketch-mount"></div></div><p class="hint">${inline(s.value.hint ?? "Shapes, text, arrows, images, links (select an element, then Ctrl+K). Select a shape, then drag one of its edges to stretch just that side. It stays in this browser; the ☰ menu exports PNG or .excalidraw.")}</p>`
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

export function needsCurriculum(b: Board): boolean {
  return [...b.intro, ...b.zones.flatMap((z) => z.segments)].some((s) => s.kind === "curriculum")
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
    writeFileSync(out, readFileSync(join(tmp, "SketchEntry.js"))) // writeboard-ok: a script, not a page
    Bun.spawnSync(["rm", "-rf", tmp])
    // one bundle per lockfile and entry state; older ones are 8 MB each and never read again
    for (const f of readdirSync(cache)) if (f.startsWith("sketch-") && join(cache, f) !== out) Bun.spawnSync(["rm", "-f", join(cache, f)])
  }
  const dist = join(HERE, "node_modules", "@excalidraw", "excalidraw", "dist", "prod")
  const fonts: Record<string, string> = {}
  for (const family of ["Excalifont", "Assistant", "Nunito"]) {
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

export type BuildOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; noDiagrams?: boolean; noSketch?: boolean; links?: LinkContext; public?: boolean; drawer?: boolean; since?: Manifest | null }

// A public board names its theme by file name only: the page's footer and head comment would
// otherwise carry the absolute path of the machine that built it.
function themeFor(opts: BuildOptions, lang?: string) {
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang })
  return opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
}

export function buildBoard(b: Board, opts: BuildOptions): string {
  return buildBoardWith(b, opts).html
}

/** The board and its manifest; `opts.since` is the previous build's manifest, if there was one. */
export function buildBoardWith(b: Board, opts: BuildOptions): { html: string; manifest: Manifest } {
  const { html, manifest } = drawBoard(b, opts)
  return { html, manifest }
}

/** The JSON beside a board: `x.html` and `x.board.html` both keep `x.board.json`. */
export function boardJsonPath(out: string): string {
  return out.replace(/(\.board)?\.html?$/, "") + ".board.json"
}

export type BuildOutputs = { html: string; manifest: Manifest; json: BoardDoc }

/**
 * One parse, two targets (J1). `html` and `manifest` are exactly what buildBoardWith returns (J4);
 * `json` is drawn from the same Board and the element keys the HTML pass computed.
 */
export function buildBoardOutputs(b: Board, opts: BuildOptions): BuildOutputs {
  const { html, manifest, keys, anchors } = drawBoard(b, opts)
  // repo-relative where the source sits in a git tree, so the json carries no machine path (it may leave with --public)
  const root = opts.sourcePath ? gitRoot(dirname(resolve(opts.sourcePath))) : null
  const source = root && opts.sourcePath ? relative(root, resolve(opts.sourcePath)) : opts.source
  return { html, manifest, json: toBoardDoc(b, { source, html: basename(opts.out), keys, anchors }) }
}

// the diagrams of a reading surface take the classic look; the look goes back to hand-drawn once the board is drawn, so a
// template drawing its own diagrams later in the same process never inherits it
function drawBoard(b: Board, opts: BuildOptions): { html: string; manifest: Manifest; keys: ReadonlyMap<object, string>; anchors: ReadonlyMap<object, string> } {
  diagramLook = b.surface === "reading" ? "classic" : "handDrawn"
  try { return drawBoardIn(b, opts) } finally { diagramLook = "handDrawn" }
}

function drawBoardIn(b: Board, opts: BuildOptions): { html: string; manifest: Manifest; keys: ReadonlyMap<object, string>; anchors: ReadonlyMap<object, string> } {
  keyOf = new Map()
  anchorOf = new Map()
  svgCount = compareCount = stickyCount = stickyBlocks = decisionCount = replyCount = tableCount = 0
  resetPreviewIds()
  boardFr = /^fr\b/.test(b.lang ?? "")
  indexLinks(b)
  replies = []
  replyTos = []
  hashes = {}
  ordinals.clear()
  zoneNow = "hero"
  const theme = themeFor(opts, b.lang)
  // a brainstorm that opens a development lifecycle carries the same bar as every board after it (pm#84)
  const lc = b.frontmatter ? lifecycleOf({ ...b.frontmatter, lang: b.lang ?? "" }, { sourcePath: opts.sourcePath, out: opts.out }) : null
  const css = readFileSync(join(HERE, "Board.css"), "utf8") + readFileSync(join(HERE, "shared/tokens.css"), "utf8") + TALLY_CSS + PINS_CSS + MDLIVE_CSS + (lc ? readFileSync(join(HERE, "shared/lifecycle.css"), "utf8") : "") + (b.surface === "reading" ? readFileSync(join(HERE, "shared/reading.css"), "utf8") : "")
  // a curriculum block takes a copy of the runtime with four seams in it, and its own CSS and script; a board without one is untouched
  const curriculum = needsCurriculum(b) ? { css: readFileSync(join(HERE, "BoardCurriculum.css"), "utf8"), js: readFileSync(join(HERE, "BoardCurriculum.js"), "utf8") } : null
  const runtime = curriculum ? curriculumRuntime(readFileSync(join(HERE, "BoardRuntime.js"), "utf8")) : readFileSync(join(HERE, "BoardRuntime.js"), "utf8")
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
  const zones = b.zones.map((z, i) => {
    const zk = zoneKey(z.title)
    zoneNow = zk
    const lede = z.lede ? `<p class="lede"${nk("lede", "1", z.lede)}>${inline(z.lede)}</p>` : ""
    return `<section class="zone${z.wide || solo(z) ? " wide" : roomy(z) ? " roomy" : ""}" id="z${i + 1}" data-zk="${zk}"><h2><span class="n">${i + 1}</span>${inline(z.title)}</h2>${lede}${z.segments.map((s) => segmentHtml(s, opts)).join("\n")}</section>`
  }).join("\n")
  // the hero is built after the zones, as before keys existed: sticky, card and figure numbers stay where pins put them
  zoneNow = "hero"
  const hero = `<header class="hero"><div><h1>${inline(b.title)}</h1>${b.intro.filter((s) => s.kind !== "idea").map((s) => segmentHtml(s, opts)).join("")}</div>${b.intro.filter((s) => s.kind === "idea").map((s) => segmentHtml(s, opts)).join("")}</header>`
  const manifest: Manifest = { ...diffBuild(opts.since ?? null, hashes, b.lang), ...(b.chantier ? { chantier: b.chantier } : {}) }
  const nav = b.zones.map((z, i) => `<a href="#z${i + 1}">${escapeHtml(z.title.split(/[,:]/)[0]!.toLowerCase().slice(0, 18))}</a>`).join("") + `<a href="#zc">comments</a>`
  const comments = `<section class="zone wide comments" id="zc"><h2><span class="n">✎</span>Anything else</h2><p class="lede">General comments on the whole board: what is missing, what is wrong, what to do next. It goes out with your answers.</p><p class="any-stub" hidden>Your comments are open in their panel. <button class="btn" type="button">bring them back here</button></p><textarea id="comment" data-md placeholder="your comments…"></textarea></section>`
  const key = `brainstorm:${basename(opts.out)}`
  const linked = (html: string) => (opts.links ? linkCodePaths(html, opts.links) : html)
  const drawer = replies.length ? `<aside class="drawer" id="replyDrawer" aria-label="your reply"><div class="drawer-grip" id="drawerGrip" role="separator" aria-orientation="vertical" aria-label="resize the drawer" tabindex="0" title="drag to resize (arrow keys too); double-click resets"></div><div class="drawer-head"><span>Your words, beside the facts</span><button class="btn" id="drawerClose" title="close the drawer (key: r)">✕</button></div>${replyTos.length > 1 ? `<div class="reply-tabs" role="tablist" aria-label="your replies">${replyTos.map((t, i) => `<button type="button" role="tab" class="reply-tab${i ? "" : " on"}" data-rt="${i + 1}" aria-controls="reply-${i + 1}" aria-selected="${i ? "false" : "true"}">${escapeHtml(t)}</button>`).join("")}</div>` : ""}${linked(replyTos.length > 1 ? replies.join("").replace(/<div class="reply" data-r="(\d+)">/g, '<div class="reply" data-r="$1" id="reply-$1" role="tabpanel">') : replies.join(""))}</aside>` : ""
  return { manifest, keys: keyOf, anchors: anchorOf, html: stampHtml(`<!doctype html>
<html lang="${escapeHtml(b.lang ?? "en")}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${b.chantier ? `<meta name="niceboard:chantier" content="${escapeHtml(b.chantier)}">\n` : ""}<title>${escapeHtml(b.title.replace(/[*_`=]/g, ""))}</title>
<!-- theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
@font-face{font-family:"Caveat";src:url(data:font/woff2;base64,${b64(join(HERE, "Caveat.woff2"))}) format("woff2");font-weight:400 700}
@font-face{font-family:"Kalam";src:url(data:font/woff2;base64,${b64(join(HERE, "Kalam.woff2"))}) format("woff2")}
${theme.css}
${MOTION_CSS}
${css}${(hero + zones).includes('class="mdb"') || replies.length ? MDB_CSS : ""}
${VIEWER_CSS}
${sketch ? sketch.css : ""}${index ? "\n" + index.css : ""}${curriculum ? "\n" + curriculum.css : ""}${links.length ? "\n" + readFileSync(join(HERE, "cork.css"), "utf8") : ""}
</style>
</head>
<body data-lang="${escapeHtml(b.lang ?? "en")}"${b.surface === "reading" ? ' data-surface="reading"' : ""}>
<nav class="bar"><button type="button" class="name" data-top title="back to the top">${escapeHtml(b.title.replace(/[*_`=]/g, ""))}</button><button type="button" class="btn navtoggle" id="navToggle" aria-expanded="false" title="show or hide the board's sections (narrow windows)">sections</button>${nav}<span class="sp"></span><span class="saved" id="saved" title="everything you pick, write, pin or sketch is kept in this browser, per board"></span>${replies.length ? `<button class="btn" id="drawerToggle" title="open or close your reply beside the board (key: r)"><span class="l">your reply</span><kbd>r</kbd></button>` : ""}${pinButtonHtml()}<button class="btn" id="anyBtn" title="open Anything else in a panel, always at hand (key: a, Esc closes)"><span class="l">anything else</span><kbd>a</kbd></button><button class="btn" id="reset" title="clear picks, notes and sketches">reset</button><button class="btn" id="copyAll">copy my answers</button></nav>
<div class="wrap">
${lc ? `<div class="lcwrap">${lifecycleHtml(lc)}</div>` : ""}
${linked(hero)}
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
${pinsLayerHtml()}
<div class="anypop" id="anypop" role="dialog" aria-label="anything else"><p class="ap-head"><b>Anything else</b><span>general comments on the whole board, sent with your answers</span><button class="btn" type="button" data-any="close" title="put it back at the bottom (Esc)">✕</button></p></div>${pinPopHtml()}
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${JSON.stringify(key)};${opts.drawer === false || b.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}${sketch ? `window.__BRAINSTORM_FONTS=${JSON.stringify(sketch.fonts)};window.BRAINSTORM_LIBRARY=${JSON.stringify(libraryFor(b)).replaceAll("<", "\\u003c")};` : ""}</script>
${sketch ? `<script type="module">${sketch.js}</script>` : ""}
${MDCLIENT_TAG}<script type="module">
${SHARED_JS}
${PINS_JS}
${runtime}
</script>
${lc ? `<script type="module">\n${readFileSync(join(HERE, "shared/lifecycle.js"), "utf8").replaceAll("</script", "\\x3C/script")}\nwindow.NB.lifecycle({})\n</script>\n` : ""}${index ? `<script type="module">\n${index.js}</script>\n` : ""}${curriculum ? `<script type="module">\n${curriculum.js}</script>\n` : ""}${links.length ? `<script type="module">\n${ROUTE_JS}\n${readFileSync(join(HERE, "cork.js"), "utf8")}</script>\n` : ""}<script>
${VIEWER_SCRIPT}
</script>
${(hero + zones).includes('<button class="copy"') || replies.length ? COPY_SCRIPT : ""}${(hero + zones).includes('class="mdb"') || replies.length ? MDB_SCRIPT : ""}
</body>
</html>
`, manifest) }
}

export function buildPlain(b: Board, opts: BuildOptions): string {
  const theme = themeFor(opts, b.lang)
  // --no-diagrams holds on the plain page too: mmdc drives a headless browser per diagram.
  const body = render(toMarkdown(b), { mermaid: !opts.noDiagrams })
  return withIcon(page(opts.links ? linkCodePaths(body, opts.links) : body, b.title.replace(/[*_`=]/g, ""), opts.source, theme.css, theme.source), resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  // --embed: a board framed inside a design-system site (shared/embed.ts); it is public, without the drawer or the
  // sketch wall, and every page it writes is made a reading surface whose theme the host sets
  const embed = argv.includes("--embed")
  // and it never rebuilds a lifecycle sibling: those are the local boards beside their sources, whose reader controls
  // an embedded build must not take away, so an embedded build writes its own page only
  if (embed) for (const f of ["--public", "--no-drawer", "--no-sketch", "--no-sync"]) if (!argv.includes(f)) argv.push(f)
  const writePage = (path: string, html: string) => writeFileSync(path, embed ? embedPage(withBuildFlags(html, argv)) : withBuildFlags(html, argv)) // writeboard-ok: its callers hand it a page that already carries its cards
  const VALUED = ["--out", "--theme", "--icon", "--template", "--chantier"]
  const src = argv.find((a, i) => !a.startsWith("--") && !VALUED.includes(argv[i - 1]!))
  if (!src || argv.includes("--help")) {
    console.error("usage: bun Board.ts <source.md> [--out <page.html>] [--plain] [--theme <file.css>] [--icon <file>] [--template meeting|pr|requirements|architecture|codeexplain|interfaces|issues|implementation|dogfood|release|prototype|design] [--public] [--no-diagrams] [--no-sketch] [--no-drawer] [--embed] [--no-sync] [--no-gh] [--allow-long-stickies] [--check] [--chantier <slug>]")
    process.exit(src ? 0 : 64)
  }
  const at = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined)
  const plain = argv.includes("--plain")
  // Every niceboard the CLI writes carries the cards of the PRs and issues it links to (shared/linkpreview.ts): read
  // from the forge at compile time, cached, embedded; --no-gh asks no forge, and a failure only warns.
  // then through writePage, so an --embed build marks the cards' links too
  const writeBoard = (file: string, html: string) =>
    writePage(file, withBoardPreviews(html, { ...previewFlags(argv), runtime: true }))
  // a PR board is named pr<N>.html, the name its stack links, Watch and its stored drafts use
  // a PR board is named pr<N>.html and an issues board takes the name of its source, both without .board
  // only the frontmatter names the template: a `template: pr` line in the body is prose, not a choice
  const fm = /^---\n([\s\S]*?)\n---/.exec((() => { try { return readFileSync(src, "utf8") } catch { return "" } })())?.[1] ?? ""
  // a design board (`template: design`) is the default board under its rules (design/Design.ts), built to <name>.html beside its source
  const design = at("--template") === "design" || isDesignSource(`---\n${fm}\n---`)
  const prOut = design || ["pr", "issues", "batch", "proofs", "deployments", "implementation", "dogfood", "release", "prototype"].includes(at("--template") ?? "") || /^template:\s*(pr|issues|batch|proofs|deployments|implementation|dogfood|release|prototype)\s*$/m.test(fm)
  // a session board's plain page sits beside its board, never over it (dogfood/Session.ts)
  const out = at("--out") ?? src.replace(/\.md$/, plain && /^mode:\s*session\s*$/m.test(fm) ? ".plain.html" : plain || prOut ? ".html" : ".board.html")
  if (at("--template") && !["meeting", "pr", "requirements", "architecture", "interfaces", "issues", "batch", "proofs", "deployments", "implementation", "dogfood", "release", "prototype", "design"].includes(at("--template")!)) {
    console.error(`Board: unknown template \`${at("--template")}\`; the templates are \`meeting\`, \`pr\`, \`requirements\`, \`architecture\`, \`interfaces\`, \`issues\`, \`batch\`, \`proofs\`, \`deployments\`, \`implementation\`, \`dogfood\`, \`release\`, \`prototype\` and \`design\``)
    process.exit(64)
  }
  // a design board is the board of the prototype stage: its page carries the bar, so there is no plain page to write over it
  if (design && plain) { console.error("Board: a design board has no plain page; the board is the design"); process.exit(64) }
  let text = ""
  try {
    text = readFileSync(src, "utf8")
  } catch {
    console.error(`Board: cannot read ${src}`)
    process.exit(1)
  }
  // The Orient `chantier` (`chantier.ts`), for every template: the source's `chantier:`, or `--chantier`, which then goes
  // into the source as the templates read it. Checked once here, so a bad slug fails every template the same way.
  // Once the page is written, its manifest says the page's `chantier` (a PR board's may come from its data file).
  const flagChantier = at("--chantier")
  try {
    chantierFrom(text, flagChantier)
    if (flagChantier !== undefined) text = setChantier(text, flagChantier)
  } catch (e) {
    if (!(e instanceof ChantierError)) throw e
    console.error(`Board: ${e.message}`)
    process.exit(1)
  }
  // a lifecycle board is built twice (parent, then its --no-sync child): only the parent says it
  if (!argv.includes("--check") && !plain && !process.env.BOARD_SYNC_CHILD) { const w = secondManifestWarning(src, out); if (w) console.error(w) }
  if (!argv.includes("--check") && !plain) process.on("exit", (code) => { if (code === 0) stampChantier(out, flagChantier) })
  // A lifecycle board's siblings are made to name it back once its own page is written (#227): the build runs
  // as a child with --no-sync, then each rewritten sibling is rebuilt the same way, so the sync never recurses.
  // a design board is always on the prototype stage, with or without its lifecycle key
  const onLifecycle = /^lifecycle:/m.test(fm) || design
  if (onLifecycle && argv.includes("--no-sync") && !embed && !process.env.BOARD_SYNC_CHILD) {
    // A stage board built alone leaves its siblings without its crumb: say so.
    console.error("Board: warning: --no-sync on a lifecycle board leaves its siblings not naming it back; build it without --no-sync, then check each sibling's front matter has a lifecycle-<stage> key for every stage that exists (Format.md, Siblings keep each other's crumbs)")
  }
  if (onLifecycle && !["--no-sync", "--check", "--plain"].some((f) => argv.includes(f))) {
    const own = spawnSync("bun", [import.meta.path, ...argv, "--no-sync"], { stdio: "inherit", env: { ...process.env, BOARD_SYNC_CHILD: "1" } })
    if (own.status !== 0) process.exit(own.status ?? 1)
    try {
      let failed = 0
      const { synced, notes } = syncSiblings(design ? designFrontmatter(text) : frontmatterOf(text), { sourcePath: resolve(src), out: resolve(out) })
      for (const n of notes) console.error(`Board: lifecycle: ${n}`)
      for (const file of [...new Set(synced.map((s) => s.file))]) {
        for (const s of synced.filter((x) => x.file === file)) console.error(`Board: lifecycle: ${relative(process.cwd(), file)}: ${s.key} ${s.from ? `${s.from} → ` : ""}${s.to}`)
        const page = boardOf(file)
        if (!page) { console.error(`Board: lifecycle: ${relative(process.cwd(), file)} has no board built yet`); continue }
        // built the way this board was (its flags, theme and icon), but for its own source and page
        const same = [...["--public", "--no-diagrams", "--no-sketch", "--no-drawer"].filter((f) => argv.includes(f)), ...["--theme", "--icon"].flatMap((f) => (at(f) ? [f, resolve(at(f)!)] : []))]
        const r = spawnSync("bun", [import.meta.path, file, "--out", page, "--no-sync", ...same], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, BOARD_SYNC_CHILD: "1" } })
        if (r.status !== 0) failed++
        console.error(r.status === 0 ? `Board: lifecycle: rebuilt ${relative(process.cwd(), page)}` : `Board: lifecycle: rebuilding ${relative(process.cwd(), page)} failed`)
      }
      if (failed) process.exit(1)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
    process.exit(0)
  }
  // A meeting journal (`template: meeting` in its frontmatter, or --template meeting) compiles to the
  // Meeting Niceboard: the journal itself is the source, so the plain page and the board cannot drift.
  if (at("--template") === "meeting" || isMeetingSource(text)) {
    // a journal the template cannot build (a chip without its part on a meeting in parts) says why, without a stack trace
    try { parseMeeting(text) } catch (e) {
      if (!(e instanceof MeetingError)) throw e
      console.error(`Board: ${relative(process.cwd(), src)}: ${e.message}`)
      process.exit(1)
    }
    if (argv.includes("--check")) {
      const m = parseMeeting(text)
      console.log(JSON.stringify({ template: "meeting", title: m.title, lang: m.lang, sections: m.sections.length, actions: m.actions.length, words: m.words }))
      process.exit(0)
    }
    const theme = resolveTheme(out, { themeFile: at("--theme"), lang: "fr" })
    const icon = resolveIcon(out, { iconFile: at("--icon") })
    const pub = argv.includes("--public")
    const title = parseMeeting(text).title.replace(/[*_`]/g, "")
    mkdirSync(dirname(out), { recursive: true })
    writeBoard(out, plain
      ? withIcon(page(render(text.replace(/^---\n[\s\S]*?\n---\n/, "")), title, basename(src), theme.css, pub && isAbsolute(theme.source) ? basename(theme.source) : theme.source), icon, pub)
      : buildMeeting(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: pub, drawer: argv.includes("--no-drawer") ? false : undefined }))
    console.log(out)
    process.exit(0)
  }
  // A CodeExplain source (`template: codeexplain`) compiles to the CodeExplain Niceboard: one model of a codebase at a
  // sha read as C4 maps, wiki pages and CodeMap traces on the shared editor (code-explain/Workflows/Board.md).
  if (at("--template") === "codeexplain" || isCodeExplainSource(text)) {
    try {
      if (argv.includes("--check")) {
        const d = parseCodeExplain(text)
        console.log(JSON.stringify({ template: "codeexplain", title: d.title, sha: d.sha, components: d.components.length, pages: d.pages.length, traces: d.traces.length, concepts: d.concepts.length }))
        process.exit(0)
      }
      if (plain) { console.error("Board: a CodeExplain board has no plain page yet; CodeDocs turns an explanation into book pages"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      writeBoard(out, buildCodeExplain(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined, noDiagrams: argv.includes("--no-diagrams"), indexOut: resolve(src).replace(/\.md$/, "") + ".concepts.json" }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof CodeExplainError || e instanceof ArchitectureError || e instanceof BoardError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // An architecture source (`template: architecture`) compiles to the Architecture Niceboard: the C4
  // diagrams generated from its components and relations, a click on a box opens its spec beside the map.
  if (at("--template") === "architecture" || isArchitectureSource(text)) {
    try {
      if (argv.includes("--check")) {
        const d = parseArchitecture(text)
        console.log(JSON.stringify({ template: "architecture", title: d.title, components: d.components.length, relations: d.relations.length, later: Object.fromEntries(Object.entries(d.later).map(([k, v]) => [k, v.length])) }))
        process.exit(0)
      }
      if (plain) { console.error("Board: an architecture board has no plain page yet"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      // the manifest goes beside the board, as for the brainstorm, so the next build badges what moved
      const built = buildArchitectureWith(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined, noDiagrams: argv.includes("--no-diagrams"), since: readManifest(manifestPath(out)) })
      writeBoard(out, built.html)
      writeFileSync(manifestPath(out), JSON.stringify(built.manifest, null, 1) + "\n")
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof ArchitectureError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // An interfaces source (`template: interfaces`) compiles to the Interfaces Niceboard: contracts as code, each
  // file realising an architecture interface with its test, a coverage strip, verdicts, <board>.issues.json beside it.
  if (at("--template") === "interfaces" || isInterfacesSource(text)) {
    try {
      if (argv.includes("--check")) {
        const d = parseInterfaces(text)
        console.log(JSON.stringify({ template: "interfaces", title: d.title, files: d.files.length, statuses: Object.fromEntries(["draft", "accepted", "rework", "dropped"].map((k) => [k, d.files.filter((f) => f.status === k).length])) }))
        process.exit(0)
      }
      if (plain) { console.error("Board: an interfaces board has no plain page yet"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      writeBoard(out, buildInterfaces(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof InterfacesError || e instanceof ArchitectureError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // An implementation source (`template: implementation`) compiles to the Implementation board (implementation/).
  // The skill packs leave that folder out, so it runs as its own CLI when it is there: a child process, since an
  // import from here would close a cycle (issues/ imports this file) while this file is still evaluating.
  const implementation = join(HERE, "implementation", "Implementation.ts")
  if (at("--template") === "implementation" || /^template:\s*"?implementation"?\s*$/m.test(fm)) {
    if (!existsSync(implementation)) { console.error("Board: this copy of Niceboard has no implementation template"); process.exit(64) }
    if (plain) { console.error("Board: an implementation board has no plain page"); process.exit(64) }
    const pass = ["--check", "--public", "--no-drawer", "--no-diagrams", "--no-gh", "--fresh"].filter((f) => argv.includes(f))
    const opt = (["--theme", "--icon"] as const).flatMap((f) => (at(f) ? [f, at(f)!] : []))
    const r = spawnSync(process.execPath, [implementation, src, "--out", out, ...opt, ...pass], { stdio: "inherit" })
    // the child writes its page itself: an embedded build is made a reading surface once it has
    if (r.status === 0 && embed && !argv.includes("--check")) writePage(out, readFileSync(out, "utf8")) /* writeboard-ok: the child already embedded the cards */
    process.exit(r.status ?? 1)
  }
  // An issues source (`template: issues`) compiles to the ProjectManagement board: proposed issues groomed
  // into an apply plan, nothing created on the forge from here.
  if (at("--template") === "issues" || isIssuesSource(text)) {
    try {
      if (argv.includes("--check")) {
        const d = parseIssues(text)
        console.log(JSON.stringify({ template: "issues", title: d.title, repo: d.repo, epics: d.epics.length, issues: d.issues.length, questions: d.questions.length, milestones: d.milestones.length, edits: d.edits.length, project: d.project.length }))
        process.exit(0)
      }
      if (plain) { console.error("Board: an issues board has no plain page yet; its plan.json export is that"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      const built = buildIssuesWith(text, { since: readManifest(manifestPath(out)), out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined, noDiagrams: argv.includes("--no-diagrams"), noGh: argv.includes("--no-gh") })
      writeBoard(out, built.html)
      writeFileSync(manifestPath(out), JSON.stringify(built.manifest, null, 1) + "\n")
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof IssuesError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // A batch source (`template: batch`) compiles to the batch board: the lanes of a release batch measured by
  // batch/Batch.ts, the first stage of the batch review flow (git/Workflows/BatchBoard.md).
  if (at("--template") === "batch" || isBatchSource(text)) {
    try {
      if (argv.includes("--check")) {
        const d = parseBatchBoard(text)
        console.log(JSON.stringify({ template: "batch", title: d.title, batch: d.batch, log: d.log ?? null, membership: d.membership?.propose.length ?? 0 }))
        process.exit(0)
      }
      if (plain) { console.error("Board: a batch board has no plain page; the batch JSON is its data"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      writeBoard(out, buildBatchBoard(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof BatchBoardError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // A proofs source (`template: proofs`) compiles to the Proofs board: a release's gates, rendered from the JSON
  // the repo's own readiness check writes, and the one answer, ready or not, naming what blocks.
  // a deployments source (`template: deployments`) is the same board for the release's own steps (proofs/Proofs.ts)
  if (["proofs", "deployments"].includes(at("--template") ?? "") || isProofsSource(text) || isDeploymentsSource(text)) {
    try {
      if (argv.includes("--check")) {
        const d = parseProofs(text, at("--template") === "deployments" ? "deployments" : undefined)
        console.log(JSON.stringify({ template: d.kind, title: d.title, [d.kind === "deployments" ? "steps" : "gates"]: d.gates }))
        process.exit(0)
      }
      if (plain) { console.error("Board: a proofs board has no plain page; the gates JSON is its data"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      const kind = at("--template") === "deployments" || isDeploymentsSource(text) ? "deployments" : "proofs"
      writeBoard(out, buildProofs(text, { kind, out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof ProofsError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // A prototype source (`template: prototype`) compiles to the Prototype board: the running app as the page's main
  // surface, the design system's declared capabilities and the screens the source names (prototype/Prototype.ts).
  if (at("--template") === "prototype" || isPrototypeSource(text)) {
    try {
      if (plain) { console.error("Board: a prototype board has no plain page; the running app is its data"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      writeBoard(out, buildPrototype(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof PrototypeError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // A dogfood source (`template: dogfood`) compiles to the Dogfooding board, a run's one report: its verdicts, findings
  // and shots read from a run directory, the release answer and the triage computed from them, a pick per finding (dogfood/Dogfood.ts).
  if (at("--template") === "dogfood" || isDogfoodSource(text)) {
    try {
      if (argv.includes("--check")) {
        if (isSessionSource(text)) {
          const d = parseSession(text)
          console.log(JSON.stringify({ template: "dogfood", mode: "session", title: d.title, testers: d.testers.length, scenarios: d.scenarios.length, findings: d.findings.length, calls: d.calls.length, placeholders: placeholdersOf(d.build).length }))
          process.exit(0)
        }
        const d = parseDogfood(text)
        console.log(JSON.stringify({ template: "dogfood", title: d.title, run: d.run }))
        process.exit(0)
      }
      // a run board is its one report and has no plain page; a session board renders its one source as a plain document (dogfood/Session.ts)
      if (plain && !isSessionSource(text)) { console.error("Board: a dogfood run board has no plain page; the board is the run's one report"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      writeBoard(out, buildDogfood(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined, plain, embed }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof DogfoodError || e instanceof BoardError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // A release source (`template: release`) compiles to the release board: one release's numbers, workstreams, plan, rules,
  // calls and landed PRs, a pure render of the ReleaseBoard JSON its project's deriver writes (release/Release.ts).
  if (at("--template") === "release" || isReleaseSource(text)) {
    try {
      if (argv.includes("--check")) {
        const d = parseRelease(text)
        console.log(JSON.stringify({ template: "release", title: d.title, release: d.release }))
        process.exit(0)
      }
      if (plain) { console.error("Board: a release board has no plain page; the release JSON is its data"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      writeBoard(out, buildRelease(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof ReleaseError || e instanceof BoardError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  // A requirements source (`template: requirements`) compiles to the Requirements Niceboard: one table
  // of rows settled line by line, a side panel per row, a traceability view, REQUIREMENTS.md out.
  if (at("--template") === "requirements" || isRequirementsSource(text)) {
    try {
      if (argv.includes("--check")) {
        const d = parseRequirements(text)
        console.log(JSON.stringify({ template: "requirements", title: d.title, groups: d.groups.length, requirements: d.requirements.length, questions: d.questions.length, uncovered: d.requirements.filter((r) => !r.checks.length).length }))
        process.exit(0)
      }
      if (plain) { console.error("Board: a requirements board has no plain page yet; its REQUIREMENTS.md export is that"); process.exit(64) }
      mkdirSync(dirname(out), { recursive: true })
      const built = buildRequirementsWith(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined, since: readManifest(manifestPath(out)) })
      writeBoard(out, built.html)
      writeFileSync(manifestPath(out), JSON.stringify(built.manifest, null, 1) + "\n")
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof RequirementsError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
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
      writeBoard(out, buildPR(text, { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }))
      console.log(out)
      process.exit(0)
    } catch (e) {
      console.error(e instanceof ChantierError || e instanceof PRBoardError ? `Board: ${e.message}` : e)
      process.exit(1)
    }
  }
  try {
    // --public: a board meant to leave the machine resolves no local file and renders nothing into .files/
    const links = argv.includes("--check") || argv.includes("--public") ? undefined : { ...linkContext(src, out, at("--theme"), at("--icon")), preview: previewFlags(argv) }
    const raw = readFileSync(src, "utf8")
    // the commit its code refs are read at, as the requirements, architecture and issues templates already honour it
    if (links) links.sha = frontmatterOf(raw.replace(/\r\n/g, "\n")).sha || undefined
    // a sha that names no commit leaves every ref as plain code: say so rather than drop the links in silence
    if (links?.sha) { const at = boardCommit({ sourcePath: resolve(src), out, sha: links.sha }); if ("why" in at) console.error(`Board: sha: ${at.why}; its code refs stay plain code`) }
    const parsed = parseBoard(links ? relinkSource(raw, links) : raw)
    // the design template's rules: its five sections, stable card numbers, the settled section derived from the answers beside the page
    const board = design ? designBoard(parsed, { out }) : parsed
    if (!argv.includes("--allow-long-stickies")) for (const w of longStickyWarnings(raw)) console.error(w)
    for (const w of diagramContrastWarnings(raw)) console.error(w)
    { const w = relativePictureWarning(raw, src, out); if (w) console.error(w) }
    if (argv.includes("--check")) {
      console.log(JSON.stringify({ title: board.title, zones: board.zones.length, sketch: needsSketch(board) }))
      process.exit(0)
    }
    const opts: BuildOptions = { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), noDiagrams: argv.includes("--no-diagrams"), noSketch: argv.includes("--no-sketch"), drawer: argv.includes("--no-drawer") ? false : undefined, links, public: argv.includes("--public") }
    mkdirSync(dirname(out), { recursive: true })
    if (plain) writePage(out, withBoardPreviews(buildPlain(board, opts), { ...previewFlags(argv), runtime: true }))
    else {
      // the manifest goes beside the board, so the next build knows what this one showed
      const built = buildBoardOutputs(board, { ...opts, since: readManifest(manifestPath(out)) })
      writeBoard(out, built.html)
      writeFileSync(manifestPath(out), JSON.stringify(built.manifest, null, 1) + "\n")
      // the typed twin of the page, for the targets that are not a browser; an embedded board writes its own page only
      if (!embed) writeFileSync(boardJsonPath(out), JSON.stringify(built.json, null, 1) + "\n")
    }
    console.log(out)
  } catch (e) {
    console.error(e instanceof ChantierError || e instanceof BoardError || e instanceof LifecycleError || e instanceof DesignError ? `Board: ${e.message}` : e)
    process.exit(1)
  }
}
