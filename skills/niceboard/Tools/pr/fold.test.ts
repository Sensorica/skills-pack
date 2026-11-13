// Resolved forge threads open folded on PR boards (#436). Open, outdated-but-open and pending threads stay
// expanded, and the reader's own fold or unfold still wins and is kept with the board state.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR } from "./PR.ts"

const dir = mkdtempSync(join(tmpdir(), "prfold-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const lines = ["fn a() {", "    1", "    2", "    3", "    4", "}"]
const thread = (line: number, who: string, o: { resolved?: boolean; outdated?: boolean; pending?: boolean; id?: string } = {}) => ({
  ...(o.id ? { id: o.id } : {}), path: "a.rs", line, side: "R", resolved: !!o.resolved, outdated: !!o.outdated, pending: !!o.pending,
  comments: [{ author: who, at: `2026-11-0${line}T01:00:00Z`, html: `<p>${who} on ${line}</p>` }],
})
const page = (threads: any[]) => { writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({
  forge: "github", repo: "o/r", number: 7, title: "T", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
  base: "main", head: "f", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
  commits: [], checks: [], tree: ["a.rs"], gatheredAt: "2026-10-26T00:00:00Z",
  conversation: { comments: [], reviews: [], threads },
  files: [{ path: "a.rs", status: "added", additions: 6, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) }],
})); return buildPR("---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# T\n", { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any) }
const html = page([
  thread(2, "sam", { resolved: true }),
  thread(3, "sam", { resolved: true }), thread(3, "leo"),
  thread(4, "sam", { outdated: true }),
  thread(5, "sam", { pending: true }),
])

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "Promise", "Symbol", "Map", "Set", "WeakMap", "WeakSet", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "BigInt", "Intl", "ArrayBuffer", "Uint8Array", "eval", "globalThis"])
function open(kept?: Record<string, string>, doc = html) {
  const w = new Window({ url: kept ? "http://localhost/pr7.html" : "http://localhost/pr7.html?ephemeral", width: 1400, height: 900 }) as any
  if (kept) for (const [k, v] of Object.entries(kept)) w.localStorage.setItem(k, v)
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.localStorage.setItem("prboard:prefs", JSON.stringify({ mode: "split" }))
  w.document.write(doc)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  $('#side [data-open="file:a.rs"]').click()
  // the note row under code line n, and what it shows
  const row = (n: number) => { const r = $(`#r-R${n}`); let x = r && r.nextElementSibling; return x && x.classList.contains("note") ? x : null }
  const text = (n: number) => (row(n)?.textContent ?? "")
  const storage = () => Object.fromEntries(Array.from({ length: w.localStorage.length }, (_, i) => w.localStorage.key(i)).map((k: string) => [k, w.localStorage.getItem(k)]))
  return { w, $, row, text, storage }
}

describe("resolved forge threads open folded", () => {
  test("a line whose only thread is resolved opens as the folded row", () => {
    const t = open()
    expect(!!t.row(2)?.classList.contains("folded")).toBe(true)
    expect(t.text(2)).toContain("folded · show")
    expect(t.text(2)).not.toContain("sam on 2")
  })

  test("on a line with a resolved and an open thread, the open one shows and the resolved one is folded", () => {
    const t = open()
    expect(!!t.row(3)?.classList.contains("folded")).toBe(false)
    expect(t.text(3)).toContain("leo on 3")
    expect(t.text(3)).not.toContain("sam on 3")
    expect(t.text(3)).toContain("resolved thread folded · show")
  })

  test("outdated-but-open and pending threads stay expanded", () => {
    const t = open()
    expect(t.text(4)).toContain("sam on 4")
    expect(t.text(5)).toContain("sam on 5")
  })

  test("the reader's unfold of a resolved row wins, and is kept when the board opens again", () => {
    const t = open({})
    t.row(2)!.querySelector("[data-nfold]").click()
    expect(t.text(2)).toContain("sam on 2")
    const again = open(t.storage())
    expect(again.text(2)).toContain("sam on 2")
  })

  test("the reader's unfold of a resolved thread on a mixed line wins, and a fold of an open row still folds it", () => {
    const t = open({})
    t.row(3)!.querySelector(".ann.forge.resolved [data-nfold]").click()
    expect(t.text(3)).toContain("sam on 3")
    t.row(4)!.querySelector("[data-nfold]").click()
    expect(!!t.row(4)?.classList.contains("folded")).toBe(true)
    const again = open(t.storage())
    expect(again.text(3)).toContain("sam on 3")
    expect(!!again.row(4)?.classList.contains("folded")).toBe(true)
  })
})

describe("a fold the reader set follows its thread", () => {
  test("the reader's unfold of a resolved thread on a mixed line survives the thread moving to another line", () => {
    const before = page([thread(3, "sam", { resolved: true, id: "PRRT_9" }), thread(3, "leo")])
    const t = open({}, before)
    t.row(3)!.querySelector(".ann.forge.resolved [data-nfold]").click()
    expect(t.text(3)).toContain("sam on 3")
    const after = page([thread(4, "sam", { resolved: true, outdated: true, id: "PRRT_9" }), thread(4, "leo")])
    const again = open(t.storage(), after)
    expect(again.text(4)).toContain("sam on 4")
  })

  test("a fold put back to its default is not stored, so a later default applies", () => {
    const t = open({})
    t.row(4)!.querySelector("[data-nfold]").click()
    t.row(4)!.querySelector("[data-nfold]").click()
    const kept = JSON.parse(Object.values(t.storage()).find((v: any) => v.includes('"folded"')) as string)
    expect(kept.folded).toEqual({})
  })

  test("the per-thread fold says what it does, and the focus stays on it after a toggle", () => {
    const t = open()
    const b = t.row(3)!.querySelector(".ann.forge.resolved [data-nfold]")
    expect(b.getAttribute("aria-expanded")).toBe("false")
    expect(b.getAttribute("aria-label")).toContain("resolved thread")
    b.click()
    const again = t.row(3)!.querySelector(".ann.forge.resolved [data-nfold]")
    expect(again.getAttribute("aria-expanded")).toBe("true")
    expect(t.w.document.activeElement).toBe(again)
  })
})
