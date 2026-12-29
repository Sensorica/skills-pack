// Search in the shared editor (pm#107): Ctrl+F or / finds in the open file, Ctrl+Shift+F across every file of the
// board, Ctrl+P opens a file by a fuzzy name. The board takes those keys only while the reader is in the IDE; anywhere
// else the browser keeps its own Ctrl+F and Ctrl+P.
import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildInterfaces } from "../interfaces/Interfaces.ts"
import { buildPR } from "../pr/PR.ts"
import { highlightLines } from "./highlight.ts"

const made: string[] = []
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })))
const temp = (p: string) => { const d = mkdtempSync(join(tmpdir(), p)); made.push(d); return d }
const REPO = temp("search-repo-")
Bun.spawnSync(["git", "init", "-q", REPO])
cpSync(join(import.meta.dir, "../interfaces/fixtures"), join(REPO, "fixtures"), { recursive: true })
const FIX = join(REPO, "fixtures/human.md")
const RAW = "ui/src/lib/server/raw.ts", ENF = "ui/src/lib/server/enforce.ts", YAML = "ui/policy.yaml"

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "eval", "globalThis"])
function load(html: string, url: string) {
  const w = new Window({ url, width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const $$ = (s: string) => Array.from(w.document.querySelectorAll(s)) as any[]
  // a press: returns whether the board took it (preventDefault), which is what leaves the browser its own keys
  const key = (el: any, k: string, mods: { ctrl?: boolean; shift?: boolean } = {}) => {
    const e = new w.KeyboardEvent("keydown", { key: k, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, bubbles: true, cancelable: true })
    el.dispatchEvent(e); return e.defaultPrevented
  }
  const into = (el: any) => el.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }))
  const type = (el: any, v: string) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })) }
  return { w, $, $$, key, into, type }
}
function iface() {
  const t = load(buildInterfaces(readFileSync(FIX, "utf8"), { out: join(temp("search-out-"), "s.html"), source: "human.md", sourcePath: FIX, drawer: false }), "http://localhost/s.html?ephemeral")
  const openFile = (p: string) => t.$(`#side [data-open="${p}"]`).click()
  return { ...t, openFile }
}

describe("the board takes the search keys only inside the IDE", () => {
  test("before the reader has been in the IDE, Ctrl+F and Ctrl+P stay the browser's", () => {
    const t = iface()
    t.into(t.$("nav.bar"))
    expect(t.key(t.w.document.body, "f", { ctrl: true })).toBe(false)
    expect(t.key(t.w.document.body, "p", { ctrl: true })).toBe(false)
    expect(t.$(".nb-find").hidden).toBe(true)
  })
  test("/ typed in a comment box is a slash, not a search", () => {
    const t = iface()
    t.openFile(RAW)
    t.$("#view .fh [data-file-comment]").click()
    const box = t.$("#view .fcomm textarea")
    t.into(box)
    expect(t.key(box, "/")).toBe(false)
    expect(t.$(".nb-find").hidden).toBe(true)
  })
})

