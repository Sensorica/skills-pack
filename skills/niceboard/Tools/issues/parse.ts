/**
 * issues/parse.ts: an issues source, read as the model an Issues Niceboard renders (the ProjectManagement board).
 *
 * The source is ordinary markdown with `template: issues` in its frontmatter:
 *
 *   repo: owner/name        where the plan applies
 *   board: 5                the project board number
 *   parent: 205             optional, the existing issue the epics hang under
 *   lifecycle...            passed through to the lifecycle bar
 *
 * `# Title` names the page and the other prose is the hero. Three fenced blocks carry the model:
 *
 *   ```board-epics       id, title, why, replaces (existing issue numbers)
 *   ```board-issues      id, title, epic, kind, size, milestone, depends_on (ids), refines (numbers), body
 *   ```board-questions   id, q, context, options, lean, why (the same card as the requirements template)
 *
 * The build refuses what the page could not draw honestly: an unknown field, kind or size, a duplicate id, an
 * issue naming an epic or a dependency the page does not have, a dependency cycle, an epic with no issue.
 */
import { parseYaml } from "../Board.ts"

export const KINDS = ["feature", "security", "migration", "infra", "design", "research", "docs", "chore"] as const
export type Kind = (typeof KINDS)[number]
export const SIZES = ["S", "M", "L"] as const
export type Size = (typeof SIZES)[number]

export type Epic = { id: string; title: string; why?: string; replaces: number[] }
export type Issue = { id: string; title: string; epic: string; kind: Kind; size: Size; milestone?: string; depends_on: string[]; refines: number[]; body: string }
export type Question = { id: string; q: string; context?: string; options: string[]; lean?: number; why?: string }
export type IssuesDoc = {
  frontmatter: Record<string, string>
  title: string
  lang: "en" | "fr"
  repo: string
  board: number
  parent?: number
  /** the prose outside the blocks */
  intro: string
  epics: Epic[]
  issues: Issue[]
  questions: Question[]
}

export class IssuesError extends Error {}

