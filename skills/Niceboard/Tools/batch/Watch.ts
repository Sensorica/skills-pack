#!/usr/bin/env bun
/**
 * batch/Watch.ts: keep a batch board current while its PRs move. One pulse for the whole batch: every --every
 * seconds (default 60) it re-measures the milestone (Batch.ts measure(), one PR list, one GraphQL query, one issue
 * list), says what moved, appends each move to the progress log with its evidence, writes the batch JSON and
 * rebuilds the batch board and the PR boards whose next in lane changed (their Next in batch is written at build).
 *
 *   bun batch/Watch.ts <batch-source.md> [--every=60] [--once] [--ours a,b]
 *   bun batch/Watch.ts log <batch-source.md> "<what happened>" [--evidence <url>]    a hand line in the same log
 *
 * The log is the source's `log:` file, else `<batch>.log.jsonl` beside the batch JSON. One line per move on stdout,
 * `BATCH <what moved>`, for a Monitor. Read-only on the forge.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { spawnSync } from "node:child_process"
import { applyOrder, measure, type Batch, type BatchPR } from "./Batch.ts"
import { parseBatchBoard } from "./BatchBoard.ts"
import { boardTool } from "../pr/Watch.ts"
import { nextOf } from "./next.ts"

export type LogLine = { at: string; text: string; evidence?: string; by?: "hand" }
type Event = { text: string; evidence?: string }

const fmOf = (src: string): Record<string, string> => {
  const fm: Record<string, string> = {}
  for (const l of /^---\n([\s\S]*?)\n---/.exec(readFileSync(src, "utf8"))?.[1]?.split("\n") ?? []) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(l)
    if (kv) fm[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, "").trim()
  }
  return fm
}
/** The batch JSON and the log a batch source names. */
export function pathsOf(source: string): { json: string; log: string } {
  const fm = fmOf(source), dir = dirname(resolve(source))
  if (!fm.batch) throw new Error(`${source}: no batch: key`)
  const json = resolve(dir, fm.batch)
  return { json, log: fm.log ? resolve(dir, fm.log) : json.replace(/\.batch\.json$|\.json$/, "") + ".log.jsonl" }
}

/** What moved between two measurements of one batch. A PR out of the batch on both sides says nothing. */
export function diffBatches(a: Batch, b: Batch): Event[] {
  const out: Event[] = []
  const before = new Map(a.prs.map((p) => [p.number, p])), after = new Map(b.prs.map((p) => [p.number, p]))
  const inBatch = (p?: BatchPR) => !!p && p.lane !== "out"
  for (const p of b.prs) {
    const q = before.get(p.number)
    if (!inBatch(p) && !inBatch(q)) continue
    if (!q || (!inBatch(q) && inBatch(p))) { out.push({ text: `#${p.number} joined the batch in ${p.lane}`, evidence: p.url }); continue }
    if (q.lane !== p.lane) out.push({ text: `#${p.number} ${q.lane} -> ${p.lane}`, evidence: p.url })
    if (q.head !== p.head) out.push({ text: `#${p.number} head ${q.head.slice(0, 8)} -> ${p.head.slice(0, 8)}`, evidence: p.url })
    if (q.ci !== p.ci) out.push({ text: `#${p.number} CI ${q.ci} -> ${p.ci}`, evidence: p.url })
    if (q.reviewDecision !== p.reviewDecision) out.push({ text: `#${p.number} review ${p.reviewDecision ? p.reviewDecision.toLowerCase().replace(/_/g, " ") : "cleared"}`, evidence: p.url })
  }
  for (const q of a.prs) if (inBatch(q) && !inBatch(after.get(q.number))) out.push({ text: `#${q.number} left the batch`, evidence: q.url })
  const was = new Map((a.issues ?? []).map((i) => [i.number, i]))
  for (const i of b.issues ?? []) {
    const j = was.get(i.number)
    if (!j) continue
    if (j.state !== "closed" && i.state === "closed") out.push({ text: `issue #${i.number} closed`, evidence: i.url })
    else if (j.lane === "unclaimed" && i.state === "open" && i.closedBy.length) out.push({ text: `issue #${i.number} now closed by #${i.closedBy[0]}`, evidence: i.url })
  }
  return out
}

/** Each PR's next PR in its lane, or null for the last: a PR board's Next in batch is built from this. */
export function nextInLane(b: Batch): Map<number, number | null> {
  const m = new Map<number, number | null>()
  for (const lane of b.lanes) {
    const here = b.prs.filter((p) => p.lane === lane)
    here.forEach((p, k) => m.set(p.number, here[k + 1]?.number ?? null))
  }
  return m
}

export function appendLog(source: string, text: string, o: { evidence?: string; now?: () => string; by?: "hand" } = {}): void {
  const line: LogLine = { at: (o.now ?? (() => new Date().toISOString()))(), text, ...(o.evidence ? { evidence: o.evidence } : {}), by: o.by ?? "hand" }
  appendFileSync(pathsOf(source).log, JSON.stringify(line) + "\n")
}

