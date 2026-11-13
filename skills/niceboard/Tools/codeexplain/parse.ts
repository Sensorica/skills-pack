/**
 * codeexplain/parse.ts: a CodeExplain source, read as the one model of a codebase its board renders.
 *
 * The source is markdown with `template: codeexplain` in its frontmatter, which also names the commit it explains
 * (`sha:`, required), the repository (`repo:`, a directory relative to the source; its git root by default), the
 * concepts the board is about (`concepts:`, a YAML list, for the technical knowledge graph) and, when the code has
 * one, the CodeDocs book (`book:`). The structure is the architecture template's own blocks, parsed by its parser:
 *
 *   ```board-components   id, name, level, parent, kind, tech, does, code (path:line anchors)
 *   ```board-relations    from, to, says, via
 *
 * and two blocks of its own:
 *
 *   ```board-pages        DeepWiki pages, one per subsystem: id, title, covers (component ids), concepts, book,
 *                         body (markdown; every `path:line` or `path:a-b` code span is a citation)
 *   ```board-traces       CodeMap traces: id, title, question, steps (at: path:a-b, note, component, steps: nested),
 *                         checks (q, options, answer, why, after: the step number it is asked after)
 *   ```board-threads      the session's answers on a line's thread (shared/threads.ts), anchored l:<path>#R<line>
 *
 * Every reference is checked against the model here (a page covering a component the model lacks, a step naming
 * one), and against the repository at the sha by the build (a path or a line the commit does not have).
 */
import { parseYaml } from "../Board.ts"
import { type ArchitectureDoc, type Section, ArchitectureError, parseArchitecture } from "../architecture/parse.ts"

export class CodeExplainError extends Error {}

/** `path:line` or `path:start-end`, inside the repository. */
export type Ref = { path: string; from: number; to: number; text: string }
export type Page = { id: string; title: string; covers: string[]; concepts: string[]; book?: string; body: string; cites: Ref[] }
export type Step = { n: string; at: Ref; note: string; component?: string; steps: Step[] }
export type Check = { q: string; options: string[]; answer: number; why?: string; after?: string }
export type Trace = { id: string; title: string; question?: string; steps: Step[]; checks: Check[] }
export type CodeExplainDoc = Omit<ArchitectureDoc, "sections"> & {
  sha: string
  repo?: string
  book?: string
  concepts: string[]
  sections: Section[]
  pages: Page[]
  traces: Trace[]
  /** the board-threads block as parsed YAML, checked against the lines the build reads */
  threads?: { data: unknown; line: number }
}

