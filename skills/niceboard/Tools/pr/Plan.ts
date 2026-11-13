/**
 * pr/Plan.ts: the plan step of the Implementation board. The source names the interfaces board's seeds
 * (`plan: <x>.board.issues.json`, written by interfaces/Interfaces.ts, one seed per accepted file) and each seed
 * becomes a card whose status is computed from the gathered branch, never typed:
 *
 * - `not-started`: the file is absent at the head, or unchanged since the base;
 * - `in-branch`: the file changed in base..head;
 * - `tested`: it changed and its test file is present at the head;
 * - `passing` / `failing`: its test file's result in an optional vitest JSON report (`tests:`), which outranks the rest.
 *
 * An optional `covenant:` names a ledger folder of hash-chained `chains/*.jsonl`: a card then shows the latest record whose body names its path, read-only.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { isAbsolute, join, resolve, dirname } from "node:path"
import type { PRData } from "./Gather.ts"
import { checkoutRoots } from "../shared/lifecycle.ts"

export class PlanError extends Error {}

export type Seed = { title: string; body?: string; path: string; lang?: string; interface?: string; requirements?: string[]; test?: string }
export type PlanStatus = "not-started" | "in-branch" | "tested" | "passing" | "failing"
export type Ledger = { agent: string; seq: number; type: string; ts: string; what: string }
export type PlanCard = { path: string; title: string; interface: string; requirements: string[]; test: string; status: PlanStatus; changed: boolean; atHead: boolean; testAtHead: boolean; ledger?: Ledger }
export type Plan = { source: string; cards: PlanCard[]; report: boolean; covenant: boolean }

const at = (rel: string, from: string) => (isAbsolute(rel) ? rel : resolve(from, rel))

/**
 * The seeds file's path: as written beside the source, else repo-relative in this checkout or, from a linked worktree,
 * the main one, where `.local/interfaces/` usually lives. The first that exists wins; else the path beside the source,
 * which the reader's error then names. Only the seeds are looked up elsewhere: a test report and a ledger are this
 * branch's own output, and another checkout's would read as this branch's.
 */
export function inputPath(rel: string, from: string): string {
  const here = at(rel, from)
  if (isAbsolute(rel) || existsSync(here) || rel.split("/").includes("..")) return here
  for (const root of checkoutRoots(from)) if (existsSync(join(root, rel))) return join(root, rel)
  return here
}

/** The seeds file, read and checked: a missing or malformed file stops the build with its path named. */
export function seedsOf(file: string): { source: string; seeds: Seed[] } {
  if (!existsSync(file)) throw new PlanError(`plan: ${file} not found (the interfaces board writes <board>.issues.json when it builds)`)
  let raw: { source?: string; seeds?: Seed[] }
  try { raw = JSON.parse(readFileSync(file, "utf8")) } catch (e) { throw new PlanError(`plan: ${file} is not JSON: ${(e as Error).message}`) }
  if (!Array.isArray(raw.seeds)) throw new PlanError(`plan: ${file} has no seeds array`)
  for (const [i, s] of raw.seeds.entries()) if (typeof s?.path !== "string" || !s.path) throw new PlanError(`plan: ${file} seed ${i + 1} has no path`)
  return { source: raw.source ?? "", seeds: raw.seeds }
}

/** A vitest JSON report (`--reporter=json --outputFile=...`), as test file → passed or failed. */
export function resultsOf(file: string): Map<string, "passed" | "failed"> {
  if (!existsSync(file)) throw new PlanError(`tests: ${file} not found (npx vitest run --reporter=json --outputFile=${file})`)
  let r: { testResults?: { name?: unknown; status?: unknown }[] }
  try { r = JSON.parse(readFileSync(file, "utf8")) } catch (e) { throw new PlanError(`tests: ${file} is not JSON: ${(e as Error).message}`) }
  const out = new Map<string, "passed" | "failed">()
  for (const t of Array.isArray(r?.testResults) ? r.testResults : []) if (typeof t?.name === "string" && (t.status === "passed" || t.status === "failed")) out.set(t.name.replaceAll("\\", "/"), t.status)
  return out
}