/** What a PR board shows of its batch: its lane, its position, the lane's total and the next PR, the first of Review past the end of its lane. */
export type Place = { lane: string; at: number; total: number; next: number | null; toReview?: true }
export function placeOf(b: Batch): Map<number, Place> {
  const m = new Map<number, Place>()
  for (const lane of b.lanes) {
    const here = b.prs.filter((p) => p.lane === lane)
    here.forEach((p, k) => {
      const n = nextOf(b.prs, p.number)
      m.set(p.number, { lane, at: k, total: here.length, next: n?.number ?? null, ...(n?.toReview ? { toReview: true as const } : {}) })
    })
  }
  return m
}

/** --every=<seconds>, at least 30; anything that is not a number is the default minute, never a tight loop. */
export function everyOf(argv: string[]): number {
  const n = Number(argv.find((a) => a.startsWith("--every="))?.split("=")[1])
  return Number.isFinite(n) && n > 0 ? Math.max(30, n) * 1000 : 60_000
}

/** `rebuild` answers whether the board built; a failed one is kept in `<json>.pending` and retried on later pulses. */
type PulseDeps = { measure: (repo: string, milestone: string) => Batch; rebuild: (source: string) => boolean; now?: () => string }

/**
 * One pulse: measure, put the batch board's hand order into it, diff, log, write, rebuild. The JSON is written before
 * the rebuilds because a board is built from it; a rebuild that fails stays pending and is retried on the next pulse,
 * quiet or not. A quiet pulse logs nothing and only refreshes the measured time. Returns the lines it said.
 */
export function pulse(source: string, deps: PulseDeps): string[] {
  const { json, log } = pathsOf(source)
  const pendingFile = `${json}.pending`
  const pending = new Set<string>(existsSync(pendingFile) ? JSON.parse(readFileSync(pendingFile, "utf8")) : [])
  const prev = JSON.parse(readFileSync(json, "utf8")) as Batch
  const next = applyOrder(deps.measure(prev.repo, prev.milestone), parseBatchBoard(readFileSync(source, "utf8")).order)
  const events = diffBatches(prev, next)
  const orderMoved = JSON.stringify(prev.prs.map((p) => p.number)) !== JSON.stringify(next.prs.map((p) => p.number))
  writeFileSync(json, `${JSON.stringify(next, null, 2)}\n`)
  if (events.length) {
    const at = (deps.now ?? (() => new Date().toISOString()))()
    appendFileSync(log, events.map((e) => JSON.stringify({ at, text: e.text, ...(e.evidence ? { evidence: e.evidence } : {}) })).join("\n") + "\n")
  }
  // a PR board shows its lane, position, the lane's total and its next, all written at build: rebuild every board
  // where one of them changed, and the boards of PRs that left the batch, then the batch board
  const forge = dirname(dirname(json))
  if (events.length || orderMoved) {
    const was = placeOf(prev), now = placeOf(next)
    for (const n of new Set([...was.keys(), ...now.keys()])) {
      if (JSON.stringify(was.get(n)) === JSON.stringify(now.get(n))) continue
      const src = join(forge, `pr${n}`, `pr${n}.md`)
      if (existsSync(src)) pending.add(src)
    }
    pending.add(resolve(source))
  }
  for (const src of [...pending].sort((a, b) => Number(a === resolve(source)) - Number(b === resolve(source)) || a.localeCompare(b))) {
    if (deps.rebuild(src)) pending.delete(src)
  }
  if (pending.size) writeFileSync(pendingFile, JSON.stringify([...pending]))
  else if (existsSync(pendingFile)) writeFileSync(pendingFile, "[]")
  return events.map((e) => e.text)
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined }
  if (argv[0] === "log") {
    const ev = argv.indexOf("--evidence"), rest = argv.slice(1).filter((_, k) => k + 1 !== ev && k + 1 !== ev + 1)
    const [src, text] = rest
    if (!src || !text) { console.error('usage: bun batch/Watch.ts log <batch-source.md> "<what happened>" [--evidence <url>]'); process.exit(64) }
    appendLog(src, text, { evidence: flag("evidence") })
    process.exit(0)
  }
  const src = argv.find((a) => !a.startsWith("--") && !["--ours", "--evidence"].includes(argv[argv.indexOf(a) - 1] ?? ""))
  if (!src) { console.error("usage: bun batch/Watch.ts <batch-source.md> [--every=60] [--once] [--ours a,b]"); process.exit(64) }
  const every = everyOf(argv)
  const ours = (flag("ours") ?? "the user").split(",").map((s) => s.trim()).filter(Boolean)
  const rebuild = (s: string) => {
    const r = spawnSync("bun", [boardTool(), s], { cwd: dirname(s), encoding: "utf8", timeout: 180_000 })
    if (r.status === 0) return true
    console.error(`BATCH rebuild failed for ${s}: ${(r.error?.message ?? (r.stderr || r.stdout)).trim().split("\n").pop()}`)
    return false
  }
  const tick = () => {
    try { for (const l of pulse(src, { measure: (repo, ms) => measure(repo, ms, ours), rebuild })) console.log(`BATCH ${l}`) }
    catch (e) { console.error(`BATCH pulse failed: ${(e as Error).message}`) }
  }
  tick()
  if (!argv.includes("--once")) setInterval(tick, every)
}
