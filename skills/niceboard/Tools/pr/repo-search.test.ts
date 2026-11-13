// Search over the whole repository on the PR board: Ctrl+P finds any file of the repo tree, Ctrl+Shift+F asks the live
// server's /live/grep for the files the PR did not change and adds them after the changed files' own hits.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR } from "./PR.ts"

const dir = mkdtempSync(join(tmpdir(), "prsearch-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const lines = ["fn relay(x: u32) -> u32 {", "    x + 1", "}"]
const data = {
  forge: "github", repo: "o/r", number: 7, title: "Relay", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
  base: "main", head: "feat", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
  commits: [], checks: [], gatheredAt: "2026-10-26T00:00:00Z",
  tree: ["src/relay.rs", "docs/guide.md", "docs/relay-notes.md", "README.md"],
  files: [{ path: "src/relay.rs", status: "added", additions: 3, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) }],
}
writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
const html = buildPR("---\ntemplate: pr\ndata: pr7.pr.json\ncode: pr7.code\n---\n\n# Relay\n", { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "Promise", "Symbol", "Map", "Set", "WeakMap", "WeakSet", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "BigInt", "Intl", "ArrayBuffer", "Uint8Array", "eval", "globalThis"])
type Grep = { hits: { path: string; line: number; text: string }[]; capped?: boolean; cap?: number }
function open(url = "http://localhost/pr7.html?ephemeral", reply: Grep = { hits: [] }) {
  const w = new Window({ url, width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  const asked: string[] = []
  w.fetch = (u: string) => { asked.push(String(u)); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(reply), text: () => Promise.resolve("") }) }
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const $$ = (s: string) => Array.from(w.document.querySelectorAll(s)) as any[]
  const key = (el: any, k: string, mods: { ctrl?: boolean; shift?: boolean } = {}) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, bubbles: true, cancelable: true }))
  const type = (el: any, v: string) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })) }
  const into = () => $(".ide").dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }))
  const settle = () => new Promise((r) => setTimeout(r, 400))
  return { w, $, $$, key, type, into, settle, asked }
}

describe("Ctrl+P finds any file of the repository", () => {
  test("an unchanged file of the tree is listed by fuzzy name, the changed one is marked, and Enter opens it as a repo tab", () => {
    const t = open()
    t.into(); t.key(t.$("#view"), "p", { ctrl: true })
    t.type(t.$(".nb-pal-q"), "relay")
    const rows = t.$$(".nb-pal-r").map((r: any) => r.dataset.path)
    expect(rows).toContain("docs/relay-notes.md")
    expect(rows[0]).toBe("src/relay.rs")
    expect(t.$('.nb-pal-r[data-path="src/relay.rs"]').textContent).toContain("changed")
    expect(t.$('.nb-pal-r[data-path="docs/relay-notes.md"]').textContent).not.toContain("changed")
    t.type(t.$(".nb-pal-q"), "guide")
    t.key(t.$(".nb-pal-q"), "Enter")
    expect(t.$("#pos").textContent).toBe("docs/guide.md")
    expect(t.w.location.hash).toBe("#r=docs%2Fguide.md")
  })
  test("it works from disk too (file://), where no server answers", () => {
    const t = open("file:///tmp/pr7.html?ephemeral")
    t.into(); t.key(t.$("#view"), "p", { ctrl: true })
    t.type(t.$(".nb-pal-q"), "readme")
    expect(t.$$(".nb-pal-r").map((r: any) => r.dataset.path)).toEqual(["README.md"])
  })
})

describe("Ctrl+Shift+F adds the repository's hits after the changed files'", () => {
  test("changed files first, repo hits after, a repo hit on a changed path dropped, a click opens the file on the line", async () => {
    const t = open(undefined, { hits: [{ path: "docs/guide.md", line: 3, text: "see relay for more" }, { path: "src/relay.rs", line: 1, text: "fn relay(" }], capped: false, cap: 500 })
    t.into(); t.key(t.$("#view"), "F", { ctrl: true, shift: true })
    t.type(t.$(".nb-pal-q"), "relay")
    await t.settle()
    expect(t.asked.length).toBe(1)
    expect(t.asked[0]).toContain("/live/grep?")
    expect(t.asked[0]).toContain("f=pr7.html")
    expect(t.asked[0]).toContain("q=relay")
    expect(t.$$(".nb-pal-g").map((g: any) => g.dataset.path)).toEqual(["src/relay.rs", "docs/guide.md"])
    const row = t.$('.nb-pal-r[data-path="docs/guide.md"]')
    expect(row.dataset.kind).toBe("repo")
    expect(row.dataset.line).toBe("3")
    row.click()
    expect(t.$("#pos").textContent).toBe("docs/guide.md")
    expect(t.w.location.hash).toBe("#r=docs%2Fguide.md:3")
  })
  test("match case and whole word travel to the server, and the cap is stated", async () => {
    const t = open(undefined, { hits: [{ path: "docs/guide.md", line: 1, text: "Relay" }], capped: true, cap: 500 })
    t.into(); t.key(t.$("#view"), "F", { ctrl: true, shift: true })
    t.$('.nb-pal [data-opt="case"]').click(); t.$('.nb-pal [data-opt="word"]').click()
    t.type(t.$(".nb-pal-q"), "Relay")
    await t.settle()
    const last = t.asked[t.asked.length - 1]!
    expect(last).toContain("case=1"); expect(last).toContain("word=1")
    expect(t.$(".nb-pal-foot").textContent).toContain("500")
  })
  test("from disk the panel says repo-wide content search needs the live board and still searches the changed files", async () => {
    const t = open("file:///tmp/pr7.html?ephemeral")
    t.into(); t.key(t.$("#view"), "F", { ctrl: true, shift: true })
    t.type(t.$(".nb-pal-q"), "relay")
    await t.settle()
    expect(t.asked.length).toBe(0)
    expect(t.$(".nb-pal-foot").textContent).toContain("needs the live board")
    expect(t.$$(".nb-pal-g").map((g: any) => g.dataset.path)).toEqual(["src/relay.rs"])
  })
})