/**
 * A test's result. Vitest names files absolutely and the report may come from any checkout of the repo, so a name
 * ending in /<test> counts only when it is the only one: two packages' a.test.ts are never guessed between.
 */
export function resultFor(results: Map<string, "passed" | "failed">, test: string): "passed" | "failed" | undefined {
  const exact = results.get(test) ?? results.get("./" + test)
  if (exact) return exact
  const tail = [...results].filter(([name]) => name.endsWith("/" + test))
  return tail.length === 1 ? tail[0]![1] : undefined
}

type Rec = { agent: string; seq: number; type: string; ts: string; body: Record<string, unknown> }

/** Every record of every chain of a covenant, read once; a line that is not a record is skipped. */
export function recordsOf(covenant: string): Rec[] {
  const dir = join(covenant, "chains")
  if (!existsSync(dir)) throw new PlanError(`covenant: ${covenant} has no chains/ folder`)
  const out: Rec[] = []
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".jsonl"))) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line.trim()) continue
      let r: unknown
      try { r = JSON.parse(line) } catch { continue }
      if (!r || typeof r !== "object") continue
      const x = r as Partial<Rec>
      if (typeof x.ts !== "string" || typeof x.type !== "string" || x.type === "join") continue
      out.push({ agent: String(x.agent ?? ""), seq: Number(x.seq), type: x.type, ts: x.ts, body: x.body && typeof x.body === "object" ? x.body : {} })
    }
  }
  return out
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The latest record whose body names the path as a whole path (src/a.ts is not src/a.tsx, nor lib/src/a.ts). */
export function ledgerFor(records: Rec[], path: string): Ledger | undefined {
  // a dot after the path ends a sentence; a dot and a letter is a longer name (src/a.ts.bak)
  const named = new RegExp(`(?<![\\w./-])${escRe(path)}(?![\\w-]|\\.\\w)`)
  let best: Rec | undefined
  for (const r of records) if ((!best || r.ts > best.ts) && named.test(JSON.stringify(r.body))) best = r
  if (!best) return undefined
  // the ledger's own words: an event says what it did, a commitment what it takes, a hold why it holds
  const b = best.body
  return { agent: best.agent, seq: best.seq, type: best.type, ts: best.ts, what: String(b.did ?? b.what ?? b.why ?? b.summary ?? b.message ?? b.kind ?? best.type).slice(0, 200) }
}

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : [])

/** Each seed as a card whose status is read off the branch. */
export function planOf(fm: Record<string, string>, d: PRData, sourcePath: string): Plan | null {
  const rel = fm.plan?.trim()
  if (!rel) return null
  const here = dirname(resolve(sourcePath))
  const { source, seeds } = seedsOf(inputPath(rel, here))
  const results = fm.tests?.trim() ? resultsOf(at(fm.tests.trim(), here)) : null
  const records = fm.covenant?.trim() ? recordsOf(at(fm.covenant.trim(), here)) : null
  const tree = new Set(d.tree), changed = new Set(d.files.filter((f) => f.status !== "deleted").map((f) => f.path))
  const cards = seeds.map((s): PlanCard => {
    const path = String(s.path), test = s.test ? String(s.test) : "", atHead = tree.has(path), isChanged = changed.has(path), testAtHead = !!test && tree.has(test)
    // a result speaks only for work the branch did: the file at the head, changed since the base, with its test there.
    // A test written first (TDD) passing against an absent or untouched file says nothing about that file.
    const result = results && atHead && isChanged && testAtHead ? resultFor(results, test) : undefined
    const status: PlanStatus = result ? (result === "passed" ? "passing" : "failing") : !atHead || !isChanged ? "not-started" : testAtHead ? "tested" : "in-branch"
    const ledger = records ? ledgerFor(records, path) : undefined
    return { path, title: String(s.title ?? path), interface: s.interface ? String(s.interface) : "", requirements: list(s.requirements), test, status, changed: isChanged, atHead, testAtHead, ...(ledger ? { ledger } : {}) }
  })
  return { source: String(source), cards, report: !!results, covenant: !!records }
}
