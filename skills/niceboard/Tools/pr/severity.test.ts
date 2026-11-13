// The severity picker on a comment box: picking a severity, by mouse or keyboard, never closes or empties the box,
// and an empty box goes only when the focus leaves the whole box.
import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR } from "./PR.ts"

const dir = mkdtempSync(join(tmpdir(), "prsev-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const lines = ["fn relay(x: u32) -> u32 {", "    let y = x + 1;", "    y * 2", "}"]
const data = {
  forge: "github", repo: "o/r", number: 7, title: "Relay", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
  base: "main", head: "feat", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
  commits: [], checks: [], tree: ["src/relay.rs"], gatheredAt: "2026-10-26T00:00:00Z",
  files: [{ path: "src/relay.rs", status: "added", additions: 4, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) }],
}
writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
const html = buildPR("---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# Relay\n", { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "Promise", "Symbol", "Map", "Set", "WeakMap", "WeakSet", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "BigInt", "Intl", "ArrayBuffer", "Uint8Array", "eval", "globalThis"])
function open() {
  const w = new Window({ url: "http://localhost/pr7.html?ephemeral", width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.localStorage.setItem("prboard:prefs", JSON.stringify({ mode: "split" }))
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const mouse = (el: any, type: string) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, button: 0 }))
  $('#side [data-open="file:src/relay.rs"]').click()
  const no = $('#view td.no.R[data-line="2"]')
  mouse(no, "mousedown"); mouse(no, "mouseup")
  return { w, $, mouse }
}
const A = "src/relay.rs#R2"
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const key = (w: any, el: any, k: string) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true }))

test("moving focus from an empty comment to its severity control keeps the box", async () => {
  const t = open()
  t.$(`[data-ctext="${A}"]`).focus()
  t.$(`[data-c="${A}"] [data-sev]`).focus()
  await wait(250)
  expect(t.$(`[data-ctext="${A}"]`)).toBeTruthy()
})

test("a severity picked with the mouse is set, and the box stays with its text and the focus back in it", async () => {
  const t = open()
  const ta = t.$(`[data-ctext="${A}"]`)
  ta.focus(); ta.value = "half a thought"; ta.dispatchEvent(new t.w.Event("input", { bubbles: true }))
  t.$(`[data-c="${A}"] [data-sev]`).click()
  const opt = t.$(`[data-c="${A}"] [data-sev-pick="high"]`)
  expect(opt).toBeTruthy()
  opt.click()
  await wait(250)
  expect(t.$(`[data-ctext="${A}"]`).value).toBe("half a thought")
  expect(t.$(`[data-c="${A}"] [data-sev]`).textContent).toContain("high")
  expect(t.w.document.activeElement).toBe(t.$(`[data-ctext="${A}"]`))
})

test("a severity picked with the keyboard is set without closing an empty box", async () => {
  const t = open()
  t.$(`[data-ctext="${A}"]`).focus()
  const b = t.$(`[data-c="${A}"] [data-sev]`)
  b.focus(); key(t.w, b, "Enter")
  const first = t.w.document.activeElement
  expect(first.dataset.sevPick).toBeTruthy()
  key(t.w, first, "ArrowDown")
  const second = t.w.document.activeElement
  expect(second).not.toBe(first)
  key(t.w, second, "Enter")
  await wait(250)
  expect(t.$(`[data-ctext="${A}"]`)).toBeTruthy()
  expect(t.$(`[data-c="${A}"] [data-sev]`).textContent).toContain(second.dataset.sevPick)
})

test("Escape closes the picker, not the comment", async () => {
  const t = open()
  t.$(`[data-ctext="${A}"]`).focus()
  const b = t.$(`[data-c="${A}"] [data-sev]`)
  b.click()
  key(t.w, t.$(`[data-c="${A}"] [data-sev-pick]`), "Escape")
  await wait(250)
  expect(t.$(`[data-c="${A}"] [data-sev-pick]`)).toBeNull()
  expect(t.$(`[data-ctext="${A}"]`)).toBeTruthy()
})

test("an empty box still goes when focus leaves the whole box", async () => {
  const t = open()
  t.$(`[data-ctext="${A}"]`).focus()
  t.$(`#side [data-open="file:src/relay.rs"]`).focus()
  await wait(250)
  expect(t.$(`[data-ctext="${A}"]`)).toBeNull()
})

test("an empty box goes when focus leaves it from the picker, not only from the textarea", async () => {
  const t = open()
  t.$(`[data-ctext="${A}"]`).focus()
  t.$(`[data-c="${A}"] [data-sev]`).click()
  t.$(`[data-c="${A}"] [data-sev-pick]`).focus()
  await wait(250)
  expect(!!t.$(`[data-ctext="${A}"]`)).toBe(true)
  t.$(`[data-c="${A}"] [data-sev-pick]`).focus()
  t.$(`#side [data-open="file:src/relay.rs"]`).focus()
  await wait(250)
  expect(!!t.$(`[data-ctext="${A}"]`)).toBe(false)
})

test("a letter typed in the open list is not a board shortcut", async () => {
  const t = open()
  t.$(`[data-ctext="${A}"]`).focus()
  t.$(`[data-c="${A}"] [data-sev]`).click()
  const o = t.$(`[data-c="${A}"] [data-sev-pick]`)
  for (const k of ["o", "n", "p", "f", "s"]) key(t.w, t.w.document.activeElement.closest(".sev-pop") ? t.w.document.activeElement : o, k)
  await wait(50)
  expect(!!t.$(`[data-ctext="${A}"]`)).toBe(true)
  expect(!!t.$(`[data-c="${A}"] .sev-pop`)).toBe(true)
})

test("an empty box dropped elsewhere leaves another box's open list and its focus alone", async () => {
  const t = open()
  t.$(`[data-ctext="${A}"]`).focus()
  const no3 = t.$('#view td.no.R[data-line="3"]')
  t.mouse(no3, "mousedown"); t.mouse(no3, "mouseup")
  const B = "src/relay.rs#R3"
  expect(!!t.$(`[data-ctext="${A}"]`)).toBe(true)
  t.$(`[data-ctext="${A}"]`).focus()
  t.$(`[data-c="${B}"] [data-sev]`).click()
  t.$(`[data-c="${B}"] [data-sev-pick]`).focus()
  await wait(250)
  expect(!!t.$(`[data-c="${B}"] .sev-pop`)).toBe(true)
  expect(!!t.w.document.activeElement.closest(".sev-pop")).toBe(true)
})

test("the caret stays where it was after a pick", async () => {
  const t = open()
  const ta = t.$(`[data-ctext="${A}"]`)
  ta.focus(); ta.value = "abcdef"; ta.dispatchEvent(new t.w.Event("input", { bubbles: true })); ta.setSelectionRange(3, 3)
  t.$(`[data-c="${A}"] [data-sev]`).click()
  t.$(`[data-c="${A}"] [data-sev-pick="low"]`).click()
  const back = t.$(`[data-ctext="${A}"]`)
  expect([back.selectionStart, back.selectionEnd]).toEqual([3, 3])
})
