import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { hoverOf, indexRepo, nameOf, readScip, shortName, symbolTable, xrefOf } from "./Scip.ts"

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
    expect(shortName("scip-typescript npm vf 1.0 `index.ts`/typeLiteral4:cell.")).toBe("cell")
  })
})

// SymbolInformation { symbol = 1, documentation = 3 (repeated), kind = 5, display_name = 6, signature_documentation = 7 { text = 5 } }
const info = (s: string, o: { docs?: string[]; kind?: number; name?: string; sig?: string }) =>
  bytes(3, [...str(1, s), ...(o.docs ?? []).flatMap((d) => str(3, d)), ...(o.kind ? int(5, o.kind) : []), ...(o.name ? str(6, o.name) : []), ...(o.sig ? bytes(7, str(5, o.sig)) : [])])
const RELAY = "rust-analyzer cargo app 0.1.0 relay()."
const KEY = "scip-typescript npm ui 1.0 `playwright.config.ts`/testDir0:"
const PARAM = "rust-analyzer cargo app 0.1.0 relay().(x)"
const hovered = index("file:///repo", [
  bytes(2, [...str(1, "src/relay.rs"), ...occ([0, 3, 8], RELAY, 1), ...occ([0, 9, 10], PARAM, 1), ...occ([4, 0, 5], RELAY),
    ...info(RELAY, { docs: ["```rust\nfn relay(x: u32) -> u32\n```", "Relays x one step."], kind: 17 })]),
  bytes(2, [...str(1, "playwright.config.ts"), ...occ([11, 2, 9], KEY, 1), ...info(KEY, { docs: ["```ts\n(property) testDir: string\n```"] })]),
])

describe("hover text", () => {
  test("the leading code fence is the signature, the rest the doc comment", () => {
    expect(hoverOf(["```ts\nfunction f(a: number): void\n```", "Does f.", "@param a the a"], "")).toEqual({ sig: "function f(a: number): void", doc: "Does f.\n\n@param a the a" })
  })
  test("a separate signature_documentation wins over the fence, and the fence is still not doc", () => {
    expect(hoverOf(["```rust\nfn old()\n```", "Doc."], "fn relay(x: u32) -> u32")).toEqual({ sig: "fn relay(x: u32) -> u32", doc: "Doc." })
  })
  test("a long doc is cut, so a module doc cannot bloat the page", () => {
    const h = hoverOf(["x".repeat(5000)], "")
    expect(h.doc!.length).toBeLessThanOrEqual(1201)
    expect(h.doc!.endsWith("…")).toBe(true)
  })
  test("readScip keeps signature, doc and kind per symbol, and xrefOf hands them to the board", () => {
    const x = readScip(hovered)
    expect(x.documents[0]!.info[RELAY]).toEqual({ sig: "fn relay(x: u32) -> u32", doc: "Relays x one step.", kind: 17 })
    const sigOnly = readScip(index("file:///r", [bytes(2, [...str(1, "a.rs"), ...info(RELAY, { sig: "fn relay()" })])]))
    expect(sigOnly.documents[0]!.info[RELAY]).toEqual({ sig: "fn relay()" })
    const r = xrefOf([{ index: x, prefix: "" }], ["src/relay.rs"])
    expect(r.syms.find((s) => s.name === "relay")).toMatchObject({ sig: "fn relay(x: u32) -> u32", doc: "Relays x one step.", def: ["src/relay.rs", 1] })
  })
})

describe("locals belong to their file", () => {
  // two files each with a `local 11` of their own, with different names and docs: neither may lend its to the other
  const twoLocals = index("file:///r", [
    bytes(2, [...str(1, "a.rs"), ...occ([0, 4, 10], "local 11", 1), ...info("local 11", { name: "link_a", docs: ["```rust\nlet link_a: u8\n```"] })]),
    bytes(2, [...str(1, "b.rs"), ...occ([0, 4, 10], "local 11", 1), ...info("local 11", { name: "link_b", docs: ["```rust\nlet link_b: u16\n```"] })]),
  ])
  test("a local read in one file keeps that file's name and hover, whichever file was read last", () => {
    const x = xrefOf([{ index: readScip(twoLocals), prefix: "" }], ["a.rs", "b.rs"])
    const at = (path: string) => x.syms[x.occ[path]![0]![3]]!
    expect([at("a.rs").name, at("a.rs").sig]).toEqual(["link_a", "let link_a: u8"])
    expect([at("b.rs").name, at("b.rs").sig]).toEqual(["link_b", "let link_b: u16"])
  })
})

describe("names and the symbol table", () => {
  test("an object-literal key is named from its signature, not its counter-suffixed descriptor", () => {
    expect(nameOf(KEY, undefined, "(property) testDir: string")).toBe("testDir")
    expect(nameOf("scip-typescript npm ui 1.0 `a.ts`/\"decisions--1\"0:", undefined, '(property) "decisions--1": string')).toBe("decisions--1")
    expect(nameOf(KEY)).toBe("testDir0")
    expect(nameOf(RELAY, "shown")).toBe("shown")
    expect(xrefOf([{ index: readScip(hovered), prefix: "" }], ["playwright.config.ts"]).syms[0]!.name).toBe("testDir")
  })
  test("the table lists each global definition once, sorted, without parameters, locals or object-literal keys", () => {
    expect(symbolTable([{ index: readScip(hovered), prefix: "" }])).toEqual([["relay", 17, "src/relay.rs", 1]])
    expect(symbolTable([{ index: readScip(fixture), prefix: "ui" }])).toEqual([["helper", 0, "ui/src/lib.ts", 1]])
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
