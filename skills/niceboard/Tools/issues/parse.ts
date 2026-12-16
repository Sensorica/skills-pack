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
 *   ```board-issues      id, title, epic, kind, size, repo, milestone, assignees (logins), depends_on (ids), refines (numbers), body
 *   ```board-questions   id, q, context, options, lean, why (the same card as the requirements template)
 *
 * Both items take an optional `repo: owner/name` when the page spans repositories (one project board, each repo its issues);
 * without it an item is in the frontmatter's `repo`.
 *
 * Three more carry changes to what already exists on the forge, each a row the reader marks apply, later or skip:
 *
 *   ```board-milestones  id, milestone (its title today), title, description, why
 *   ```board-edits       id, issue, repo, epic, why, title, body, append, replace ({from, to}), labels_add, labels_remove,
 *                        assignees_add, assignees_remove, milestone (`none` clears it), transfer (owner/name),
 *                        close (completed or not planned), close_comment, comment
 *   ```board-project     id, op (add, set or archive), issue or pull, set (field: value), why
 *
 * The build refuses what the page could not draw honestly: an unknown field, kind or size, a duplicate id, an
 * issue naming an epic or a dependency the page does not have, a dependency cycle, an epic with no issue.
 */
import { parseYaml } from "../Board.ts"
import { fieldLine, pickedIndex } from "../shared/questionfields.ts"
import { langOf } from "../shared/chrome.ts"

export const KINDS = ["feature", "security", "migration", "infra", "design", "research", "docs", "chore"] as const
export type Kind = (typeof KINDS)[number]
export const SIZES = ["S", "M", "L"] as const
export type Size = (typeof SIZES)[number]

export type Epic = { id: string; title: string; why?: string; replaces: number[] }
/** `repo` is set only when the item is in another repository than the frontmatter's (owner/name); absent means the frontmatter's. */
export type Issue = { id: string; title: string; epic: string; kind: Kind; size: Size; repo?: string; milestone?: string; assignees: string[]; depends_on: string[]; refines: number[]; body: string }
/** `picked` is the option the user chose and `answer` the user's words or the decision as recorded, both once folded into the source: a question with either is settled. */
export type Question = { id: string; q: string; context?: string; options: string[]; lean?: number; why?: string; picked?: number; answer?: string }
export const CLOSE_REASONS = ["completed", "not planned"] as const
export type CloseReason = (typeof CLOSE_REASONS)[number]
/** A change to an issue that exists: every field but id, issue, epic and why is one write. `milestone: null` clears it. */
export type Edit = {
  id: string; issue: number; repo?: string; epic?: string; why?: string
  title?: string; body?: string; append?: string; replace: { from: string; to: string }[]
  labels_add: string[]; labels_remove: string[]; assignees_add: string[]; assignees_remove: string[]
  milestone?: string | null; transfer?: string; close?: CloseReason; close_comment?: string; comment?: string
}
export const PROJECT_OPS = ["add", "set", "archive"] as const
export type ProjectOp = { id: string; op: (typeof PROJECT_OPS)[number]; issue?: number; pull?: number; set: Record<string, string>; why?: string }
export type MilestoneOp = { id: string; milestone: string; title?: string; description?: string; why?: string }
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
  milestones: MilestoneOp[]
  edits: Edit[]
  project: ProjectOp[]
}

export class IssuesError extends Error {}

const EPIC_FIELDS = ["id", "title", "why", "replaces"]
const ISSUE_FIELDS = ["id", "title", "epic", "kind", "size", "milestone", "assignees", "depends_on", "refines", "body", "repo"]
const Q_FIELDS = ["id", "q", "context", "options", "lean", "why", "picked", "answer"]
const EDIT_FIELDS = ["id", "issue", "epic", "why", "title", "body", "append", "replace", "labels_add", "labels_remove", "assignees_add", "assignees_remove", "milestone", "transfer", "close", "close_comment", "comment", "repo"]
/** the fields of an edit that write something; an edit naming none of them changes nothing */
const EDIT_WRITES = ["title", "body", "append", "replace", "labels_add", "labels_remove", "assignees_add", "assignees_remove", "milestone", "transfer", "close", "comment"]
const PROJECT_FIELDS = ["id", "op", "issue", "pull", "set", "why"]
const MILESTONE_FIELDS = ["id", "milestone", "title", "description", "why"]
/** project fields GitHub fills from the issue itself: set them on the issue (board-edits), never on the item */
const ISSUE_FIELDS_ON_PROJECT = ["title", "assignees", "labels", "milestone", "repository", "reviewers", "linked pull requests", "parent issue", "sub-issues progress", "created", "updated", "closed"]
/** owner/name, each segment GitHub's characters, none starting with a hyphen, none `.` or `..` */
const isRepo = (s: string) => s.split("/").length === 2 && s.split("/").every((p) => /^[\w.-]+$/.test(p) && !p.startsWith("-") && p !== "." && p !== "..")
// an id is a Mermaid node id on the graph: plain, and never one of the words a flowchart reserves
const ID = /^[A-Za-z][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*$/
const RESERVED = new Set(["end", "graph", "subgraph", "flowchart", "style", "class", "classDef", "click", "linkStyle", "default"])

/** The repository an item is in: its own `repo` when it names one, else the page's. */
export const repoOf = (x: { repo?: string }, home: string): string => x.repo ?? home
const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
/** `<repo>#<n>` as a person writes it: the bare `#n` for the page's own repository. */
export const refOf = (repo: string, home: string, n: number | string): string => (sameRepo(repo, home) ? `#${n}` : `${repo}#${n}`)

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

