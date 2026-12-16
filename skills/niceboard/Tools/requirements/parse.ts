/**
 * requirements/parse.ts: a requirements source, read as the data a Requirements Niceboard renders.
 *
 * The source is ordinary markdown with `template: requirements` in its frontmatter. `# Title` names
 * the page, prose before the first `##` is the hero, and every `## Heading` is a group: its prose
 * renders as markdown above its rows. Two fenced blocks carry what markdown cannot say:
 *
 *   ```board-requirements    one row per requirement: id, statement, falsifier, source, priority (the
 *                            lean), kind (functional or non-functional), quality (an ISO/IEC 25010
 *                            characteristic, non-functional only), why, detail, code (path:line), checks, status
 *   ```board-questions       the open questions: id, q, context, options, lean, why; picked and answer once settled
 *
 * `board-tally` and `mermaid` work as on any board. The other board blocks are refused here: a
 * requirement is not a sticky or a decision card (PM, 2026-10-26: its own block, never a reused one).
 */
import { parseYaml } from "../Board.ts"
import { parseThreadAnswers, ThreadsError, type ThreadAnswers } from "../shared/threads.ts"
import { fieldLine, pickedIndex } from "../shared/questionfields.ts"
import { langOf } from "../shared/chrome.ts"

export const PRIORITIES = ["must", "should", "could", "wont"] as const
export type Priority = (typeof PRIORITIES)[number]
export const STATUSES = ["proposed", "accepted", "reworded", "rejected"] as const
export type Status = (typeof STATUSES)[number]
export const KINDS = ["functional", "non-functional"] as const
export type Kind = (typeof KINDS)[number]
/** ISO/IEC 25010 product quality characteristics a non-functional requirement may name (pm#41) */
export const QUALITIES = ["security", "performance", "reliability", "usability", "maintainability", "compatibility", "portability"] as const
export type Quality = (typeof QUALITIES)[number]

export type Requirement = {
  id: string
  group: string
  statement: string
  falsifier: string
  source: string
  priority: Priority
  kind: Kind
  quality?: Quality
  why?: string
  detail?: string
  code: string[]
  checks: string[]
  status: Status
  /** an agreed wording from a board-threads answer: shown as the statement, marked revised */
  revised?: string
}
/** `picked` is the option the user chose and `answer` the user's words or the decision as recorded, once folded into the source (the same two fields as issues/parse.ts): a question with either is settled. */
export type Question = { id: string; group: string; q: string; context?: string; options: string[]; lean?: number; why?: string; picked?: number; answer?: string }
export type Part = { kind: "markdown"; text: string } | { kind: "mermaid"; source: string } | { kind: "tally"; items: { n: string | number; label: string; pct?: number }[] } | { kind: "requirements"; ids: string[] } | { kind: "questions"; ids: string[] }
export type Group = { id: string; title: string; parts: Part[] }
export type RequirementsDoc = { frontmatter: Record<string, string>; title: string; lang: "en" | "fr"; intro: Part[]; groups: Group[]; requirements: Requirement[]; questions: Question[]; threads: ThreadAnswers }

export class RequirementsError extends Error {}

const REQ_FIELDS = ["id", "statement", "falsifier", "source", "priority", "kind", "quality", "why", "detail", "code", "checks", "status"]
const Q_FIELDS = ["id", "q", "context", "options", "lean", "why", "picked", "answer"]
const REFUSED = ["stickies", "decisions", "compare", "idea", "sketch", "reply", "index"]
const ANCHOR = { requirement: (id: string) => `r:${id}`, question: (id: string) => `q:${id}` }

function fail(block: string, line: number, why: string): never {
  throw new RequirementsError(`board-${block} at line ${line}: ${why}`)
}

function text(o: Record<string, unknown>, k: string, block: string, line: number, at: string, required: boolean): string | undefined {
  const v = o[k]
  if (v === undefined || v === null || v === "") {
    if (required) fail(block, line, `${at}: ${k} is required`)
    return undefined
  }
  if (typeof v !== "string" && typeof v !== "number") fail(block, line, `${at}: ${k} must be text`)
  return String(v).trim()
}

function strings(o: Record<string, unknown>, k: string, block: string, line: number, at: string): string[] {
  const v = o[k]
  if (v === undefined || v === null) return []
  const list = typeof v === "string" ? [v] : v
  if (!Array.isArray(list) || list.some((x) => typeof x !== "string" && typeof x !== "number")) fail(block, line, `${at}: ${k} must be a list of text`)
  return list.map((x) => String(x).trim()).filter(Boolean)
}

