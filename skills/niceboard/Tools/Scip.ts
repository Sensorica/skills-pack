#!/usr/bin/env bun
/**
 * The SCIP indexer behind the board's go-to-definition: one module, imported by PR gather.
 *
 *   bun Scip.ts <repoDir> [--files a.ts,b.rs] [--out xref.json]
 *
 * Runs `rust-analyzer scip` where a Cargo.toml sits at the root and `scip-typescript` (through bunx) in
 * every directory holding a tsconfig.json, reads the .scip files with a small protobuf reader (no
 * dependency), and returns a cross-reference: every occurrence in the files asked for, and for each symbol
 * met there its definition and its references across the repo. Offline, at whatever sha the tree is at.
 * A missing indexer or a failed run is a note, never a throw: the caller keeps working without it.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

/** A place in the repo: path from the repo root and a 1-based line. */
export type Loc = [path: string, line: number]
/** `sig` and `doc` are what an editor's hover shows: the declaration as the indexer printed it, then its doc comment */
export type XrefSymbol = { name: string; def: Loc | null; refs: Loc[]; more?: number; sig?: string; doc?: string }
/** One row of the repo's symbol table, for a symbol search: name, kind (a SCIP kind number, 0 when unknown), definition */
export type SymbolRow = [name: string, kind: number, path: string, line: number]
export type Xref = {
  /** which indexers ran, e.g. "rust-analyzer", "scip-typescript ui" */
  tools: string[]
  /** why a language has no index (a missing indexer, a failed run); shown on the board */
  notes: string[]
  syms: XrefSymbol[]
  /** per file asked for: [line (1-based), start column, end column, index into syms], columns 0-based, UTF-16 */
  occ: Record<string, [number, number, number, number][]>
  /** every other indexed file, each with its own symbols, when asked for (`rest`): loaded by the board one file at a time */
  rest?: Record<string, Pick<Xref, "syms" | "occ">>
  /** the repo's symbol table, when asked for (`symbols`): the board's symbol search loads it on first use */
  symbols?: SymbolRow[]
}

// ── a protobuf reader for the four SCIP messages the board needs ──
type Field = { no: number; wire: number; v: number | Uint8Array }
function* fields(b: Uint8Array): Generator<Field> {
  let i = 0
  const varint = () => { let x = 0, m = 1, c: number; do { c = b[i++]!; x += (c & 0x7f) * m; m *= 128 } while (c & 0x80); return x }
  while (i < b.length) {
    const key = varint(), no = Math.floor(key / 8), wire = key & 7
    if (wire === 0) yield { no, wire, v: varint() }
    else if (wire === 2) { const n = varint(); yield { no, wire, v: b.subarray(i, i + n) }; i += n }
    else if (wire === 1) i += 8
    else if (wire === 5) i += 4
    else throw new Error(`unsupported wire type ${wire}`)
  }
}
const utf8 = new TextDecoder()
const packed = (b: Uint8Array) => { const out: number[] = []; let i = 0; while (i < b.length) { let x = 0, m = 1, c: number; do { c = b[i++]!; x += (c & 0x7f) * m; m *= 128 } while (c & 0x80); out.push(x) } return out }

export type ScipOccurrence = { range: number[]; symbol: string; roles: number }
export type ScipInfo = { sig?: string; doc?: string; kind?: number }
export type ScipDocument = { path: string; occurrences: ScipOccurrence[]; names: Record<string, string>; info: Record<string, ScipInfo> }
export type ScipIndex = { root: string; documents: ScipDocument[] }

const DOC_MAX = 1200
/**
 * The hover text of a symbol. scip-typescript and rust-analyzer both put the declaration first in `documentation`
 * as a fenced code block; newer indexers also fill `signature_documentation`. The fence becomes `sig` when no
 * signature came separately, the rest is the doc comment, cut at DOC_MAX so a long module doc cannot bloat the page.
 */