/** An item's optional `repo: owner/name`: refused when malformed, dropped when it is the page's own repository (so the item reads as it did before). */
function itemRepo(o: Record<string, unknown>, block: string, line: number, at: string, home: string): string | undefined {
  const r = text(o, "repo", block, line, at, false)
  if (r === undefined) return undefined
  if (!isRepo(r)) fail(block, line, `${at}: repo must be owner/name, got "${r}"`)
  return sameRepo(r, home) ? undefined : r
}

/** What a GitHub login looks like: the same pattern as `LOGIN` in project-management/Tools/IssuesBoard.ts, which apply checks, and as `LOGIN` in ./plan.js, which the page checks. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

/** A list of GitHub logins, strictly: a bare string, an entry that is not text or a login apply would refuse is an error; leading `@` dropped, each login once (case-insensitive, the first kept). */
function logins(o: Record<string, unknown>, k: string, block: string, line: number, at: string): string[] {
  const v = o[k]
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) fail(block, line, `${at}: ${k} must be a list of GitHub logins (text)`)
  const out: string[] = []
  for (const x of (v as string[]).map((x) => x.trim().replace(/^@+/, "")).filter(Boolean)) {
    if (!LOGIN.test(x)) fail(block, line, `${at}: ${k} has "${x}", which is not a GitHub login`)
    if (!out.some((y) => y.toLowerCase() === x.toLowerCase())) out.push(x)
  }
  return out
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
  if (!isRepo(repo)) throw new IssuesError("frontmatter: repo is required, as owner/name")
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
  const edits: { e: Edit; line: number }[] = []
  const project: { p: ProjectOp; line: number }[] = []
  const milestones: { m: MilestoneOp; line: number }[] = []
  const introLines: string[] = []
  let title = ""
  const seen = (id: string) => epics.some((x) => x.e.id === id) || issues.some((x) => x.i.id === id) || questions.some((x) => x.q.id === id) || edits.some((x) => x.e.id === id) || project.some((x) => x.p.id === id) || milestones.some((x) => x.m.id === id)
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
        const repoOfItem = itemRepo(o, block, line, id, repo)
        issues.push({
          i: {
            id, title: text(o, "title", block, line, id, true)!, epic: text(o, "epic", block, line, id, true)!, kind: kind as Kind, size: size as Size, ...(repoOfItem ? { repo: repoOfItem } : {}),
            milestone: text(o, "milestone", block, line, id, false), assignees: logins(o, "assignees", block, line, id), depends_on: strings(o, "depends_on", block, line, id), refines: numbers(o, "refines", block, line, id),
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
        // a settled question has `picked` (an option index) or `answer` (markdown) or both; `picked` alone is enough, `answer` alone too
        const picked = pickedIndex(o.picked, options.length)
        if (picked === null) fail(block, fieldLine(yaml, line, id, "picked"), `${id}: picked must be an option index, 0 to ${options.length - 1}`)
        questions.push({ q: { id, q: text(o, "q", block, line, id, true)!, context: text(o, "context", block, line, id, false), options, lean, why: text(o, "why", block, line, id, false), picked, answer: text(o, "answer", block, line, id, false) }, line })
      }
    } else if (block === "edits") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, EDIT_FIELDS).entries()) edits.push({ e: readEdit(o, idOf(o, block, line, k), line, repo), line })
    } else if (block === "project") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, PROJECT_FIELDS).entries()) project.push({ p: readProjectOp(o, idOf(o, block, line, k), line), line })
    } else if (block === "milestones") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, MILESTONE_FIELDS).entries()) {
        const id = idOf(o, block, line, k)
        const m: MilestoneOp = { id, milestone: text(o, "milestone", block, line, id, true)!, title: text(o, "title", block, line, id, false), description: text(o, "description", block, line, id, false), why: text(o, "why", block, line, id, false) }
        if (m.title === undefined && m.description === undefined) fail(block, line, `${id}: a milestone change needs a title or a description`)
        if (m.title === m.milestone && m.description === undefined) fail(block, line, `${id}: the new title is the title it has`)
        if (milestones.some((x) => x.m.milestone === m.milestone)) fail(block, line, `${id}: milestone "${m.milestone}" is changed twice on this page`)
        milestones.push({ m, line })
      }
    } else fail(block, line, "not used on an issues page: an epic is a board-epics item, an issue a board-issues item, an open question a board-questions item, a change to an existing issue a board-edits item, to the project a board-project item, to a milestone a board-milestones item")
  }

  if (!issues.length && !edits.length && !project.length && !milestones.length) throw new IssuesError("an issues page needs at least one board-issues, board-edits, board-project or board-milestones block")
  const epicIds = new Set(epics.map((x) => x.e.id))
  const editOf = new Map<string, string>()
  for (const { e, line } of edits) {
    if (e.epic !== undefined && !epicIds.has(e.epic)) fail("edits", line, `${e.id}: epic ${e.epic} is not an epic on this page`)
    const at = `${repoOf(e, repo).toLowerCase()}#${e.issue}`
    const twin = editOf.get(at)
    if (twin) fail("edits", line, `${e.id}: issue ${refOf(repoOf(e, repo), repo, e.issue)} is already changed by ${twin}; one card per issue, so the reader sees every change to it together`)
    editOf.set(at, e.id)
  }
  const issueIds = new Set(issues.map((x) => x.i.id))
  for (const { i, line } of issues) {
    if (!epicIds.has(i.epic)) fail("issues", line, `${i.id}: epic ${i.epic} is not an epic on this page`)
    for (const d of i.depends_on) if (!issueIds.has(d)) fail("issues", line, `${i.id}: depends_on ${d}, which is not an issue on this page`)
  }
  for (const { e, line } of epics) if (!issues.some((x) => x.i.epic === e.id) && !edits.some((x) => x.e.epic === e.id)) fail("epics", line, `${e.id}: an epic holds at least one issue or edit`)
  topoOrder(issues.map((x) => x.i))

  const lang = langOf(frontmatter.lang)
  return {
    frontmatter, title: title || "Issues", lang, repo, board, parent,
    intro: introLines.join("\n").trim(),
    epics: epics.map((x) => x.e), issues: issues.map((x) => x.i), questions: questions.map((x) => x.q),
    milestones: milestones.map((x) => x.m), edits: edits.map((x) => x.e), project: project.map((x) => x.p),
  }
}

