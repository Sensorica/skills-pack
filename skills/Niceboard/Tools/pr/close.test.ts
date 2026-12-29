// pm#101 on the PR board: a comment started by mistake closes with ×, Cancel or Esc; written words come back when the
// same line is opened again, an empty box leaves no comment behind.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR } from "./PR.ts"

const dir = mkdtempSync(join(tmpdir(), "prclose-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const lines = ["fn a() {", "  1", "}"]
writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({ forge: "github", repo: "o/r", number: 7, title: "T", url: "https://github.com/o/r/pull/7", author: "a", draft: false, base: "main", head: "f", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z", commits: [], checks: [], tree: ["a.rs"], gatheredAt: "2026-10-26T00:00:00Z", files: [{ path: "a.rs", status: "added", additions: 3, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) }] }))
const html = buildPR("---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# T\n", { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)
const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "eval", "globalThis"])
// kept: a page that keeps its state, seeded with a previous page's storage, which is what a reload is
function open(kept?: Record<string, string>) {
  const w = new Window({ url: kept ? "http://localhost/pr7.html" : "http://localhost/pr7.html?ephemeral", width: 1400, height: 900 }) as any
  if (kept) for (const [k, v] of Object.entries(kept)) w.localStorage.setItem(k, v)
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  $('#side [data-open="file:a.rs"]').click()
  const no = (n: number) => $(`#view td.no.R[data-line="${n}"]`)
  const pick = (n: number) => { no(n).dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, button: 0 })); no(n).dispatchEvent(new w.MouseEvent("mouseup", { bubbles: true, button: 0 })) }
  const box = () => $('[data-ctext="a.rs#R2"]')
  const storage = () => Object.fromEntries(Array.from({ length: w.localStorage.length }, (_, i) => w.localStorage.key(i)).map((k: string) => [k, w.localStorage.getItem(k)]))
  const write = (v: string) => { box().value = v; box().dispatchEvent(new w.Event("input", { bubbles: true })) }
  return { w, $, no, pick, box, storage, write }
}

describe("a PR comment started by mistake closes (pm#101)", () => {
  test("typed, then Esc: the box closes, and opening the same line again brings the words back", () => {
    const t = open()
    t.pick(2)
    t.box().value = "half a thought"
    t.box().dispatchEvent(new t.w.Event("input", { bubbles: true }))
    t.box().dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(t.box()).toBeNull()
    expect(t.w.brainstormItems()).toEqual([])
    expect(t.w.document.activeElement).toBe(t.no(2))
    t.pick(2)
    expect(t.box().value).toBe("half a thought")
  })
  test("empty, then ×: the box closes and no comment is left", () => {
    const t = open()
    t.pick(2)
    t.$('[data-c="a.rs#R2"] [data-cclose]').click()
    expect(t.box()).toBeNull()
    t.pick(2)
    expect(t.box().value).toBe("")
  })
  test("Cancel closes like ×, and delete still discards written words for good", () => {
    const t = open()
    t.pick(2)
    t.box().value = "gone"
    t.box().dispatchEvent(new t.w.Event("input", { bubbles: true }))
    t.$('[data-c="a.rs#R2"] [data-cdel]').click()
    t.pick(2)
    expect(t.box().value).toBe("")
  })
  test("a draft closed with Esc is kept across a reload, and comes back on its line", () => {
    const t = open({})
    t.pick(2)
    t.write("still thinking")
    t.box().dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(t.box()).toBeNull()
    const kept = t.storage()
    expect(JSON.stringify(kept)).toContain("still thinking")
    const again = open(kept)
    again.pick(2)
    expect(again.box().value).toBe("still thinking")
  })
  test("a sent comment reopened with ✎ and closed stays sent, after a reload too", () => {
    const t = open({})
    t.pick(2)
    t.write("ship it")
    t.$('[data-c="a.rs#R2"] [data-intent]').click()
    t.$('[data-c="a.rs#R2"] [data-creopen]').click()
    expect(t.box()).not.toBeNull()
    t.box().dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(t.$('[data-c="a.rs#R2"]').textContent).toContain("ship it")
    const again = open(t.storage())
    expect(again.$('[data-c="a.rs#R2"]').textContent).toContain("ship it")
  })
  test("a comment sent with the bar's Send (Live's take) reopened with ✎ and closed with × stays, after a reload too", () => {
    const t = open({})
    t.pick(2)
    t.write("via the bar")
    t.w.brainstormTake(t.w.brainstormItems())
    expect(t.box()).toBeNull()
    t.$('[data-c="a.rs#R2"] [data-creopen]').click()
    expect(t.box()).not.toBeNull()
    t.$('[data-c="a.rs#R2"] [data-cclose]').click()
    expect(t.$('[data-c="a.rs#R2"]').textContent).toContain("via the bar")
    const again = open(t.storage())
    expect(again.$('[data-c="a.rs#R2"]').textContent).toContain("via the bar")
  })
})

describe("the keyboard in a PR comment box (#264 B)", () => {
  const key = (t: any, o: any) => t.box().dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...o }))
  const heading = (t: any) => (t.w.brainstormAnswers().match(/^## (.*)$/m) || [])[1]
  test("Ctrl+Shift+Enter is left to the page: a typed comment stays a plain line comment", () => {
    const t = open()
    t.pick(2); t.write("hello")
    key(t, { ctrlKey: true, shiftKey: true })
    expect(heading(t)).toBe("Line comments")
  })
  test("Ctrl+Enter on a typed comment sends it as a line comment, never as an intent", () => {
    const t = open()
    t.pick(2); t.write("plain")
    key(t, { ctrlKey: true })
    expect(heading(t)).toBe("Line comments")
    expect(t.w.brainstormItems().map((i: any) => i.key)).toEqual(["t:a.rs#R2:draft"])
  })
  test("Ctrl+Enter keeps a sent comment's intent, and does nothing while the box holds what was sent", () => {
    const t = open()
    t.pick(2); t.write("q?")
    t.$('[data-c="a.rs#R2"] [data-intent="discuss"]').click()
    t.w.brainstormTake(t.w.brainstormItems())
    t.$('[data-c="a.rs#R2"] [data-creopen]').click()
    key(t, { ctrlKey: true })
    expect(t.w.brainstormItems()).toEqual([])
    expect(t.box()).not.toBeNull()
    t.write("q2?"); key(t, { ctrlKey: true })
    expect(heading(t)).toBe("Discuss with me before the review")
    expect(t.w.brainstormAnswers()).toContain(": q2?")
  })
})

describe("the copy shortcut on the PR board", () => {
  test("Ctrl+Shift+Enter and Cmd+Shift+Enter both copy my answers when no session listens", () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      const t = open()
      const copied: string[] = []
      Object.defineProperty(t.w.navigator, "clipboard", { value: { writeText: (x: string) => { copied.push(x); return Promise.resolve() } }, configurable: true })
      t.pick(2); t.write("a line comment")
      const ev = new t.w.KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true, ...mod })
      t.w.document.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
      expect(copied).toHaveLength(1)
      expect(copied[0]).toContain("a line comment")
    }
  })
})