function items(data: unknown, block: string, line: number, fields: string[]): Record<string, unknown>[] {
  if (!Array.isArray(data) || !data.length) fail(block, line, "the block must be a non-empty YAML list")
  return data.map((raw, i) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(block, line, `item ${i + 1} must be a mapping`)
    const unknown = Object.keys(raw).filter((k) => !fields.includes(k))
    if (unknown.length) fail(block, line, `item ${i + 1}: unknown field ${unknown.map((k) => `\`${k}\``).join(", ")} (fields: ${fields.join(", ")})`)
    return raw as Record<string, unknown>
  })
}

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "group"
}

export function parseRequirements(src: string): RequirementsDoc {
  let body = src
  let offset = 0
  const frontmatter: Record<string, string> = {}
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  if (fm) {
    for (const l of fm[1]!.split("\n")) {
      const kv = /^([\w-]+):\s*(.*)$/.exec(l)
      if (kv) frontmatter[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, "").trim()
    }
    body = src.slice(fm[0].length)
    offset = fm[0].split("\n").length - 1
  }
  const lines = body.split("\n")
  const requirements: Requirement[] = []
  const questions: Question[] = []
  const seen = new Set<string>()
  const threadBlocks: { data: unknown; line: number }[] = []
  const groups: Group[] = []
  const intro: Part[] = []
  let title = ""
  let parts = intro
  let groupTitle = ""
  let plain: string[] = []
  const flush = () => {
    if (plain.join("").trim()) parts.push({ kind: "markdown", text: plain.join("\n").trim() })
    plain = []
  }
  const unique = (id: string, block: string, line: number) => {
    if (seen.has(id)) fail(block, line, `id ${id} is used twice on this page`)
    seen.add(id)
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const line = offset + i + 1
    const h1 = /^#\s+(.+)$/.exec(l)
    if (h1 && !title) { title = h1[1]!.trim(); continue }
    const h2 = /^##\s+(.+?)\s*(\{wide\})?\s*$/.exec(l)
    if (h2) {
      flush()
      groupTitle = h2[1]!.trim()
      const base = slugify(groupTitle)
      let id = base
      for (let n = 2; groups.some((g) => g.id === id); n++) id = `${base}-${n}`
      groups.push({ id, title: groupTitle, parts: [] })
      parts = groups.at(-1)!.parts
      continue
    }
    const fence = /^(`{3,}|~{3,})\s*([\w-]+)?\s*$/.exec(l)
    if (!fence) { plain.push(l); continue }
    const lang = fence[2] ?? ""
    const start = i
    const inner: string[] = []
    for (i++; i < lines.length && !lines[i]!.startsWith(fence[1]!); i++) inner.push(lines[i]!)
    if (i >= lines.length) fail(lang.replace(/^board-/, "") || "code", line, "fence is never closed")
    if (lang !== "mermaid" && !lang.startsWith("board-")) {
      plain.push(l, ...inner, lines[i]!)
      continue
    }
    flush()
    const block = lang.replace(/^board-/, "")
    const yaml = inner.join("\n")
    if (lang === "mermaid") parts.push({ kind: "mermaid", source: yaml })
    else if (block === "tally") {
      const data = parseYaml(block, yaml, offset + start + 1)
      const list = items(data, block, line, ["n", "label", "pct"])
      parts.push({ kind: "tally", items: list.map((o, k) => {
        const pct = o.pct === undefined ? undefined : Number(o.pct)
        if (pct !== undefined && !(pct >= 0 && pct <= 100)) fail(block, line, `item ${k + 1}: pct must be 0 to 100`)
        return { n: text(o, "n", block, line, `item ${k + 1}`, true)!, label: text(o, "label", block, line, `item ${k + 1}`, true)!, pct }
      }) })
    } else if (block === "requirements") {
      const data = parseYaml(block, yaml, offset + start + 1)
      const ids = items(data, block, line, REQ_FIELDS).map((o, k) => {
        const at = `item ${k + 1}`
        const id = text(o, "id", block, line, at, true)!
        unique(id, block, line)
        const priority = text(o, "priority", block, line, `${id}`, true)!.toLowerCase().replace(/[^a-z]/g, "")
        if (!(PRIORITIES as readonly string[]).includes(priority)) fail(block, line, `${id}: priority must be one of ${PRIORITIES.join(", ")}`)
        const status = (text(o, "status", block, line, id, false) ?? "proposed").toLowerCase()
        if (!(STATUSES as readonly string[]).includes(status)) fail(block, line, `${id}: status must be one of ${STATUSES.join(", ")}`)
        const code = strings(o, "code", block, line, id)
        for (const c of code) {
          if (!/^[^:\s]+:\d+(-\d+)?$/.test(c)) fail(block, line, `${id}: code \`${c}\` must be path:line or path:start-end`)
          const path = c.split(":")[0]!
          if (path.startsWith("/") || path.startsWith("~") || path.split("/").includes("..")) fail(block, line, `${id}: code \`${c}\` must be a path inside the repository, relative, with no ..`)
        }
        const statement = text(o, "statement", block, line, id, true)!
        const falsifier = text(o, "falsifier", block, line, id, true)!
        const source = text(o, "source", block, line, id, true)!
        const kind = text(o, "kind", block, line, id, false)?.toLowerCase().replace(/[\s_]+/g, "-").replace(/^nonfunctional$/, "non-functional")
        if (!kind) fail(block, line, `${id}: kind is required (functional or non-functional)`)
        if (!(KINDS as readonly string[]).includes(kind)) fail(block, line, `${id}: kind must be functional or non-functional`)
        const quality = text(o, "quality", block, line, id, false)?.toLowerCase()
        if (quality && kind !== "non-functional") fail(block, line, `${id}: quality is for a non-functional requirement`)
        if (quality && !(QUALITIES as readonly string[]).includes(quality)) fail(block, line, `${id}: quality must be one of ${QUALITIES.join(", ")} (ISO/IEC 25010)`)
        requirements.push({
          id, group: groupTitle, statement, falsifier, source,
          priority: priority as Priority, kind: kind as Kind, quality: quality as Quality | undefined,
          why: text(o, "why", block, line, id, false),
          detail: text(o, "detail", block, line, id, false),
          code, checks: strings(o, "checks", block, line, id), status: status as Status,
        })
        return id
      })
      parts.push({ kind: "requirements", ids })
    } else if (block === "questions") {
      const data = parseYaml(block, yaml, offset + start + 1)
      const ids = items(data, block, line, Q_FIELDS).map((o, k) => {
        const id = text(o, "id", block, line, `item ${k + 1}`, true)!
        unique(id, block, line)
        const options = strings(o, "options", block, line, id)
        if (options.length < 2) fail(block, line, `${id}: options needs at least two`)
        const lean = o.lean === undefined ? undefined : Number(o.lean)
        if (lean !== undefined && !(Number.isInteger(lean) && lean >= 0 && lean < options.length)) fail(block, line, `${id}: lean must be an option index, 0 to ${options.length - 1}`)
        const picked = pickedIndex(o.picked, options.length)
        if (picked === null) fail(block, fieldLine(yaml, line, id, "picked"), `${id}: picked must be an option index, 0 to ${options.length - 1}`)
        questions.push({ id, group: groupTitle, q: text(o, "q", block, line, id, true)!, context: text(o, "context", block, line, id, false), options, lean, why: text(o, "why", block, line, id, false), picked, answer: text(o, "answer", block, line, id, false) })
        return id
      })
      parts.push({ kind: "questions", ids })
    } else if (block === "threads") {
      // answers wait for the whole page: an answer may name a requirement written further down
      threadBlocks.push({ data: parseYaml(block, yaml, offset + start + 1), line })
    } else if (REFUSED.includes(block)) {
      fail(block, line, "not used on a requirements page: write context as markdown, a requirement as board-requirements, an open question as board-questions")
    } else fail(block, line, "unknown block")
  }
  flush()
  if (!requirements.length) throw new RequirementsError("a requirements page needs at least one board-requirements block")
  const known = new Set([...requirements.map((r) => ANCHOR.requirement(r.id)), ...questions.map((q) => ANCHOR.question(q.id))])
  const threads: ThreadAnswers = {}
  for (const b of threadBlocks) {
    let got: ThreadAnswers
    try { got = parseThreadAnswers(b.data, b.line, known) } catch (e) { if (e instanceof ThreadsError) throw new RequirementsError(e.message); throw e }
    for (const [anchor, list] of Object.entries(got)) (threads[anchor] ??= []).push(...list)
  }
  // the last agreed wording on a requirement's thread is its proposed statement
  for (const r of requirements) {
    const revised = (threads[ANCHOR.requirement(r.id)] ?? []).filter((a) => a.revised).at(-1)?.revised
    if (revised) r.revised = revised
  }
  const lang = langOf(frontmatter.lang)
  return { frontmatter, title: title || "Requirements", lang, intro, groups, requirements, questions, threads }
}

/** Whether a source asks for the requirements template: `template: requirements` in its frontmatter. */
export function isRequirementsSource(src: string): boolean {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  return !!fm && /^template:\s*"?requirements"?\s*$/m.test(fm[1]!)
}