describe("Ctrl+F finds in the open file", () => {
  test("highlights every hit, counts n of m, Enter and Shift+Enter walk them, Esc clears", () => {
    const t = iface()
    t.openFile(YAML)
    t.into(t.$("#view"))
    expect(t.key(t.$("#view"), "f", { ctrl: true })).toBe(true)
    const q = t.$(".nb-find .nb-find-q")
    expect(t.$(".nb-find").hidden).toBe(false)
    expect(t.w.document.activeElement).toBe(q)
    t.type(q, "operator")
    const hits = t.$$("#view mark.nb-hit")
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(t.$(".nb-find-n").textContent).toBe(`1 of ${hits.length}`)
    expect(hits[0].classList.contains("on")).toBe(true)
    t.key(q, "Enter")
    expect(t.$(".nb-find-n").textContent).toBe(`2 of ${hits.length}`)
    expect(t.$$("#view mark.nb-hit")[1].classList.contains("on")).toBe(true)
    t.key(q, "Enter", { shift: true })
    expect(t.$(".nb-find-n").textContent).toBe(`1 of ${hits.length}`)
    t.key(q, "Enter", { shift: true })
    expect(t.$(".nb-find-n").textContent).toBe(`${hits.length} of ${hits.length}`)
    t.key(q, "Escape")
    expect(t.$(".nb-find").hidden).toBe(true)
    expect(t.$$("#view mark.nb-hit").length).toBe(0)
    expect(t.$("#view").textContent).toContain("operator")
  })
  test("a hit that spans highlighted tokens is found, and walking to a hit in folded code opens it", () => {
    const t = iface()
    t.openFile(ENF)
    expect(t.$(".codebox").open).toBe(false)
    t.into(t.$("#view"))
    t.key(t.$("#view"), "/")
    t.type(t.$(".nb-find-q"), "function enforce(")
    expect(t.$$("#view mark.nb-hit").length).toBeGreaterThanOrEqual(2)
    expect(t.$(".nb-find-n").textContent).toMatch(/^1 of /)
    expect(t.$(".codebox").open).toBe(true)
  })
  test("when the board redraws the file (a verdict click), the hits are marked again", async () => {
    const t = iface()
    t.openFile(YAML)
    t.into(t.$("#view"))
    t.key(t.$("#view"), "f", { ctrl: true })
    t.type(t.$(".nb-find-q"), "operator")
    const n = t.$$("#view mark.nb-hit").length
    t.$('#view [data-verdict="accept"]').click()
    await new Promise((r) => setTimeout(r, 0))
    expect(t.$$("#view mark.nb-hit").length).toBe(n)
    expect(t.$(".nb-find-n").textContent).toMatch(/^1 of /)
  })
  test("with Caps Lock on, Ctrl+F still finds and Ctrl+P still opens a file", () => {
    const t = iface()
    t.openFile(RAW)
    t.into(t.$("#view"))
    expect(t.key(t.$("#view"), "F", { ctrl: true })).toBe(true)
    expect(t.$(".nb-find").hidden).toBe(false)
    expect(t.$(".nb-pal").hidden).toBe(true)
    t.key(t.$(".nb-find-q"), "Escape")
    expect(t.key(t.$("#view"), "P", { ctrl: true })).toBe(true)
    expect(t.$(".nb-pal").classList.contains("files")).toBe(true)
  })
  test("no hit says so", () => {
    const t = iface()
    t.openFile(RAW)
    t.into(t.$("#view"))
    t.key(t.$("#view"), "f", { ctrl: true })
    t.type(t.$(".nb-find-q"), "nowhere-at-all")
    expect(t.$(".nb-find-n").textContent).toBe("no match")
  })
})

describe("Ctrl+Shift+F searches every file", () => {
  test("results grouped by file across code, human views and comments; a click opens the file on the line", () => {
    const t = iface()
    t.openFile(RAW)
    t.into(t.$("#view"))
    expect(t.key(t.$("#view"), "F", { ctrl: true, shift: true })).toBe(true)
    const q = t.$(".nb-pal .nb-pal-q")
    expect(t.$(".nb-pal").hidden).toBe(false)
    t.type(q, "refuses")
    const groups = t.$$(".nb-pal-g").map((g: any) => g.dataset.path)
    expect(groups).toContain(ENF)
    expect(t.$$(`.nb-pal-r[data-path="${ENF}"]`).some((r: any) => r.dataset.kind === "human")).toBe(true)
    t.type(q, "null")
    const row = t.$$(`.nb-pal-r[data-path="${ENF}"]`).find((r: any) => r.dataset.kind === "code")
    expect(row.dataset.line).toBe("1")
    row.click()
    expect(t.$(".nb-pal").hidden).toBe(true)
    expect(t.$("#pos").textContent).toBe(ENF)
    expect(t.$(".codebox").open).toBe(true)
    expect(t.$("#r-R1").classList.contains("flash")).toBe(true)
  })
  test("case and whole-word toggles narrow the hits", () => {
    const t = iface()
    t.openFile(RAW)
    t.into(t.$("#view"))
    t.key(t.$("#view"), "F", { ctrl: true, shift: true })
    const q = t.$(".nb-pal-q"), rows = () => t.$$(".nb-pal-r").length
    t.type(q, "Raw")
    const loose = rows()
    expect(loose).toBeGreaterThan(0)
    t.$('.nb-pal [data-opt="case"]').click()
    expect(t.$('.nb-pal [data-opt="case"]').getAttribute("aria-pressed")).toBe("true")
    expect(rows()).toBeLessThan(loose)
    t.$('.nb-pal [data-opt="case"]').click()
    t.type(q, "rout")
    const partial = rows()
    expect(partial).toBeGreaterThan(0)
    t.$('.nb-pal [data-opt="word"]').click()
    expect(rows()).toBe(0)
  })
})