export function hoverOf(documentation: string[], signature: string): Pick<ScipInfo, "sig" | "doc"> {
  let sig = signature.trim(), rest = documentation.slice()
  const fence = /^```[\w-]*\n([\s\S]*?)\n?```\s*$/.exec((rest[0] ?? "").trim())
  if (fence) { if (!sig) sig = fence[1]!.trim(); rest = rest.slice(1) }
  let doc = rest.join("\n\n").trim()
  if (doc.length > DOC_MAX) doc = doc.slice(0, DOC_MAX).trimEnd() + "…"
  return { ...(sig ? { sig } : {}), ...(doc ? { doc } : {}) }
}

/**
 * Index { metadata = 1 { project_root = 3 }, documents = 2 { relative_path = 1, occurrences = 2, symbols = 3 } };
 * SymbolInformation { symbol = 1, documentation = 3, kind = 5, display_name = 6, signature_documentation = 7 { text = 5 } }
 */
export function readScip(bytes: Uint8Array): ScipIndex {
  const out: ScipIndex = { root: "", documents: [] }
  for (const f of fields(bytes)) {
    if (f.no === 1 && f.wire === 2) for (const m of fields(f.v as Uint8Array)) { if (m.no === 3 && m.wire === 2) out.root = utf8.decode(m.v as Uint8Array) }
    if (f.no !== 2 || f.wire !== 2) continue
    const doc: ScipDocument = { path: "", occurrences: [], names: {}, info: {} }
    for (const d of fields(f.v as Uint8Array)) {
      if (d.no === 1 && d.wire === 2) doc.path = utf8.decode(d.v as Uint8Array)
      else if (d.no === 2 && d.wire === 2) {
        const o: ScipOccurrence = { range: [], symbol: "", roles: 0 }
        for (const x of fields(d.v as Uint8Array)) {
          if (x.no === 1) x.wire === 2 ? o.range.push(...packed(x.v as Uint8Array)) : o.range.push(x.v as number)
          else if (x.no === 2 && x.wire === 2) o.symbol = utf8.decode(x.v as Uint8Array)
          else if (x.no === 3 && x.wire === 0) o.roles = x.v as number
        }
        if (o.symbol && o.range.length >= 3) doc.occurrences.push(o)
      } else if (d.no === 3 && d.wire === 2) {
        let sym = "", name = "", kind = 0, sig = ""
        const documentation: string[] = []
        for (const x of fields(d.v as Uint8Array)) {
          if (x.wire === 2 && x.no === 1) sym = utf8.decode(x.v as Uint8Array)
          else if (x.wire === 2 && x.no === 3) documentation.push(utf8.decode(x.v as Uint8Array))
          else if (x.wire === 0 && x.no === 5) kind = x.v as number
          else if (x.wire === 2 && x.no === 6) name = utf8.decode(x.v as Uint8Array)
          else if (x.wire === 2 && x.no === 7) for (const s of fields(x.v as Uint8Array)) { if (s.no === 5 && s.wire === 2) sig = utf8.decode(s.v as Uint8Array) }
        }
        if (sym && name) doc.names[sym] = name
        if (sym) { const info: ScipInfo = { ...hoverOf(documentation, sig), ...(kind ? { kind } : {}) }; if (Object.keys(info).length) doc.info[sym] = info }
      }
    }
    out.documents.push(doc)
  }
  return out
}