/** One board-edits item, every combination the forge could not apply honestly refused. */
function readEdit(o: Record<string, unknown>, id: string, line: number, repo: string): Edit {
  const B = "edits"
  const issue = numbers(o, "issue", B, line, id)
  if (issue.length !== 1) fail(B, line, `${id}: issue is required, the number of the issue to change`)
  if (!EDIT_WRITES.some((k) => o[k] !== undefined && o[k] !== null && o[k] !== "")) fail(B, line, `${id}: an edit needs at least one change (${EDIT_WRITES.join(", ")})`)
  let replace: { from: string; to: string }[] = []
  if (o.replace !== undefined && o.replace !== null) {
    if (!Array.isArray(o.replace) || !o.replace.length) fail(B, line, `${id}: replace must be a non-empty list of {from, to}`)
    replace = o.replace.map((r, n) => {
      if (!r || typeof r !== "object" || Array.isArray(r)) fail(B, line, `${id}: replace item ${n + 1} must be a mapping {from, to}`)
      const unknown = Object.keys(r).filter((k) => k !== "from" && k !== "to")
      if (unknown.length) fail(B, line, `${id}: replace item ${n + 1}: unknown field ${unknown.map((k) => `\`${k}\``).join(", ")} (fields: from, to)`)
      const rr = r as Record<string, unknown>
      if (typeof rr.from !== "string" || !rr.from.trim()) fail(B, line, `${id}: replace item ${n + 1}: from is required, the exact text to find in the body`)
      if (typeof rr.to !== "string") fail(B, line, `${id}: replace item ${n + 1}: to is required (an empty string deletes the passage)`)
      return { from: rr.from.replace(/\n$/, ""), to: rr.to.replace(/\n$/, "") }
    })
  }
  const own = itemRepo(o, B, line, id, repo)
  const e: Edit = {
    id, issue: issue[0]!, ...(own ? { repo: own } : {}), epic: text(o, "epic", B, line, id, false), why: text(o, "why", B, line, id, false),
    title: text(o, "title", B, line, id, false), body: text(o, "body", B, line, id, false), append: text(o, "append", B, line, id, false), replace,
    labels_add: strings(o, "labels_add", B, line, id), labels_remove: strings(o, "labels_remove", B, line, id),
    assignees_add: strings(o, "assignees_add", B, line, id).map((a) => a.replace(/^@/, "")), assignees_remove: strings(o, "assignees_remove", B, line, id).map((a) => a.replace(/^@/, "")),
    transfer: text(o, "transfer", B, line, id, false), close_comment: text(o, "close_comment", B, line, id, false), comment: text(o, "comment", B, line, id, false),
  }
  if (o.milestone !== undefined && o.milestone !== null) {
    const m = text(o, "milestone", B, line, id, true)!
    e.milestone = m.toLowerCase() === "none" ? null : m
  }
  const close = text(o, "close", B, line, id, false)
  if (close !== undefined) {
    const c = close.toLowerCase().replace(/_/g, " ")
    if (!(CLOSE_REASONS as readonly string[]).includes(c)) fail(B, line, `${id}: close must be one of ${CLOSE_REASONS.join(", ")}`)
    e.close = c as CloseReason
  }
  if (e.body !== undefined && (e.append !== undefined || replace.length)) fail(B, line, `${id}: body replaces the whole text, so it goes alone; use replace and append to change part of it`)
  if (e.close_comment !== undefined && !e.close) fail(B, line, `${id}: close_comment needs close`)
  if (e.transfer !== undefined) {
    if (!isRepo(e.transfer)) fail(B, line, `${id}: transfer must name the destination as owner/name`)
    if (sameRepo(e.transfer, repoOf(e, repo))) fail(B, line, `${id}: transfer names the repository the issue is already in`)
    if (e.close) fail(B, line, `${id}: an issue is either transferred or closed here, not both`)
  }
  for (const [a, r, what] of [[e.labels_add, e.labels_remove, "label"], [e.assignees_add, e.assignees_remove, "assignee"]] as const) {
    const both = a.filter((x) => r.includes(x))
    if (both.length) fail(B, line, `${id}: ${what} ${both.join(", ")} is both added and removed`)
  }
  return e
}

/** One board-project item: add an issue or PR to the board, set its fields, or archive it. */
function readProjectOp(o: Record<string, unknown>, id: string, line: number): ProjectOp {
  const B = "project"
  const op = text(o, "op", B, line, id, true)!.toLowerCase()
  if (!(PROJECT_OPS as readonly string[]).includes(op)) fail(B, line, `${id}: op must be one of ${PROJECT_OPS.join(", ")}`)
  const issue = numbers(o, "issue", B, line, id), pull = numbers(o, "pull", B, line, id)
  if (issue.length + pull.length !== 1) fail(B, line, `${id}: name exactly one item, as issue: <number> or pull: <number>`)
  const set: Record<string, string> = {}
  if (o.set !== undefined && o.set !== null) {
    if (typeof o.set !== "object" || Array.isArray(o.set)) fail(B, line, `${id}: set must be a mapping of field name to value (Status: Ready)`)
    for (const [k, v] of Object.entries(o.set as Record<string, unknown>)) {
      if (typeof v !== "string" && typeof v !== "number") fail(B, line, `${id}: set ${k} must be text or a number`)
      if (ISSUE_FIELDS_ON_PROJECT.includes(k.toLowerCase())) fail(B, line, `${id}: ${k} comes from the issue itself; change it with a board-edits item`)
      set[k.trim()] = String(v).trim()
    }
  }
  if (op === "set" && !Object.keys(set).length) fail(B, line, `${id}: op set needs set, the fields to change`)
  if (op === "archive" && Object.keys(set).length) fail(B, line, `${id}: an archived item takes no field values`)
  return { id, op: op as ProjectOp["op"], issue: issue[0], pull: pull[0], set, why: text(o, "why", B, line, id, false) }
}

/** Whether a source asks for the issues template: `template: issues` in its frontmatter. */
export function isIssuesSource(src: string): boolean {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  return !!fm && /^template:\s*"?issues"?\s*$/m.test(fm[1]!)
}
