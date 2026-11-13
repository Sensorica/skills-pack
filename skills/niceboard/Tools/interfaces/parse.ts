/**
 * interfaces/parse.ts: the source of an Interfaces Niceboard (U-IFACE). The interfaces stage crystallises the
 * architecture and the requirements into contracts that are code: every file the
 * board holds is the file the implementation will start from, with the test that will run it.
 *
 *   ---
 *   template: interfaces
 *   architecture: .local/architecture/x-architecture.md     a repo-relative .md, read through the guarded read
 *   lifecycle: interfaces
 *   ---
 *   # Title
 *   prose before the first block is the page's introduction
 *
 *   ```board-files
 *   - path: ui/src/lib/server/enforce.ts       where the file will live, repo-relative
 *     lang: typescript
 *     interface: I3                            the architecture interface it realises
 *     satisfies: [P1, S2]                      requirements it carries beyond its interface's
 *     test: ui/src/lib/server/enforce.test.ts  the test that will execute it
 *     status: draft                            draft (default), accepted, rework, dropped
 *     human: |                                 optional markdown a person reads before the code
 *     code: |
 *       export function enforce(...) { ... }
 *   ```
 *
 * A file names an interface or a requirement, or the build refuses it: a file that traces to nothing is not a
 * contract. Whether the interface and the requirements exist is checked against the sources (traceFiles).
 */
import { parseYaml } from "../Board.ts"

export const STATUSES = ["draft", "accepted", "rework", "dropped"] as const
export type Status = (typeof STATUSES)[number]
export type FileSpec = { path: string; lang: string; interface?: string; satisfies: string[]; test: string; status: Status; code: string; human?: string; line: number }
export type InterfacesDoc = { frontmatter: Record<string, string>; title: string; intro: string; files: FileSpec[]; threads: { data: unknown; line: number } | null }

export class InterfacesError extends Error {}

const FILE_FIELDS = ["path", "lang", "interface", "satisfies", "test", "status", "code", "human"]
const REFUSED = ["stickies", "decisions", "compare", "idea", "sketch", "reply", "index", "requirements", "questions", "components", "relations", "adrs", "interfaces"]

function fail(block: string, line: number, why: string): never {
  throw new InterfacesError(`board-${block} at line ${line}: ${why}`)
}

function text(o: Record<string, unknown>, k: string, line: number, at: string, required: boolean): string | undefined {
  const v = o[k]
  if (v === undefined || v === null || v === "") {
    if (required) fail("files", line, `${at}: ${k} is required`)
    return undefined
  }
  if (typeof v !== "string" && typeof v !== "number") fail("files", line, `${at}: ${k} must be text`)
  return String(v)
}

function strings(o: Record<string, unknown>, k: string, line: number, at: string): string[] {
  const v = o[k]
  if (v === undefined || v === null) return []
  const list = typeof v === "string" ? [v] : v
  if (!Array.isArray(list) || list.some((x) => typeof x !== "string" && typeof x !== "number")) fail("files", line, `${at}: ${k} must be a list of text`)
  return list.map((x) => String(x).trim()).filter(Boolean)
}

/** A path inside the repository: relative, no `..`, no home, no backslash. */
function repoPath(p: string, line: number, at: string, k: string): string {
  const v = p.trim()
  if (v.startsWith("/") || v.startsWith("~") || v.includes("\\") || v.split("/").includes("..")) fail("files", line, `${at}: ${k} \`${v}\` must be a path inside the repository, relative, with no ..`)
  // a # would read as a line anchor: f:raw.ts#R1 is line 1 of raw.ts, never a file named raw.ts#R1 (pm#119)
  if (v.includes("#")) fail("files", line, `${at}: ${k} \`${v}\` must not contain #`)
  return v
}