const EPIC_FIELDS = ["id", "title", "why", "replaces"]
const ISSUE_FIELDS = ["id", "title", "epic", "kind", "size", "milestone", "depends_on", "refines", "body"]
const Q_FIELDS = ["id", "q", "context", "options", "lean", "why"]
// an id is a Mermaid node id on the graph: plain, and never one of the words a flowchart reserves
const ID = /^[A-Za-z][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*$/
const RESERVED = new Set(["end", "graph", "subgraph", "flowchart", "style", "class", "classDef", "click", "linkStyle", "default"])

function fail(block: string, line: number, why: string): never {
  throw new IssuesError(`board-${block} at line ${line}: ${why}`)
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

function numbers(o: Record<string, unknown>, k: string, block: string, line: number, at: string): number[] {
  const v = o[k]
  if (v === undefined || v === null) return []
  const list = Array.isArray(v) ? v : [v]
  return list.map((x) => {
    const n = Number(x)
    if (typeof x === "boolean" || !(Number.isInteger(n) && n > 0)) fail(block, line, `${at}: ${k} must be a list of issue numbers (positive integers)`)
    return n
  })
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

/**
 * The issues in dependency order: every issue after what it depends on, ties in source order. Throws on a
 * cycle, naming it. Exported because the page and the plan both stand on this order.
 */
export function topoOrder(issues: { id: string; depends_on: string[] }[]): string[] {
  const byId = new Map(issues.map((i) => [i.id, i]))
  // the cycle first, so it is named whole: a depth-first walk keeping the path
  const state = new Map<string, 1 | 2>()
  const path: string[] = []
  const walk = (id: string) => {
    state.set(id, 1)
    path.push(id)
    for (const d of byId.get(id)!.depends_on) {
      if (!byId.has(d)) continue
      if (state.get(d) === 1) {
        const cycle = [...path.slice(path.indexOf(d)), d]
        throw new IssuesError(`dependency cycle: ${cycle.join(" → ")}`)
      }
      if (!state.has(d)) walk(d)
    }
    path.pop()
    state.set(id, 2)
  }
  for (const i of issues) if (!state.has(i.id)) walk(i.id)
  const out: string[] = []
  const done = new Set<string>()
  while (out.length < issues.length) {
    const next = issues.find((i) => !done.has(i.id) && i.depends_on.every((d) => done.has(d)))!
    out.push(next.id)
    done.add(next.id)
  }
  return out
}

export function parseIssues(src: string): IssuesDoc {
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
  const repo = frontmatter.repo ?? ""
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new IssuesError("frontmatter: repo is required, as owner/name")
  const board = Number(frontmatter.board)
  if (!(Number.isInteger(board) && board > 0)) throw new IssuesError("frontmatter: board is required, the project board number")
  let parent: number | undefined
  if (frontmatter.parent !== undefined) {
    parent = Number(frontmatter.parent)
    if (!(Number.isInteger(parent) && parent > 0)) throw new IssuesError("frontmatter: parent must be an issue number")
  }

  const lines = body.split("\n")
  const epics: { e: Epic; line: number }[] = []
  const issues: { i: Issue; line: number }[] = []
  const questions: { q: Question; line: number }[] = []
  const introLines: string[] = []
  let title = ""
  const seen = (id: string) => epics.some((x) => x.e.id === id) || issues.some((x) => x.i.id === id) || questions.some((x) => x.q.id === id)
  const idOf = (o: Record<string, unknown>, block: string, line: number, k: number) => {
    const id = text(o, "id", block, line, `item ${k + 1}`, true)!
    if (!ID.test(id)) fail(block, line, `${id}: an id is a letter then letters, digits, _ or single inner hyphens (G-A1)`)
    if (RESERVED.has(id)) fail(block, line, `${id}: this word is reserved by Mermaid flowcharts; pick another id`)
    if (seen(id)) fail(block, line, `${id} is used twice on this page`)
    return id
  }

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const line = offset + i + 1
    const h1 = /^#\s+(.+)$/.exec(l)
    if (h1 && !title) { title = h1[1]!.trim(); continue }
    const fence = /^(`{3,}|~{3,})\s*([\w-]+)?\s*$/.exec(l)
    if (!fence) { introLines.push(l); continue }
    const lang = fence[2] ?? ""
    const start = i
    const inner: string[] = []
    for (i++; i < lines.length && !lines[i]!.startsWith(fence[1]!); i++) inner.push(lines[i]!)
    if (i >= lines.length) fail(lang.replace(/^board-/, "") || "code", line, "fence is never closed")
    if (!lang.startsWith("board-")) { introLines.push(l, ...inner, lines[i]!); continue }
    const block = lang.replace(/^board-/, "")
    const yaml = inner.join("\n")
    if (block === "epics") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, EPIC_FIELDS).entries()) {
        const id = idOf(o, block, line, k)
        epics.push({ e: { id, title: text(o, "title", block, line, id, true)!, why: text(o, "why", block, line, id, false), replaces: numbers(o, "replaces", block, line, id) }, line })
      }
    } else if (block === "issues") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, ISSUE_FIELDS).entries()) {
        const id = idOf(o, block, line, k)
        const kind = text(o, "kind", block, line, id, true)!.toLowerCase()
        if (!(KINDS as readonly string[]).includes(kind)) fail(block, line, `${id}: kind must be one of ${KINDS.join(", ")}`)
        const size = text(o, "size", block, line, id, true)!.toUpperCase()
        if (!(SIZES as readonly string[]).includes(size)) fail(block, line, `${id}: size must be one of ${SIZES.join(", ")}`)
        issues.push({
          i: {
            id, title: text(o, "title", block, line, id, true)!, epic: text(o, "epic", block, line, id, true)!, kind: kind as Kind, size: size as Size,
            milestone: text(o, "milestone", block, line, id, false), depends_on: strings(o, "depends_on", block, line, id), refines: numbers(o, "refines", block, line, id),
            body: text(o, "body", block, line, id, true)!,
          },
          line,
        })
      }
    } else if (block === "questions") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, Q_FIELDS).entries()) {
        const id = idOf(o, block, line, k)
        const options = strings(o, "options", block, line, id)
        if (options.length < 2) fail(block, line, `${id}: options needs at least two`)
        const lean = o.lean === undefined ? undefined : Number(o.lean)
        if (lean !== undefined && !(Number.isInteger(lean) && lean >= 0 && lean < options.length)) fail(block, line, `${id}: lean must be an option index, 0 to ${options.length - 1}`)
        questions.push({ q: { id, q: text(o, "q", block, line, id, true)!, context: text(o, "context", block, line, id, false), options, lean, why: text(o, "why", block, line, id, false) }, line })
      }
    } else fail(block, line, "not used on an issues page: an epic is a board-epics item, an issue a board-issues item, an open question a board-questions item")
  }

  if (!issues.length) throw new IssuesError("an issues page needs at least one board-issues block")
  const epicIds = new Set(epics.map((x) => x.e.id))
  const issueIds = new Set(issues.map((x) => x.i.id))
  for (const { i, line } of issues) {
    if (!epicIds.has(i.epic)) fail("issues", line, `${i.id}: epic ${i.epic} is not an epic on this page`)
    for (const d of i.depends_on) if (!issueIds.has(d)) fail("issues", line, `${i.id}: depends_on ${d}, which is not an issue on this page`)
  }
  for (const { e, line } of epics) if (!issues.some((x) => x.i.epic === e.id)) fail("epics", line, `${e.id}: an epic holds at least one issue`)
  topoOrder(issues.map((x) => x.i))

  const lang = frontmatter.lang === "fr" ? "fr" : "en"
  return {
    frontmatter, title: title || "Issues", lang, repo, board, parent,
    intro: introLines.join("\n").trim(),
    epics: epics.map((x) => x.e), issues: issues.map((x) => x.i), questions: questions.map((x) => x.q),
  }
}

/** Whether a source asks for the issues template: `template: issues` in its frontmatter. */
export function isIssuesSource(src: string): boolean {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  return !!fm && /^template:\s*"?issues"?\s*$/m.test(fm[1]!)
}
