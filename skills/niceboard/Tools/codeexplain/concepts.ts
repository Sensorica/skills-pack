/**
 * codeexplain/concepts.ts: what a CodeExplain board says about its concepts, and where else on this machine they live.
 *
 *   conceptIndex   every concept the board names (its `concepts:`, its pages', its traces' and its steps'), with the
 *                  components, pages, steps and `path:line` citations that name it. The build writes it beside the
 *                  source as `<source>.concepts.json`: the declared edges the technical graph's first build reads
 *                  (`.local/pai-design/pai-tech-graph-architecture-design-2026-10-15.md` § The order this sets for
 *                  SoushUI). Derived and rebuilt on every build, never edited by hand.
 *   explainSources every `.local/explain/*.md` of every repository on the machine: the `.local/` folders the Catalogue
 *                  walks (`Catalogue.ts` localDirs over its roots, plus the registry's repos), never a second walk.
 *   elsewhere      the other explain boards whose concepts name one of this board's.
 *   archiveNotes   the Knowledge Archive notes, by title, slug and declared aliases.
 *
 * Links are declared only: a concept matches another board's concept or a note's title, slug or alias when the two
 * read the same once case, accents and separators are set aside. No alias is guessed and no symbol is read.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { defaultRoots, loadRegistry, localDirs, type Registry } from "../Catalogue.ts"
import { getClaudeHome } from "../claudeHome.ts"
import { type CodeExplainDoc, flatSteps, parseCodeExplain, refOf } from "./parse.ts"
import type { Component } from "../architecture/parse.ts"

/** The key two names share when they name the same concept: lower case, accents and separators set aside. */
export function conceptKey(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}

export type ConceptEntry = {
  name: string
  key: string
  /** named in the source's own `concepts:` */
  board: boolean
  components: { id: string; name: string }[]
  pages: { id: string; title: string }[]
  traces: { id: string; title: string }[]
  steps: { trace: string; n: string; at: string }[]
  /** every `path:line` or `path:a-b` that a part naming the concept cites, sorted, once each */
  citations: string[]
}
export type ConceptIndex = { note: string; repo: string; sha: string; source: string; concepts: ConceptEntry[] }

