// Folds a curriculum board's exported answers back into its markdown source.
// The board (BoardCurriculum.js) exports one line per module the reader touched, under "### Modules":
//   - I4 (Specify before generating): Retravailler: <note>
// with continuation lines indented two spaces for a multi-line note, and "sans verdict: <note>" (en: "no verdict")
// when only a note was written. foldCurriculum applies those lines to the module entries of the source's
// board-curriculum block by editing their status and note lines in place, so every other byte of the source
// (prose, other fences, comments, quoting, other fields, line endings) comes back unchanged.
// Every fold is checked before it is returned: the block must parse to the same data plus the intended status and
// note changes, or the source comes back untouched with the reason. Pure: no file, network or clock access when a
// date is given.

export type Verdict = "keep" | "rework" | "drop"

export interface Folded {
  id: string
  verdict: Verdict | null
  status: { before: string | null; after: string | null }
  noted: boolean
  line: string
}
export interface Reported { id: string; line: string }
/** `notice` marks a remark about the source that rejects no answer (an ignored second block); everything else is a failure. */
export interface Rejected { line: string; reason: string; notice?: true }
export interface FoldResult { source: string; folded: Folded[]; missing: Reported[]; rejected: Rejected[] }
export interface FoldOptions { date?: string; author?: string }

const VERDICTS: Record<string, Verdict | null> = {
  garder: "keep", retravailler: "rework", retirer: "drop", "sans verdict": null,
  keep: "keep", rework: "rework", drop: "drop", "no verdict": null,
}
const STATUS_FOR: Record<Verdict, string | null> = { keep: "agreed", drop: "dropped", rework: null }

const ANSWER = new RegExp(`^- (\\S+) \\((.*?)\\): (${Object.keys(VERDICTS).join("|")})(?: *: ?(.*))?$`, "is")
const ANSWER_SHAPE = /^- (\S+) \((.*?)\): (.*)$/s

interface Answer { id: string; verdict: Verdict | null; note: string; line: string }

