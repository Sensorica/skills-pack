import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { indexRepo, readScip, shortName, xrefOf } from "./Scip.ts"

// a protobuf writer just big enough to build SCIP fixtures by hand
const varint = (n: number) => { const o: number[] = []; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; o.push(b) } while (n); return o }
const bytes = (no: number, b: number[]) => [...varint(no * 8 + 2), ...varint(b.length), ...b]
const str = (no: number, s: string) => bytes(no, [...new TextEncoder().encode(s)])
const int = (no: number, n: number) => [...varint(no * 8), ...varint(n)]
const occ = (range: number[], symbol: string, roles = 0) => bytes(2, [...bytes(1, range.flatMap(varint)), ...str(2, symbol), ...(roles ? int(3, roles) : [])])
const doc = (path: string, occs: number[][], names: [string, string][] = []) => bytes(2, [...str(1, path), ...occs.flat(), ...names.flatMap(([s, n]) => bytes(3, [...str(1, s), ...str(6, n)]))])
const index = (root: string, docs: number[][]) => new Uint8Array([...bytes(1, str(3, root)), ...docs.flat()])

const HELPER = "scip-typescript npm ui 1.0 src/`lib.ts`/helper()."
const fixture = index("file:///repo/ui", [
  doc("src/lib.ts", [occ([0, 16, 22], HELPER, 1), occ([2, 2, 8], HELPER), occ([0, 0, 9, 1], "scip-typescript npm ui 1.0 src/`lib.ts`/", 1)], [[HELPER, "helper"]]),
  doc("src/a.ts", [occ([4, 9, 15], HELPER), occ([5, 6, 7], "local 0", 1), occ([6, 2, 3], "local 0")]),
  doc("src/b.ts", [occ([1, 0, 6], HELPER), occ([3, 6, 7], "local 0", 1)]),
])

describe("readScip", () => {
  test("reads the project root, documents, packed ranges, roles and display names", () => {
    const x = readScip(fixture)
    expect(x.root).toBe("file:///repo/ui")
    expect(x.documents.map((d) => d.path)).toEqual(["src/lib.ts", "src/a.ts", "src/b.ts"])
    expect(x.documents[0]!.occurrences[0]).toEqual({ range: [0, 16, 22], symbol: HELPER, roles: 1 })
    expect(x.documents[0]!.occurrences[2]!.range).toEqual([0, 0, 9, 1])
    expect(x.documents[0]!.names[HELPER]).toBe("helper")
  })
})

describe("xrefOf", () => {
  const x = xrefOf([{ index: readScip(fixture), prefix: "ui" }], ["ui/src/a.ts", "ui/src/lib.ts"])
  const at = (path: string, line: number, col: number) => { const o = x.occ[path]!.find((o) => o[0] === line && o[1] <= col && col < o[2]); return o && x.syms[o[3]] }
  test("a name in a changed file finds its definition and every reference, with repo-relative paths and 1-based lines", () => {
    expect(at("ui/src/a.ts", 5, 10)).toEqual({ name: "helper", def: ["ui/src/lib.ts", 1], refs: [["ui/src/lib.ts", 3], ["ui/src/a.ts", 5], ["ui/src/b.ts", 2]] })
  })
  test("a local symbol stays in its own file", () => {
    expect(at("ui/src/a.ts", 7, 2)!.def).toEqual(["ui/src/a.ts", 6])
    expect(at("ui/src/a.ts", 7, 2)!.refs).toEqual([["ui/src/a.ts", 7]])
  })
  test("only the files asked for carry occurrences, and a span over several lines is never clickable", () => {
    expect(Object.keys(x.occ).sort()).toEqual(["ui/src/a.ts", "ui/src/lib.ts"])
    expect(x.occ["ui/src/lib.ts"]!.some((o) => o[0] === 1 && o[1] === 0)).toBe(false)
  })
  test("references past the cap are counted, not listed", () => {
    const capped = xrefOf([{ index: readScip(fixture), prefix: "ui" }], ["ui/src/a.ts"], 1)
    const s = capped.syms.find((s) => s.name === "helper")!
    expect(s.refs.length).toBe(1)
    expect(s.more).toBe(2)
  })
  test("with rest, every other file is folded on its own, with its own symbol table", () => {
    const r = xrefOf([{ index: readScip(fixture), prefix: "ui" }], ["ui/src/a.ts"], 50, true)
    expect(Object.keys(r.occ)).toEqual(["ui/src/a.ts"])
    expect(Object.keys(r.rest!).sort()).toEqual(["ui/src/b.ts", "ui/src/lib.ts"])
    const b = r.rest!["ui/src/b.ts"]!
    expect(b.occ["ui/src/b.ts"]!.map((o) => b.syms[o[3]]!.name)).toEqual(["helper", "local 0"])
    expect(b.syms[0]!.def).toEqual(["ui/src/lib.ts", 1])
    expect(xrefOf([{ index: readScip(fixture), prefix: "ui" }], ["ui/src/a.ts"]).rest).toBeUndefined()
  })
  test("a symbol without display name reads as its last descriptor", () => {
    expect(shortName("rust-analyzer cargo app 0.1.0 zomes/messaging/send_message().")).toBe("send_message")
    expect(shortName("scip-typescript npm ui 1.0 src/`store.ts`/Store#load().")).toBe("load")
  })
})

describe("indexRepo degrades instead of failing", () => {
  test("a repo with no indexer installed returns notes and an empty index, and never throws", () => {
    const dir = mkdtempSync(join(tmpdir(), "scip-test-"))
    writeFileSync(join(dir, "Cargo.toml"), "[package]\nname = \"x\"\n")
    mkdirSync(join(dir, "ui")); writeFileSync(join(dir, "ui", "tsconfig.json"), "{}")
    const path = process.env.PATH
    process.env.PATH = join(dir, "no-bin")
    try {
      const x = indexRepo(dir, { files: ["src/lib.rs"] })
      expect(x.tools).toEqual([])
      expect(x.syms).toEqual([])
      expect(x.notes.some((n) => n.startsWith("Rust: rust-analyzer is not installed"))).toBe(true)
      expect(x.notes.some((n) => n.startsWith("TypeScript: bunx is not available"))).toBe(true)
    } finally { process.env.PATH = path; rmSync(dir, { recursive: true, force: true }) }
  })
  test("a repo in no indexed language returns nothing, quietly", () => {
    const dir = mkdtempSync(join(tmpdir(), "scip-test-"))
    try { expect(indexRepo(dir, { files: [] })).toEqual({ tools: [], notes: [], syms: [], occ: {} }) } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