const PAGE_FIELDS = ["id", "title", "covers", "concepts", "book", "body"]
const TRACE_FIELDS = ["id", "title", "question", "steps", "checks"]
const STEP_FIELDS = ["at", "note", "component", "steps"]
const CHECK_FIELDS = ["q", "options", "answer", "why", "after"]
const REF = /^([^:\s`]+):(\d+)(?:-(\d+))?$/
const ID = /^[A-Za-z][A-Za-z0-9_-]*$/

function fail(block: string, line: number, why: string): never {
  throw new CodeExplainError(`board-${block} at line ${line}: ${why}`)
}

/** A `path:line` reference, or null when the text is not one; a path outside the repository is refused. */
export function refOf(text: string): Ref | null {
  const m = REF.exec(text.trim())
  if (!m) return null
  const path = m[1]!, from = Number(m[2]), to = m[3] ? Number(m[3]) : from
  if (path.startsWith("/") || path.startsWith("~") || path.split("/").includes("..")) return null
  // a path holds a folder or ends in a file extension: localhost:8080 or 127.0.0.1:80 is an address, not a citation
  if (!path.includes("/") && !/\.[A-Za-z][\w-]*$/.test(path)) return null
  if (from < 1 || to < from) return null
  return { path, from, to, text: text.trim() }
}

/** Every citation in a page body: each code span that reads as `path:line` or `path:a-b`. */
export function citesOf(body: string): Ref[] {
  return [...body.matchAll(/`([^`\n]+)`/g)].map((m) => refOf(m[1]!)).filter((r): r is Ref => !!r)
}

const str = (o: Record<string, unknown>, k: string, block: string, line: number, at: string, required = false): string | undefined => {
  const v = o[k]
  if (v === undefined || v === null || v === "") { if (required) fail(block, line, `${at}: ${k} is required`); return undefined }
  if (typeof v !== "string" && typeof v !== "number") fail(block, line, `${at}: ${k} must be text`)
  return String(v).trim()
}
const list = (o: Record<string, unknown>, k: string, block: string, line: number, at: string): string[] => {
  const v = o[k]
  if (v === undefined || v === null) return []
  const xs = typeof v === "string" ? [v] : v
  if (!Array.isArray(xs) || xs.some((x) => typeof x !== "string" && typeof x !== "number")) fail(block, line, `${at}: ${k} must be a list of text`)
  return xs.map((x) => String(x).trim()).filter(Boolean)
}
function mapping(raw: unknown, fields: string[], block: string, line: number, at: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(block, line, `${at} must be a mapping`)
  const unknown = Object.keys(raw).filter((k) => !fields.includes(k))
  if (unknown.length) fail(block, line, `${at}: unknown field ${unknown.map((k) => `\`${k}\``).join(", ")} (fields: ${fields.join(", ")})`)
  return raw as Record<string, unknown>
}
function many(data: unknown, block: string, line: number): unknown[] {
  if (!Array.isArray(data) || !data.length) fail(block, line, "the block must be a non-empty YAML list")
  return data
}

function steps(raw: unknown, block: string, line: number, at: string, prefix: string): Step[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) fail(block, line, `${at}: steps must be a list`)
  return raw.map((x, i) => {
    const n = prefix ? `${prefix}.${i + 1}` : String(i + 1)
    const o = mapping(x, STEP_FIELDS, block, line, `${at} step ${n}`)
    const ref = refOf(str(o, "at", block, line, `${at} step ${n}`, true)!)
    if (!ref) fail(block, line, `${at} step ${n}: at must be path:line or path:start-end, inside the repository`)
    return { n, at: ref, note: str(o, "note", block, line, `${at} step ${n}`, true)!, component: str(o, "component", block, line, `${at} step ${n}`), steps: steps(o.steps, block, line, at, n) }
  })
}

/** Every step of a trace, depth first, in reading order. */
export function flatSteps(ss: Step[]): Step[] {
  return ss.flatMap((s) => [s, ...flatSteps(s.steps)])
}

export function parseCodeExplain(src: string): CodeExplainDoc {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  const meta = fm ? ((parseYaml("frontmatter", fm[1]!, 1) ?? {}) as Record<string, unknown>) : {}
  const sha = typeof meta.sha === "string" || typeof meta.sha === "number" ? String(meta.sha).trim() : ""
  if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new CodeExplainError("a CodeExplain source names the commit it explains: `sha:` in the frontmatter, 7 to 40 hex digits")
  const concepts = meta.concepts === undefined ? [] : Array.isArray(meta.concepts) ? meta.concepts.map(String) : [String(meta.concepts)]
  // the board's own blocks are taken out, line for line, so the architecture parser reads the rest at the same line numbers
  const lines = src.split("\n")
  const pages: Page[] = []
  const traces: Trace[] = []
  let threads: CodeExplainDoc["threads"]
  for (let i = 0; i < lines.length; i++) {
    const f = /^(`{3,})\s*board-(pages|traces|threads)\s*$/.exec(lines[i]!)
    if (!f) continue
    const block = f[2]!, start = i, at = i + 1
    const inner: string[] = []
    for (i++; i < lines.length && !lines[i]!.startsWith(f[1]!); i++) inner.push(lines[i]!)
    if (i >= lines.length) fail(block, at, "fence is never closed")
    for (let k = start; k <= i; k++) lines[k] = ""
    if (block === "threads") { if (threads) fail(block, at, "one board-threads block per source"); threads = { data: parseYaml(block, inner.join("\n"), at), line: at }; continue }
    const data = many(parseYaml(block, inner.join("\n"), at), block, at)
    if (block === "pages") data.forEach((raw, k) => {
      const o = mapping(raw, PAGE_FIELDS, block, at, `item ${k + 1}`)
      const id = str(o, "id", block, at, `item ${k + 1}`, true)!
      if (!ID.test(id)) fail(block, at, `${id}: an id is a letter then letters, digits, _ or -`)
      if (pages.some((p) => p.id === id)) fail(block, at, `${id} is used twice`)
      const body = typeof o.body === "string" ? o.body.trim() : fail(block, at, `${id}: body is required, as markdown (body: |)`)
      pages.push({ id, title: str(o, "title", block, at, id, true)!, covers: list(o, "covers", block, at, id), concepts: list(o, "concepts", block, at, id), book: str(o, "book", block, at, id), body, cites: citesOf(body) })
    })
    else data.forEach((raw, k) => {
      const o = mapping(raw, TRACE_FIELDS, block, at, `item ${k + 1}`)
      const id = str(o, "id", block, at, `item ${k + 1}`, true)!
      if (!ID.test(id)) fail(block, at, `${id}: an id is a letter then letters, digits, _ or -`)
      if (traces.some((t) => t.id === id)) fail(block, at, `${id} is used twice`)
      const ss = steps(o.steps, block, at, id, "")
      if (!ss.length) fail(block, at, `${id}: a trace has at least one step`)
      const numbers = new Set(flatSteps(ss).map((s) => s.n))
      const checks = o.checks === undefined ? [] : Array.isArray(o.checks) ? o.checks.map((c, j) => {
        const q = mapping(c, CHECK_FIELDS, block, at, `${id} check ${j + 1}`)
        const options = list(q, "options", block, at, `${id} check ${j + 1}`)
        if (options.length < 2) fail(block, at, `${id} check ${j + 1}: options needs at least two`)
        const answer = Number(q.answer)
        if (!(Number.isInteger(answer) && answer >= 0 && answer < options.length)) fail(block, at, `${id} check ${j + 1}: answer must be an option index, 0 to ${options.length - 1}`)
        const after = str(q, "after", block, at, `${id} check ${j + 1}`)
        if (after && !numbers.has(after)) fail(block, at, `${id} check ${j + 1}: after ${after} is not a step of this trace`)
        return { q: str(q, "q", block, at, `${id} check ${j + 1}`, true)!, options, answer, why: str(q, "why", block, at, `${id} check ${j + 1}`), after }
      }) : fail(block, at, `${id}: checks must be a list`)
      traces.push({ id, title: str(o, "title", block, at, id, true)!, question: str(o, "question", block, at, id), steps: ss, checks })
    })
  }
  let arch: ArchitectureDoc
  try { arch = parseArchitecture(lines.join("\n")) } catch (e) {
    if (e instanceof ArchitectureError) throw new CodeExplainError(e.message.replace("an architecture page needs", "a CodeExplain source needs"))
    throw e
  }
  if (arch.adrs.length || arch.interfaces.length) throw new CodeExplainError("a CodeExplain board reads existing code: decisions and interfaces belong on an architecture board")
  const known = new Set(arch.components.map((c) => c.id))
  for (const p of pages) for (const c of p.covers) if (!known.has(c)) throw new CodeExplainError(`board-pages ${p.id}: covers ${c}, which is not a component of the model`)
  for (const t of traces) for (const s of flatSteps(t.steps)) if (s.component && !known.has(s.component)) throw new CodeExplainError(`board-traces ${t.id} step ${s.n}: component ${s.component} is not a component of the model`)
  for (const c of arch.components) if (pages.filter((p) => p.covers.includes(c.id)).length > 1) throw new CodeExplainError(`board-pages: ${c.id} is covered by more than one page; a box opens one page`)
  return { ...arch, title: arch.title === "Architecture" ? "Code explained" : arch.title, sha, repo: typeof meta.repo === "string" ? meta.repo : undefined, book: typeof meta.book === "string" ? meta.book : undefined, concepts, pages, traces, threads }
}

/** Whether a source asks for this template: `template: codeexplain` in its frontmatter. */
export function isCodeExplainSource(src: string): boolean {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  return !!fm && /^template:\s*"?codeexplain"?\s*$/m.test(fm[1]!)
}