export function parseAnswers(text: string): { answers: Answer[]; rejected: Rejected[] } {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((l) => /^###\s+Modules\s*$/.test(l))
  if (start < 0) return { answers: [], rejected: [{ line: "", reason: "no ### Modules section in the answers" }] }
  const answers: Answer[] = [], rejected: Rejected[] = []
  const seen = new Set<string>()
  let current: (Answer & { parts: string[] }) | null = null
  let currentKept = false
  const close = () => {
    if (current && currentKept) answers.push({ id: current.id, verdict: current.verdict, note: current.parts.join("\n").trimEnd(), line: current.line })
    current = null
  }
  const rest = lines.slice(start + 1)
  for (let i = 0; i < rest.length; i++) {
    const line = rest[i]!
    if (line.trim() === "" && !line.startsWith("  ")) {
      // An empty line ends the section, unless what follows still belongs to it: a continuation of the current note
      // (an editor or a clipboard may strip the two spaces the board puts on an empty note line) or another answer.
      const next = rest.slice(i + 1).find((l) => l.trim() !== "")
      if (next !== undefined && current && next.startsWith("  ")) { current.parts.push(""); continue }
      if (next !== undefined && ANSWER_SHAPE.test(next.trimEnd())) continue
      // the section ends here; an answer further down, before the next heading, is said rather than lost
      for (const later of rest.slice(i + 1)) {
        if (later.startsWith("#")) break
        if (ANSWER.test(later.trimEnd())) rejected.push({ line: later.trimEnd(), reason: "an answer after the end of the ### Modules section (free text came first); not read" })
      }
      break
    }
    if (line.startsWith("#")) break
    if (line.startsWith("  ")) {
      if (current) current.parts.push(line.slice(2).trimEnd())
      else rejected.push({ line, reason: "continuation line with no answer above it" })
      continue
    }
    close()
    const shown = line.trimEnd()
    const m = shown.match(ANSWER)
    if (!m) {
      const shaped = shown.match(ANSWER_SHAPE)
      rejected.push({ line, reason: shaped ? `unknown verdict in "${shaped[3]}"` : "not of the form - ID (name): verdict[: note]" })
      continue
    }
    const id = m[1]!
    current = { id, verdict: VERDICTS[m[3]!.toLowerCase()] ?? null, note: "", line: shown, parts: [m[4] ?? ""] }
    currentKept = !seen.has(id)
    if (!currentKept) rejected.push({ line: shown, reason: `a second answer for ${id}; the first one stands` })
    seen.add(id)
  }
  close()
  return { answers, rejected }
}

interface Field { name: string; from: number; to: number } // line range [from, to) inside the item
interface Item { id: string; from: number; to: number; fields: Field[] }
interface Block { open: number; close: number; items: Item[] }

function unquote(s: string): string {
  const t = s.trim()
  if (/^["']/.test(t)) {
    try { return String(Bun.YAML.parse(t)) } catch { return t }
  }
  return t.replace(/\s+#.*$/, "")
}

// Finds the first board-curriculum fence and the block-style module items under its top-level modules: key, with
// their fields' line ranges. A module in flow style is not an item here; the caller learns of it by parsing.
function locateBlock(lines: string[]): Block | null {
  // the first board-curriculum fence at the top level: one shown as an example inside a longer fence is not it
  let open = -1, outer = 0
  for (let i = 0; i < lines.length && open < 0; i++) {
    const t = lines[i]!.trimEnd(), ticks = t.match(/^(`{3,})/)?.[1].length ?? 0
    if (outer) { if (ticks >= outer && t === "`".repeat(ticks)) outer = 0; continue }
    if (t === "```board-curriculum") open = i
    else if (ticks) outer = ticks
  }
  if (open < 0) return null
  let close = lines.findIndex((l, i) => i > open && l.trimEnd() === "```")
  if (close < 0) close = lines.length
  const items: Item[] = []
  const key = lines.findIndex((l, i) => i > open && i < close && /^modules:\s*(#.*)?$/.test(l))
  if (key < 0) return { open, close, items }
  let end = lines.findIndex((l, i) => i > key && i < close && /^\S/.test(l))
  if (end < 0) end = close
  for (let i = key + 1; i < end; i++) {
    if (!lines[i]!.startsWith("  - ")) continue
    let j = i + 1
    while (j < end && !lines[j]!.startsWith("  - ")) j++
    const item: Item = { id: "", from: i, to: j, fields: [] }
    for (let k = i; k < j; k++) {
      const f = lines[k]!.match(/^(?: {2}- | {4})([A-Za-z_][\w-]*)\s*:/)
      if (!f) continue
      let e = k + 1
      // a field runs over deeper lines, empty lines, and a block sequence written at the key's own indent
      while (e < j && (lines[e]!.trim() === "" || /^ {5,}/.test(lines[e]!) || /^ {4}- /.test(lines[e]!))) e++
      while (e > k + 1 && lines[e - 1]!.trim() === "") e--
      item.fields.push({ name: f[1]!, from: k, to: e })
      if (f[1] === "id") item.id = unquote(lines[k]!.slice(lines[k]!.indexOf(":") + 1))
    }
    items.push(item)
    i = j - 1
  }
  return { open, close, items }
}

function fieldValue(lines: string[], f: Field): unknown {
  const text = lines.slice(f.from, f.to).map((l, n) => (n === 0 ? l.replace(/^ {2}- /, "    ") : l).replace(/^ {4}/, "")).join("\n")
  try { return (Bun.YAML.parse(text) as Record<string, unknown>)?.[f.name] } catch { return undefined }
}

function parseBlock(lines: string[], b: Block): any {
  try { return Bun.YAML.parse(lines.slice(b.open + 1, b.close).join("\n")) } catch { return undefined }
}

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date())
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function foldCurriculum(source: string, answersText: string, opts: FoldOptions = {}): FoldResult {
  const date = opts.date ?? today()
  const author = opts.author ?? "Reader"
  const { answers, rejected } = parseAnswers(answersText)
  // each line keeps its own ending, so a source mixing LF and CRLF comes back with every untouched line as it was
  const parts = source.split(/(\r?\n)/)
  const lines = parts.filter((_, i) => i % 2 === 0)
  const ends = parts.filter((_, i) => i % 2 === 1).concat("")
  const blockEol = ends.find((e) => e !== "") ?? "\n"
  const block = locateBlock(lines)
  if (!block) {
    for (const a of answers) rejected.push({ line: a.line, reason: "no board-curriculum block in the source" })
    return { source, folded: [], missing: [], rejected }
  }
  if (locateBlock(lines.slice(block.close + 1))) rejected.push({ line: "", reason: "a second board-curriculum block in the source is ignored; fold edits the first", notice: true })
  const items = block?.items ?? []
  const parsed = block ? parseBlock(lines, block) : undefined
  const parsedIds: string[] = Array.isArray(parsed?.modules) ? parsed.modules.map((m: any) => String(m?.id ?? "")) : []
  const byId = new Map<string, Item>()
  const twice = new Set<string>()
  for (const it of items) { if (byId.has(it.id)) twice.add(it.id); byId.set(it.id, it) }
  const folded: Folded[] = [], missing: Reported[] = []
  const edits: { item: Item; answer: Answer }[] = []
  for (const a of answers) {
    const item = byId.get(a.id)
    if (twice.has(a.id)) { rejected.push({ line: a.line, reason: `${a.id} appears twice in the source's modules; fold edits neither` }); continue }
    if (!item) {
      if (parsedIds.includes(a.id)) rejected.push({ line: a.line, reason: `module ${a.id} is written in flow style (or a shape fold does not edit); change it by hand or write it in block style` })
      else missing.push({ id: a.id, line: a.line })
      continue
    }
    edits.push({ item, answer: a })
  }
  // The line that carries an empty key's value: YAML lets blank and comment-only lines sit between the key and it
  const nextValueLine = (span: string[], i: number) => span.slice(i + 1).find((l) => !/^\s*(?:#.*)?$/.test(l)) ?? ""
  // Bottom-up, so an inserted line never moves an item still to be edited.
  edits.sort((x, y) => y.item.from - x.item.from)
  const report = new Map<string, Folded>()
  const expected = new Map<string, { status: unknown; note: unknown }>()
  for (const { item, answer } of edits) {
    // shapes the round-trip check would refuse anyway, named for what they are
    const span = lines.slice(item.from, item.to)
    const shape =
      span.some((l) => /^(?: {2}- | {4})<<\s*:/.test(l)) ? "a merge key (<<)" :
      span.some((l) => /^(?: {2}- | {4})["'](?:status|note)["']\s*:/.test(l)) ? "a quoted key on its status or note" :
      span.some((l, i) => /^(?: {2}- | {4})(?:status|note)\s*:\s*[&*]/.test(l) || (/^(?: {2}- | {4})(?:status|note)\s*:\s*(?:#.*)?$/.test(l) && /^\s+[&*]/.test(nextValueLine(span, i)))) ? "an anchor or alias on its status or note" : null
    if (shape) {
      rejected.push({ line: answer.line, reason: `module ${answer.id} uses ${shape}, which fold does not edit; change it by hand` })
      continue
    }
    const status = item.fields.find((f) => f.name === "status")
    const note = item.fields.find((f) => f.name === "note")
    const statusValue = status ? fieldValue(lines, status) : undefined
    const before = statusValue == null || statusValue === "" ? null : String(statusValue)
    const target = answer.verdict ? STATUS_FOR[answer.verdict] : null
    const after = target ?? before
    const old = note ? fieldValue(lines, note) : undefined
    if (old !== undefined && old !== null && typeof old === "object") {
      rejected.push({ line: answer.line, reason: `the note of ${answer.id} is not text; fold leaves it alone` })
      continue
    }
    const prior = old === undefined || old === null ? "" : String(old).trimEnd()
    const entry = `${author} (${date}) : ${answer.note}`
    // Folding the same export twice must not write the note twice: the same text by the same author on the same
    // date is already there when it is the whole note or a paragraph of it.
    const present = !!answer.note && (prior === entry || prior.endsWith(`\n\n${entry}`) || prior.startsWith(`${entry}\n\n`) || prior.includes(`\n\n${entry}\n\n`))
    const noted = !!answer.note && !present
    // Each edit is a [from, to) range replaced by new lines; applied from the bottom of the item up.
    const changes: { from: number; to: number; with: string[] }[] = []
    if (target && target !== before) {
      const comment = status && status.to - status.from === 1 ? (lines[status.from]!.match(/\s+#.*$/)?.[0] ?? "") : ""
      const at = status ?? { from: lastFieldEnd(item), to: lastFieldEnd(item) }
      changes.push({ from: at.from, to: at.to, with: [`    status: ${target}${comment}`] })
    }
    let noteAfter: unknown = old
    if (noted) {
      const text = prior.trim() ? `${prior}\n\n${entry}` : entry
      noteAfter = text
      const at = note ?? (status ? { from: status.from, to: status.from } : { from: lastFieldEnd(item), to: lastFieldEnd(item) })
      changes.push({ from: at.from, to: at.to, with: [`    note: ${JSON.stringify(text)}`] })
    }
    // Same insertion point (no note, no status): the note goes first, as in the source's own entries.
    changes.sort((x, y) => y.from - x.from || (x.with[0]!.includes("status:") ? -1 : 1))
    for (const c of changes) {
      // a replaced range keeps the ending of its last line; an inserted line takes the ending of the line it follows
      let end = c.to > c.from ? ends[c.to - 1]! : (ends[c.from - 1] ?? "\n")
      // inserting after a last line that has no ending (no final newline): that line takes the block's ending and
      // the new line becomes the last, so nothing is glued to it
      if (c.to === c.from && c.from > 0 && ends[c.from - 1] === "") { ends[c.from - 1] = blockEol; end = "" }
      lines.splice(c.from, c.to - c.from, ...c.with)
      ends.splice(c.from, c.to - c.from, ...c.with.map(() => end))
    }
    expected.set(answer.id, { status: target ?? statusValue, note: noteAfter })
    report.set(answer.id, { id: answer.id, verdict: answer.verdict, status: { before, after }, noted, line: answer.line })
  }
  for (const a of answers) { const f = report.get(a.id); if (f) folded.push(f) }

  const out = lines.map((l, i) => l + ends[i]).join("")
  if (report.size) {
    // the check reads the string returned, not the line list, so an ending lost in the join cannot pass unseen
    const back = out.split(/\r?\n/)
    const problem = roundTrip(parsed, parseBlock(back, locateBlock(back)!), expected)
    if (problem) {
      for (const f of folded) rejected.push({ line: f.line, reason: `the fold would not round-trip (${problem}); source left unchanged` })
      return { source, folded: [], missing, rejected }
    }
  }
  return { source: out, folded, missing, rejected }
}

// The block after the fold must hold the same data as before, except the status and note of the folded modules,
// which must hold exactly what the fold meant to write. Returns what differs, or null.
function roundTrip(before: any, after: any, expected: Map<string, { status: unknown; note: unknown }>): string | null {
  if (!before || !after) return "the block does not parse"
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (k !== "modules" && !same(before[k], after[k])) return `${k} changed`
  }
  const b: any[] = before.modules ?? [], a: any[] = after.modules ?? []
  if (a.length !== b.length) return `module count ${b.length} became ${a.length}`
  for (let i = 0; i < b.length; i++) {
    const want = expected.get(String(b[i]?.id))
    if (!want) { if (!same(b[i], a[i])) return `module ${b[i]?.id} changed`; continue }
    const { status: s0, note: n0, ...r0 } = b[i] ?? {}
    const { status: s1, note: n1, ...r1 } = a[i] ?? {}
    if (!same(r0, r1)) return `another field of ${b[i]?.id} changed`
    if (!same(s1, want.status)) return `status of ${b[i]?.id} reads ${JSON.stringify(s1)}`
    if (!same(n1, want.note)) return `note of ${b[i]?.id} does not read as written`
  }
  return null
}

function lastFieldEnd(item: Item): number {
  return item.fields.length ? item.fields[item.fields.length - 1]!.to : item.to
}

// The command a session runs on a Send to a curriculum board.
// bun fold.ts [--answers <file>] [--author <name>] [--date YYYY-MM-DD] [--dry-run] [--] <source.md>
// Answers come from --answers, or from stdin when it is piped (never read from a terminal, and not read at all when
// --answers is given). The note's author is --author, else git's user.name, else it refuses: a note is never signed
// with someone else's name. Exit 0 when every answer folded (a notice about the source, such as an ignored second
// block, is a warning), 1 when an answer was missing or rejected (the answers that did fold are still written, and the
// last line says how many), 2 on a usage or file error, with one line and nothing written.
if (import.meta.main) {
  const { chmodSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } = await import("node:fs")
  const { spawnSync } = await import("node:child_process")
  const { basename, dirname, join } = await import("node:path")
  const fail = (msg: string): never => { process.stderr.write(`fold: ${msg}\n`); process.exit(2) }
  const USAGE = "usage: bun fold.ts [--answers <file>] [--author <name>] [--date YYYY-MM-DD] [--dry-run] [--] <source.md>"
  const opts: Record<string, string> = {}, files: string[] = []
  let dryRun = false
  const args = process.argv.slice(2)
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a === "--") { files.push(...args.slice(i + 1)); break }
    if (a === "--dry-run") { dryRun = true; continue }
    if (a === "--answers" || a === "--author" || a === "--date") {
      const v = args[i + 1]
      if (v === undefined || v.startsWith("--")) fail(`${a} needs a value. ${USAGE}`)
      opts[a] = v!; i++; continue
    }
    if (a.startsWith("--")) fail(`unknown flag ${a}. ${USAGE}`)
    files.push(a)
  }
  if (files.length !== 1) fail(files.length ? `one source only, got ${files.length}. ${USAGE}` : USAGE)
  const date = opts["--date"]
  if (date !== undefined) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date), t = d ? new Date(Date.UTC(+d[1]!, +d[2]! - 1, +d[3]!)) : null
    if (!t || t.toISOString().slice(0, 10) !== date) fail(`--date must be a real date written YYYY-MM-DD, got ${JSON.stringify(date)}`)
  }
  let author = opts["--author"]?.trim()
  if (opts["--author"] !== undefined && !author) fail("--author is blank")
  if (!author) {
    const g = spawnSync("git", ["config", "user.name"], { encoding: "utf8" })
    author = g.status === 0 ? g.stdout.trim() : ""
  }
  if (!author) fail("no author: pass --author <name> (git has no user.name either), so the note is signed by the person who wrote it")
  const readFile = (path: string, what: string): string => {
    let st
    try { st = statSync(path) } catch { return fail(`${what} not found: ${path}`) }
    if (!st.isFile()) fail(`${what} is not a file: ${path}`)
    try { return readFileSync(path, "utf8") } catch (e) { return fail(`${what} cannot be read: ${path} (${(e as Error).message})`) }
  }
  // a symlink is followed, so the link survives and its target is the file replaced
  let target = files[0]!
  try { target = realpathSync(target) } catch { /* reported by readFile */ }
  const source = readFile(target, "source")
  let answers: string
  if (opts["--answers"] !== undefined) answers = readFile(opts["--answers"], "answers file")
  else if (process.stdin.isTTY) answers = fail(`no answers: pass --answers <file> or pipe them on stdin. ${USAGE}`)
  else answers = await Bun.stdin.text()
  const r = foldCurriculum(source, answers, { author, date })
  // only a rejection tagged as a notice is a warning; anything else, with or without an answer line, is a failure
  const refused = r.rejected.filter((x) => !x.notice), notices = r.rejected.filter((x) => x.notice)
  for (const f of r.folded) process.stdout.write(`folded ${f.id} ${f.verdict ?? "note only"}${f.status.after !== f.status.before ? ` (${f.status.before ?? "no status"} -> ${f.status.after})` : ""}${f.noted ? ", note added" : ""}\n`)
  for (const m of r.missing) process.stdout.write(`missing ${m.id}: no such module in the source\n`)
  for (const x of refused) process.stdout.write(`rejected: ${x.reason}${x.line ? `: ${x.line}` : ""}\n`)
  for (const x of notices) process.stdout.write(`warning: ${x.reason}\n`)
  const total = r.folded.length + r.missing.length + refused.length, changed = r.source !== source
  if (dryRun) {
    const a = source.split("\n"), b = r.source.split("\n"), inA = new Map<string, number>(), inB = new Map<string, number>()
    for (const l of a) inA.set(l, (inA.get(l) ?? 0) + 1)
    for (const l of b) inB.set(l, (inB.get(l) ?? 0) + 1)
    for (const l of a) if ((inB.get(l) ?? 0) < (inA.get(l) ?? 0)) { process.stdout.write(`-${l}\n`); inA.set(l, inA.get(l)! - 1) }
    for (const l of b) if ((inA.get(l) ?? 0) < (inB.get(l) ?? 0) || !a.includes(l)) { process.stdout.write(`+${l}\n`); inB.set(l, inB.get(l)! - 1) }
    process.stdout.write(`dry run: ${r.folded.length} of ${total} answers would be folded, nothing written\n`)
  } else if (changed) {
    // a temp file beside the target then a rename, so a kill or a full disk never leaves a truncated source
    const tmp = join(dirname(target), `.${basename(target)}.fold-${process.pid}.tmp`)
    try {
      writeFileSync(tmp, r.source)
      chmodSync(tmp, statSync(target).mode & 0o7777)
      renameSync(tmp, target)
    } catch (e) {
      try { (await import("node:fs")).rmSync(tmp, { force: true }) } catch { /* nothing to clean */ }
      fail(`could not write ${target}: ${(e as Error).message}`)
    }
    process.stdout.write(`written: ${r.folded.length} of ${total} answers folded into ${target}\n`)
  } else process.stdout.write(`nothing written: ${r.folded.length} of ${total} answers folded\n`)
  process.exit(r.missing.length || refused.length ? 1 : 0)
}