const plain = (s: string) => s.replace(/[*_`]/g, "")

/** The component a step belongs to: the one it names, else the first whose code is in the step's file. */
export function componentOfStep(s: { component?: string; at: { path: string } }, components: Component[]): string | undefined {
  return s.component ?? components.find((c) => c.code.some((x) => refOf(x)?.path === s.at.path))?.id
}

/** The concepts a component is about: its page's, and those of the steps that lead back to it. */
export function componentConcepts(doc: CodeExplainDoc): Map<string, string[]> {
  const out = new Map<string, string[]>(doc.components.map((c) => [c.id, []]))
  const add = (id: string | undefined, cs: string[]) => { if (id && out.has(id)) for (const c of cs) if (!out.get(id)!.includes(c)) out.get(id)!.push(c) }
  for (const p of doc.pages) for (const id of p.covers) add(id, p.concepts)
  for (const t of doc.traces) for (const s of flatSteps(t.steps)) add(componentOfStep(s, doc.components), s.concepts)
  return out
}

/** Every concept of the board, in the order it first appears: the source's, then the pages', the traces', the steps'. */
export function conceptIndex(doc: CodeExplainDoc, sha: string, repo: string, source: string): ConceptIndex {
  const byKey = new Map<string, ConceptEntry>()
  const entry = (name: string) => {
    const key = conceptKey(name)
    if (!key) return null
    if (!byKey.has(key)) byKey.set(key, { name: name.trim(), key, board: false, components: [], pages: [], traces: [], steps: [], citations: [] })
    return byKey.get(key)!
  }
  const cite = (e: ConceptEntry, text: string) => { if (!e.citations.includes(text)) e.citations.push(text) }
  for (const c of doc.concepts) { const e = entry(c); if (e) e.board = true }
  for (const p of doc.pages) for (const c of p.concepts) {
    const e = entry(c); if (!e) continue
    e.pages.push({ id: p.id, title: plain(p.title) })
    for (const r of p.cites) cite(e, r.text)
  }
  for (const t of doc.traces) {
    for (const c of t.concepts) {
      const e = entry(c); if (!e) continue
      e.traces.push({ id: t.id, title: plain(t.title) })
      for (const s of flatSteps(t.steps)) cite(e, s.at.text)
    }
    for (const s of flatSteps(t.steps)) for (const c of s.concepts) {
      const e = entry(c); if (!e) continue
      e.steps.push({ trace: t.id, n: s.n, at: s.at.text })
      cite(e, s.at.text)
    }
  }
  for (const [id, cs] of componentConcepts(doc)) {
    const comp = doc.components.find((c) => c.id === id)!
    for (const c of cs) {
      const e = entry(c); if (!e) continue
      e.components.push({ id, name: plain(comp.name) })
      for (const x of comp.code) cite(e, x)
    }
  }
  for (const e of byKey.values()) e.citations.sort()
  return { note: "Derived by niceboard/Tools/codeexplain at every build of the source; rebuild it with Board.ts, never edit it.", repo, sha, source, concepts: [...byKey.values()] }
}

/** The index as written to disk: two-space JSON, a newline at the end, the same bytes for the same source and sha. */
export function indexJson(ix: ConceptIndex): string {
  return JSON.stringify(ix, null, 2) + "\n"
}

// ── Where else a concept lives ────────────────────────────────────────────────────────────────

export type LookupOptions = { roots?: string[]; registry?: Registry; knowledgeDir?: string }

/** Every explain source on the machine: `.local/explain/*.md` under each `.local/` the Catalogue walks, and each registered repo's. */
export function explainSources(opts: LookupOptions = {}): string[] {
  const envRoots = process.env.NICEBOARD_ROOTS ? process.env.NICEBOARD_ROOTS.split(":").filter(Boolean) : undefined
  const roots = opts.roots ?? envRoots ?? defaultRoots()
  const registry = opts.registry ?? (opts.roots ? [] : loadRegistry())
  const locals = new Set<string>()
  for (const r of roots) for (const l of localDirs(r)) locals.add(resolve(l))
  for (const r of registry) { const l = resolve(r.path, ".local"); if (existsSync(l)) locals.add(l) }
  const out: string[] = []
  for (const l of [...locals].sort()) {
    const dir = join(l, "explain")
    let names: string[] = []
    try { names = readdirSync(dir) } catch { continue }
    for (const n of names.sort()) if (n.endsWith(".md")) out.push(join(dir, n))
  }
  return out
}

export type OtherBoard = { source: string; board?: string; project: string; title: string; concepts: Map<string, { name: string; pages: string[] }> }

/** The project a `.local/` source belongs to: the registry's name for its repo, else that folder's name. */
function projectOf(source: string, registry: Registry): string {
  const home = dirname(dirname(dirname(source)))
  return registry.find((r) => resolve(r.path) === home)?.name?.trim() || basename(home)
}

/** One explain source read for its concepts; null when it is not one or does not parse (a draft being written). */
export function readOther(source: string, registry: Registry = []): OtherBoard | null {
  let text: string
  try { text = readFileSync(source, "utf8") } catch { return null }
  if (!/^---\n[\s\S]*?^template:\s*"?codeexplain"?\s*$/m.test(text)) return null
  let doc: CodeExplainDoc
  try { doc = parseCodeExplain(text) } catch { return null }
  const ix = conceptIndex(doc, doc.sha, "", basename(source))
  const concepts = new Map(ix.concepts.map((c) => [c.key, { name: c.name, pages: c.pages.map((p) => p.title) }]))
  const board = source.replace(/\.md$/, ".board.html")
  return { source, board: existsSync(board) ? board : undefined, project: projectOf(source, registry), title: plain(doc.title), concepts }
}

/** For each of this board's concept keys, the other boards that name it. */
export function elsewhere(keys: string[], self: string | undefined, opts: LookupOptions = {}): Map<string, OtherBoard[]> {
  const out = new Map<string, OtherBoard[]>(keys.map((k) => [k, []]))
  const registry = opts.registry ?? (opts.roots ? [] : loadRegistry())
  const me = self ? resolve(self) : ""
  for (const s of explainSources(opts)) {
    if (resolve(s) === me) continue
    const o = readOther(s, registry)
    if (!o) continue
    for (const k of keys) if (o.concepts.has(k)) out.get(k)!.push(o)
  }
  return out
}

export type ArchiveNote = { path: string; title: string; slug: string; type: string; keys: Set<string> }

/** The archive's notes, each with the keys its title, its slug and its declared `aliases:` give. */
export function archiveNotes(dir = join(getClaudeHome(), "PAI", "MEMORY", "KNOWLEDGE")): ArchiveNote[] {
  const out: ArchiveNote[] = []
  let types: string[] = []
  try { types = readdirSync(dir) } catch { return out }
  for (const t of types.sort()) {
    if (t.startsWith("_") || t.startsWith(".")) continue
    const td = join(dir, t)
    try { if (!statSync(td).isDirectory()) continue } catch { continue }
    for (const n of readdirSync(td).sort()) {
      if (!n.endsWith(".md") || n.startsWith("_")) continue
      const path = join(td, n)
      let text = ""
      try { text = readFileSync(path, "utf8") } catch { continue }
      const fm = /^---\n([\s\S]*?)\n---/.exec(text)
      let meta: Record<string, unknown> = {}
      if (fm) try { meta = (Bun.YAML.parse(fm[1]!) as Record<string, unknown>) ?? {} } catch {}
      const slug = n.replace(/\.md$/, "")
      const title = typeof meta.title === "string" ? meta.title : slug
      const aliases = Array.isArray(meta.aliases) ? meta.aliases.map(String) : typeof meta.aliases === "string" ? [meta.aliases] : []
      out.push({ path, title, slug, type: t, keys: new Set([title, slug, ...aliases].map(conceptKey).filter(Boolean)) })
    }
  }
  return out
}

/** The notes whose title, slug or alias reads as this concept. */
export function notesFor(key: string, notes: ArchiveNote[]): ArchiveNote[] {
  return notes.filter((n) => n.keys.has(key))
}