export function parseInterfaces(src: string): InterfacesDoc {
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
  const files: FileSpec[] = []
  const intro: string[] = []
  let title = ""
  let seenBlock = false
  let threads: InterfacesDoc["threads"] = null
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const line = offset + i + 1
    const h1 = /^#\s+(.+)$/.exec(l)
    if (h1 && !title) { title = h1[1]!.trim(); continue }
    const fence = /^(`{3,}|~{3,})\s*(board-[\w-]+)\s*$/.exec(l)
    if (!fence) { if (!seenBlock) intro.push(l); continue }
    const block = fence[2]!.replace(/^board-/, "")
    const start = i
    const inner: string[] = []
    for (i++; i < lines.length && !lines[i]!.startsWith(fence[1]!); i++) inner.push(lines[i]!)
    if (i >= lines.length) fail(block, line, "fence is never closed")
    if (REFUSED.includes(block)) fail(block, line, `board-${block} belongs to another template; an interfaces board holds board-files`)
    if (block === "threads") {
      // answers under the lines (shared/threads.ts); their anchors are checked once the files are known
      if (threads) fail(block, line, "one board-threads block per page")
      threads = { data: parseYaml(block, inner.join("\n"), offset + start + 1), line }
      seenBlock = true
      continue
    }
    if (block !== "files") fail(block, line, "unknown block; an interfaces board holds board-files and board-threads")
    seenBlock = true
    const data = parseYaml(block, inner.join("\n"), offset + start + 1)
    if (!Array.isArray(data) || !data.length) fail(block, line, "the block must be a non-empty YAML list")
    data.forEach((raw, k) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(block, line, `item ${k + 1} must be a mapping`)
      const o = raw as Record<string, unknown>
      const unknown = Object.keys(o).filter((x) => !FILE_FIELDS.includes(x))
      if (unknown.length) fail(block, line, `item ${k + 1}: unknown field ${unknown.map((x) => `\`${x}\``).join(", ")} (fields: ${FILE_FIELDS.join(", ")})`)
      const path = repoPath(text(o, "path", line, `item ${k + 1}`, true)!, line, `item ${k + 1}`, "path")
      if (files.some((f) => f.path === path)) fail(block, line, `${path} is listed twice on this page`)
      const lang = text(o, "lang", line, path, true)!.trim().toLowerCase()
      const iface = text(o, "interface", line, path, false)?.trim()
      const satisfies = strings(o, "satisfies", line, path)
      if (!iface && !satisfies.length) fail(block, line, `${path} traces to nothing: name the architecture interface it realises or the requirements it carries`)
      const test = repoPath(text(o, "test", line, path, true)!, line, path, "test")
      const status = (text(o, "status", line, path, false)?.trim().toLowerCase() ?? "draft") as Status
      if (!STATUSES.includes(status)) fail(block, line, `${path}: status must be one of ${STATUSES.join(", ")}`)
      const code = text(o, "code", line, path, true)!.replace(/\n$/, "")
      // what a person reads before the code: markdown, rendered above it (pm#99)
      const human = text(o, "human", line, path, false)?.replace(/\n$/, "")
      files.push({ path, lang, ...(iface ? { interface: iface } : {}), satisfies, test, status, code, ...(human ? { human } : {}), line })
    })
  }
  if (!files.length) throw new InterfacesError("an interfaces board needs at least one board-files block")
  return { frontmatter, title, intro: intro.join("\n").trim(), files, threads }
}

/** Every file traces up to what exists: its interface in the architecture source, each requirement in the
 * requirements source. `requirements` is null when there is no requirements source to check against. */
export function traceFiles(files: FileSpec[], interfaces: Set<string>, requirements: Set<string> | null): void {
  for (const f of files) {
    if (f.interface && !interfaces.has(f.interface)) fail("files", f.line, `${f.path}: interface ${f.interface} is not in the architecture source (it has ${[...interfaces].join(", ") || "none"})`)
    if (requirements) for (const r of f.satisfies) if (!requirements.has(r)) fail("files", f.line, `${f.path}: requirement ${r} is not in the requirements source`)
  }
}

export function isInterfacesSource(src: string): boolean {
  return /^---\n[\s\S]*?\btemplate:\s*interfaces\b[\s\S]*?\n---\n/.test(src)
}