const DEFINITION = 1
/** The readable name of a SCIP symbol: its display name, else the last descriptor (`foo().`, `Bar#`, `local 3`). */
export function shortName(symbol: string): string {
  if (symbol.startsWith("local ")) return symbol
  const d = symbol.split(" ").slice(4).join(" ").replace(/[.#/:!()\[\]`]+$/g, "")
  // `:` too: scip-typescript names a type literal's member `typeLiteral4:cell.`
  const parts = d.split(/[/#.:]/).filter(Boolean)
  return (parts[parts.length - 1] ?? symbol).replace(/[()`]/g, "")
}

/**
 * The name to show for a symbol. scip-typescript gives an object-literal key no display name and spells it as a
 * meta descriptor with a counter glued on (`testDir0:` for `testDir`), so the descriptor cannot be trusted there;
 * its hover signature can (`(property) testDir: string`). On a SvelteKit front end more than half of all
 * definitions are such keys.
 */
export function nameOf(symbol: string, display?: string, sig?: string): string {
  if (display) return display
  const m = symbol.endsWith(":") && sig ? /^\((?:property|method)\)\s+(?:readonly\s+)?(["']?)([^\s"':(<?]+)\1/.exec(sig) : null
  return m ? m[2]! : shortName(symbol)
}
/** An object-literal key (a meta descriptor, `name0:`): a definition, but noise in a search over the repo's symbols */
export const isLiteralKey = (symbol: string) => symbol.endsWith(":")

/**
 * Folds indexes into the board's cross-reference. Paths become repo-relative (an index made in `ui/` names
 * `src/x.ts`, the board names `ui/src/x.ts`); `local N` symbols are scoped to their file.
 */
export function xrefOf(indexes: { index: ScipIndex; prefix: string }[], files: string[], maxRefs = 50, rest = false): Pick<Xref, "syms" | "occ" | "rest"> {
  const want = new Set(files)
  const def = new Map<string, Loc>(), refs = new Map<string, Loc[]>(), names = new Map<string, string>(), info = new Map<string, ScipInfo>()
  const met: { path: string; o: ScipOccurrence; key: string }[] = [], others = new Map<string, { path: string; o: ScipOccurrence; key: string }[]>()
  for (const { index, prefix } of indexes) for (const doc of index.documents) {
    const path = (prefix ? prefix + "/" : "") + doc.path
    // a `local N` is numbered per file, so its name and hover are keyed by file like its occurrences
    const scoped = (s: string) => (s.startsWith("local ") ? `${path}#${s}` : s)
    for (const [s, n] of Object.entries(doc.names)) names.set(scoped(s), n)
    for (const [s, i] of Object.entries(doc.info ?? {})) info.set(scoped(s), i)
    for (const o of doc.occurrences) {
      const key = o.symbol.startsWith("local ") ? `${path}#${o.symbol}` : o.symbol
      const at: Loc = [path, o.range[0]! + 1]
      if (o.roles & DEFINITION) { if (!def.has(key)) def.set(key, at) }
      else (refs.get(key) ?? refs.set(key, []).get(key)!).push(at)
      if (want.has(path)) met.push({ path, o, key })
      else if (rest) (others.get(path) ?? others.set(path, []).get(path)!).push({ path, o, key })
    }
  }
  // one fold for the files asked for together (they share a symbol table) and one per other file (each stands alone)
  const fold = (entries: { path: string; o: ScipOccurrence; key: string }[]) => {
    const syms: XrefSymbol[] = [], idx = new Map<string, number>(), occ: Xref["occ"] = {}
    for (const { path, o, key } of entries) {
      // a range is [line, start, end], or [line, start, endLine, end]; a span over several lines is a module or
      // a block, not a name, so it is never clickable, and neither is an empty one
      const r = o.range
      if (!(r.length === 3 ? r[2]! > r[1]! : r[2] === r[0] && r[3]! > r[1]!)) continue
      let i = idx.get(key)
      if (i === undefined) {
        const all = refs.get(key) ?? []
        const sym = o.symbol.startsWith("local ") ? o.symbol.slice(6) : o.symbol
        const h = info.get(key)
        syms.push({ name: o.symbol.startsWith("local ") ? names.get(key) ?? "local " + sym : nameOf(o.symbol, names.get(key), h?.sig), def: def.get(key) ?? null, refs: all.slice(0, maxRefs), ...(all.length > maxRefs ? { more: all.length - maxRefs } : {}), ...(h?.sig ? { sig: h.sig } : {}), ...(h?.doc ? { doc: h.doc } : {}) })
        idx.set(key, (i = syms.length - 1))
      }
      ;(occ[path] ??= []).push([r[0]! + 1, r[1]!, r.length === 3 ? r[2]! : r[3]!, i])
    }
    for (const list of Object.values(occ)) list.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    return { syms, occ }
  }
  const out: Pick<Xref, "syms" | "occ" | "rest"> = fold(met)
  if (rest) { out.rest = {}; for (const [path, entries] of others) { const f = fold(entries); if (f.syms.length) out.rest[path] = f } }
  return out
}

/**
 * The repo's symbol table: every global symbol defined in an indexed file, once, sorted by name, for a symbol
 * search. Locals and parameters are left out (a search for them is noise), and so is a name the indexer could only
 * give as a path (a module or a file symbol has no name of its own).
 */
export function symbolTable(indexes: { index: ScipIndex; prefix: string }[]): SymbolRow[] {
  const seen = new Set<string>(), out: SymbolRow[] = []
  for (const { index, prefix } of indexes) for (const doc of index.documents) {
    const path = (prefix ? prefix + "/" : "") + doc.path
    for (const o of doc.occurrences) {
      if (!(o.roles & DEFINITION) || o.symbol.startsWith("local ") || seen.has(o.symbol)) continue
      // a descriptor ending in `/` is a namespace (a module, a file), `(x)` is a parameter, `x0:` an object-literal key
      if (o.symbol.endsWith("/") || /\([^)]+\)$/.test(o.symbol) || isLiteralKey(o.symbol)) continue
      const name = nameOf(o.symbol, doc.names[o.symbol], doc.info?.[o.symbol]?.sig)
      if (!name || name.includes("/")) continue
      seen.add(o.symbol)
      out.push([name, doc.info?.[o.symbol]?.kind ?? 0, path, o.range[0]! + 1])
    }
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]) || a[3] - b[3])
}

/** Directories holding a tsconfig.json, outside node_modules and dot folders, at most three levels down. */
export function tsProjects(root: string, depth = 3): string[] {
  const out: string[] = []
  const walk = (dir: string, d: number) => {
    if (existsSync(join(dir, "tsconfig.json"))) { out.push(dir); return }
    if (d >= depth) return
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && e.name !== "node_modules" && !e.name.startsWith(".") && e.name !== "target") walk(join(dir, e.name), d + 1)
  }
  walk(root, 0)
  return out
}

/** A tsconfig for `dir` that needs nothing generated: every .ts and .js under it, with SvelteKit's `$lib` alias. */
export function fallbackTsconfig(dir: string, tmp: string, rel: string): string {
  const file = join(tmp, `tsconfig-${rel.replace(/\W+/g, "_")}.json`)
  writeFileSync(file, JSON.stringify({
    compilerOptions: { allowJs: true, noEmit: true, target: "ES2022", module: "ESNext", moduleResolution: "bundler", skipLibCheck: true, baseUrl: dir, paths: { $lib: ["./src/lib"], "$lib/*": ["./src/lib/*"] } },
    include: [join(dir, "**/*.ts"), join(dir, "**/*.js")],
    exclude: ["node_modules", ".svelte-kit", "build", "dist", "target"].map((d) => join(dir, d)),
  }))
  return file
}

function run(cmd: string[], cwd: string, timeoutMs: number): string | null {
  let r: ReturnType<typeof Bun.spawnSync>
  // spawnSync throws when the binary is gone, which must stay a note like any other failure
  try { r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", timeout: timeoutMs, env: { ...process.env, NO_COLOR: "1" } }) } catch (e) { return (e as Error).message }
  if (r.exitCode === 0) return null
  const err = (r.stderr.toString() || r.stdout.toString()).trim().split("\n").filter(Boolean).pop() ?? ""
  return r.signalCode ? `timed out after ${Math.round(timeoutMs / 1000)}s` : `exit ${r.exitCode}${err ? ": " + err.slice(0, 200) : ""}`
}
const has = (bin: string) => Bun.which(bin, { PATH: process.env.PATH ?? "" }) !== null

export type IndexOptions = { files: string[]; timeoutMs?: number; rust?: boolean; typescript?: boolean; rest?: boolean; symbols?: boolean }
/** What the indexers produced, before any folding: the report measures this, `indexRepo` folds it */
export type Indexes = { tools: string[]; notes: string[]; indexes: { index: ScipIndex; prefix: string; tool: string; ms: number }[] }

/** Runs every indexer that covers `repoDir` and reads what each wrote. Never throws for a missing or failing indexer. */
export function buildIndexes(repoDir: string, opts: Omit<IndexOptions, "files" | "rest" | "symbols"> = {}): Indexes {
  const root = resolve(repoDir), tmp = mkdtempSync(join(tmpdir(), "scip-")), timeout = opts.timeoutMs ?? 300_000
  const out: Indexes = { tools: [], notes: [], indexes: [] }
  let t0 = 0
  const load = (file: string, fallback: string, tool: string) => {
    try {
      const index = readScip(new Uint8Array(readFileSync(file)))
      const base = index.root.startsWith("file:") ? fileURLToPath(index.root) : fallback
      out.indexes.push({ index, prefix: relative(root, base).split("\\").join("/"), tool, ms: Math.round(performance.now() - t0) })
      out.tools.push(tool)
    } catch (e) { out.notes.push(`${tool}: the index could not be read (${(e as Error).message})`) }
  }
  try {
    if (opts.rust !== false && existsSync(join(root, "Cargo.toml"))) {
      if (!has("rust-analyzer")) out.notes.push("Rust: rust-analyzer is not installed, so Rust files have no go-to-definition")
      else {
        t0 = performance.now()
        const file = join(tmp, "rust.scip"), err = run(["rust-analyzer", "scip", root, "--output", file], root, timeout)
        if (err || !existsSync(file)) out.notes.push(`Rust: rust-analyzer scip failed (${err ?? "no output"})`)
        else load(file, root, "rust-analyzer")
      }
    }
    if (opts.typescript !== false) for (const dir of tsProjects(root)) {
      const rel = relative(root, dir) || "."
      if (!has("bunx")) { out.notes.push("TypeScript: bunx is not available, so TypeScript files have no go-to-definition"); break }
      t0 = performance.now()
      const file = join(tmp, `ts-${out.tools.length}-${rel.replace(/\W+/g, "_")}.scip`)
      const scipTs = (project?: string) => run(["bunx", "--bun", "@sourcegraph/scip-typescript", "index", "--cwd", dir, "--output", file, ...(project ? [project] : [])], dir, timeout)
      let err = scipTs()
      // a tsconfig that extends a generated one (SvelteKit's .svelte-kit/tsconfig.json) indexes nothing in a
      // fresh checkout; retry with a plain config written outside the tree, which never touches the worktree
      if (err || !existsSync(file)) err = scipTs(fallbackTsconfig(dir, tmp, rel))
      if (err || !existsSync(file)) out.notes.push(`TypeScript in ${rel}: scip-typescript failed (${err ?? "no output"})`)
      else load(file, dir, `scip-typescript ${rel}`)
    }
  } finally { rmSync(tmp, { recursive: true, force: true }) }
  return out
}

/** Indexes `repoDir` and returns the cross-reference for `files`. Never throws for a missing or failing indexer. */
export function indexRepo(repoDir: string, opts: IndexOptions): Xref {
  const { tools, notes, indexes } = buildIndexes(repoDir, opts)
  return { tools, notes, ...xrefOf(indexes, opts.files, 50, !!opts.rest), ...(opts.symbols ? { symbols: symbolTable(indexes) } : {}) }
}

if (import.meta.main) {
  const argv = process.argv.slice(2), at = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined }
  const repo = argv[0]
  if (!repo || !statSync(repo, { throwIfNoEntry: false })?.isDirectory()) { console.error("usage: bun Scip.ts <repoDir> [--files a,b] [--out xref.json]"); process.exit(64) }
  const x = indexRepo(repo, { files: (at("--files") ?? "").split(",").filter(Boolean) })
  if (at("--out")) writeFileSync(at("--out")!, JSON.stringify(x))
  console.log(JSON.stringify({ tools: x.tools, notes: x.notes, symbols: x.syms.length, files: Object.keys(x.occ).length, occurrences: Object.values(x.occ).reduce((n, l) => n + l.length, 0) }, null, 2))
}
