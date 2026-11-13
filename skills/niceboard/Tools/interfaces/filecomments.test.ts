// A whole file can be commented (pm#108): from the file header or from its tree row (a button, or c on the focused
// row), anchored on `f:<path>`, shown at the top of the file, counted on the row, and sent as the path with no line.
import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildInterfaces } from "./Interfaces.ts"

const REPO = mkdtempSync(join(tmpdir(), "iface-fc-repo-")), dir = mkdtempSync(join(tmpdir(), "iface-fc-"))
Bun.spawnSync(["git", "init", "-q", REPO])
cpSync(join(import.meta.dir, "fixtures"), join(REPO, "fixtures"), { recursive: true })
afterAll(() => { rmSync(dir, { recursive: true, force: true }); rmSync(REPO, { recursive: true, force: true }) })
const FIX = join(REPO, "fixtures/human.md")
const RAW = "ui/src/lib/server/raw.ts", ENF = "ui/src/lib/server/enforce.ts"
const ANSWER = '\n```board-threads\n- on: "f:ui/src/lib/server/raw.ts"\n  to: keep it\n  text: The file stays one line on purpose.\n```\n'
const SRC = readFileSync(FIX, "utf8") + ANSWER

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "eval", "globalThis"])
function open() {
  const html = buildInterfaces(SRC, { out: join(dir, "f.html"), source: "human.md", sourcePath: FIX, drawer: false })
  const w = new Window({ url: "http://localhost/f.html?ephemeral", width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const openFile = (p: string) => $(`#side [data-open="${p}"]`).click()
  const mount = (p: string) => $(`#view .thr-mount[data-anchor="f:${p}"]`)
  const write = (p: string, text: string) => {
    const box = mount(p).querySelector("textarea")
    box.value = text; box.dispatchEvent(new w.Event("input", { bubbles: true }))
    mount(p).querySelector('[data-act="discuss"]').click()
  }
  return { w, $, openFile, mount, write }
}

describe("a whole file can be commented (pm#108)", () => {
  test("from the header: the composer opens at the top of the file and Send carries the path with no line", () => {
    const t = open()
    t.openFile(RAW)
    t.$(`#view .fh [data-file-comment]`).click()
    const m = t.mount(RAW)
    expect(m).not.toBeNull()
    // at the top: right under the header, before the code
    expect(m.closest(".fcomm").previousElementSibling.classList.contains("fh")).toBe(true)
    expect(t.w.document.activeElement).toBe(m.querySelector("textarea"))
    t.write(RAW, "keep it as small as it is")
    const out = t.w.brainstormAnswers()
    expect(out).toContain("## Discuss with me")
    expect(out).toContain(`- **\`${RAW}\`**: keep it as small as it is`)
    expect(out).not.toContain(`${RAW}:`)
  })
  test("a file with a human view keeps its file thread at the top, above the human view", () => {
    const t = open()
    t.openFile(ENF)
    t.$(`#view .fh [data-file-comment]`).click()
    const m = t.mount(ENF)
    expect(m.closest(".human")).toBeNull()
    expect(m.closest(".fcomm").nextElementSibling.classList.contains("human")).toBe(true)
  })
  test("from the tree row: its button opens that file and its composer, and the row counts the thread", () => {
    const t = open()
    t.openFile(ENF)
    t.$(`#side [data-file-comment="${RAW}"]`).click()
    expect(t.$("#pos").textContent).toBe(RAW)
    expect(t.mount(RAW).querySelector("textarea")).not.toBeNull()
    t.write(RAW, "one note on the file")
    expect(t.$(`#side [data-open="${RAW}"] .badge.me`).textContent).toBe("1")
  })
  test("c on a focused tree row opens the file's composer", () => {
    const t = open()
    const row = t.$(`#side [data-open="${RAW}"]`)
    row.focus()
    row.dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "c", bubbles: true }))
    expect(t.$("#pos").textContent).toBe(RAW)
    expect(t.mount(RAW).querySelector("textarea")).not.toBeNull()
  })
  test("a board-threads answer on f:<path> renders under the file comment it answers", () => {
    const t = open()
    t.openFile(RAW)
    t.$(`#view .fh [data-file-comment]`).click()
    t.write(RAW, "keep it")
    expect(t.mount(RAW).textContent).toContain("The file stays one line on purpose.")
  })
})