describe("Ctrl+P opens a file by a fuzzy name", () => {
  test("the best match leads, arrows move, Enter opens", () => {
    const t = iface()
    t.openFile(RAW)
    t.into(t.$("#side"))
    expect(t.key(t.$("#side"), "p", { ctrl: true })).toBe(true)
    const q = t.$(".nb-pal-q")
    t.type(q, "enfts")
    const first = t.$(".nb-pal-r")
    expect(first.dataset.path).toBe(ENF)
    expect(first.classList.contains("on")).toBe(true)
    // ranked, not listed: raw.ts leads for "rts" (its base name starts with the r), though enforce.ts comes first
    t.type(q, "rts")
    expect(t.$$(".nb-pal-r").map((r: any) => r.dataset.path)).toEqual([RAW, ENF])
    t.type(q, "pol")
    expect(t.$$(".nb-pal-r").map((r: any) => r.dataset.path).slice(0, 2).sort()).toEqual(["ui/policy.schema.json", YAML].sort())
    t.key(q, "ArrowDown")
    const second = t.$$(".nb-pal-r")[1]
    expect(second.classList.contains("on")).toBe(true)
    t.key(q, "Enter")
    expect(t.$(".nb-pal").hidden).toBe(true)
    expect(t.$("#pos").textContent).toBe(second.dataset.path)
  })
  test("Esc closes the palette and gives the focus back", () => {
    const t = iface()
    const row = t.$(`#side [data-open="${RAW}"]`)
    row.focus(); t.into(row)
    t.key(row, "p", { ctrl: true })
    t.key(t.$(".nb-pal-q"), "Escape")
    expect(t.$(".nb-pal").hidden).toBe(true)
    expect(t.w.document.activeElement).toBe(row)
  })
})

describe("the PR board shares the same search", () => {
  const dir = temp("search-pr-")
  const a = ["fn relay(x: u32) -> u32 {", "    let y = x + 1;", "    y * 2", "}"], b = ["let peer = 1 < 2;"]
  // the lines as Gather writes them: highlighted HTML, so a search must read their text, not their tags or entities
  const hl = (lines: string[], path: string) => highlightLines(lines.join("\n"), path)
  writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({ forge: "github", repo: "o/r", number: 7, title: "T", url: "https://github.com/o/r/pull/7", author: "a", draft: false, base: "main", head: "f", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z", commits: [], checks: [], tree: ["src/relay.rs", "src/net/peer.rs"], gatheredAt: "2026-10-26T00:00:00Z",
    files: [{ path: "src/relay.rs", status: "added", additions: 4, deletions: 0, old: null, new: hl(a, "src/relay.rs"), rows: a.map((_, i) => ["a", 0, i + 1]) }, { path: "src/net/peer.rs", status: "added", additions: 1, deletions: 0, old: null, new: hl(b, "src/net/peer.rs"), rows: [["a", 0, 1]] }] }))
  const html = buildPR("---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# T\n", { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)
  test("Ctrl+F finds in the open diff, Ctrl+Shift+F jumps to a line of another file, Ctrl+P opens one", () => {
    const t = load(html, "http://localhost/pr7.html?ephemeral")
    t.$('#side [data-open="file:src/relay.rs"]').click()
    t.into(t.$("#view"))
    t.key(t.$("#view"), "f", { ctrl: true })
    t.type(t.$(".nb-find-q"), "y")
    expect(t.$$("#view mark.nb-hit").length).toBeGreaterThanOrEqual(3)
    t.key(t.$(".nb-find-q"), "Escape")
    t.key(t.$("#view"), "F", { ctrl: true, shift: true })
    t.type(t.$(".nb-pal-q"), "peer")
    const row = t.$('.nb-pal-r[data-path="src/net/peer.rs"]')
    expect(row.dataset.line).toBe("1")
    // the highlighter's markup is never searched: no tag, class or entity of it matches, and a < in the code does
    t.type(t.$(".nb-pal-q"), "span")
    expect(t.$$(".nb-pal-r").length).toBe(0)
    t.type(t.$(".nb-pal-q"), "&lt;")
    expect(t.$$(".nb-pal-r").length).toBe(0)
    t.type(t.$(".nb-pal-q"), "1 < 2")
    expect(t.$('.nb-pal-r[data-path="src/net/peer.rs"]')?.dataset.line).toBe("1")
    t.type(t.$(".nb-pal-q"), "peer")
    t.$('.nb-pal-r[data-path="src/net/peer.rs"]').click()
    expect(t.$("#view").textContent).toContain("let peer = 1 < 2;")
    t.into(t.$("#view"))
    t.key(t.$("#view"), "p", { ctrl: true })
    t.type(t.$(".nb-pal-q"), "rel")
    t.key(t.$(".nb-pal-q"), "Enter")
    expect(t.$("#view").textContent).toContain("fn relay")
  })
})
