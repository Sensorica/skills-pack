// #264 B: the line comments a board kept before threads (st.comments, st.parked, their c: marks) move onto
// shared/threads.js once, on load, and a send carries exactly what it carried before: nothing already sent again.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR } from "./PR.ts"

const dir = mkdtempSync(join(tmpdir(), "prmigrate-"))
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

const legacy = {
  comments: {
    "a.rs#R1": { file: "a.rs", side: "R", line: 1, text: "unsent typed", quote: "fn a() {" },
    "a.rs#R2": { file: "a.rs", side: "R", line: 2, text: "pressed review", quote: "1", sev: "low", intent: "review", sentText: "pressed review" },
    "a.rs#R3": { file: "a.rs", side: "R", line: 3, text: "via the bar", quote: "}" },
    "a.rs#R5": { file: "a.rs", side: "R", line: 5, start: 4, text: "edited after", quote: "x", intent: "discuss", sentText: "first", reopen: true },
    "a.rs#R7": { file: "a.rs", side: "R", line: 7, text: "talked over", quote: "z", intent: "discuss", sentText: "talked over" },
  },
  parked: { "a.rs#R6": { file: "a.rs", side: "R", line: 6, text: "closed unsent", quote: "y" } },
  taken: { "c:a.rs#R3": "via the bar", "c:a.rs#R5": "first", "c:a.rs#R7": "talked over", "f:x": "kept" },
}
// what the board before threads exported for that state, byte for byte
const BEFORE = "# Review answers on PR #7: T\n\n## Write these up as review comments\n\nMy notes, not final wording: write each one properly, or rework the comment already on those lines.\n\n- `a.rs:2` [low] on `1`: pressed review\n\n## Discuss with me before the review\n\n- `a.rs:4-5` on `x` (2 lines): edited after\n\n## Line comments\n\n- `a.rs:1` on `fn a() {`: unsent typed\n"
const seeded = () => { const k = open().w.BRAINSTORM_KEY + ":v1"; return { [k]: JSON.stringify(legacy) } }

describe("the line comments kept before threads move onto them once (#264 B)", () => {
  test("a draft Live marked taken before the page ran (an unacknowledged send recovered on reload) reads as sent", () => {
    const k = open().w.BRAINSTORM_KEY + ":v1"
    const t = open({ [k]: JSON.stringify({ threads: { "a.rs#R2": { entries: [], cleared: [], draft: "already received", meta: { file: "a.rs", side: "R", line: 2, quote: "1" } } }, taken: { "t:a.rs#R2:draft": "already received" } }) })
    expect(t.w.brainstormItems()).toEqual([])
    // booleans, not elements: a failure prints a happy-dom node, which aborts bun
    expect(!!t.$('[data-ctext="a.rs#R2"]')).toBe(false)
    expect(t.$('[data-c="a.rs#R2"] .reply.you')?.textContent).toBe("already received")
    // the sent card has no box to close, so × can never park it off the page
    expect(!!t.$('[data-c="a.rs#R2"] [data-cclose]')).toBe(false)
    const again = open(t.storage())
    expect(again.$('[data-c="a.rs#R2"] .reply.you')?.textContent).toBe("already received")
  })
  test("a draft changed after the recovered send is not folded: the new words leave", () => {
    const k = open().w.BRAINSTORM_KEY + ":v1"
    const t = open({ [k]: JSON.stringify({ threads: { "a.rs#R2": { entries: [], cleared: [], draft: "newer words", meta: { file: "a.rs", side: "R", line: 2, quote: "1" } } }, taken: { "t:a.rs#R2:draft": "older words" } }) })
    expect(t.w.brainstormItems().map((i: any) => i.text)).toEqual(["newer words"])
  })
  test("when the c: mark and sentText disagree, the mark (what the session received) is the sent comment", () => {
    const k = open().w.BRAINSTORM_KEY + ":v1"
    const t = open({ [k]: JSON.stringify({ comments: { "a.rs#R2": { file: "a.rs", side: "R", line: 2, text: "S3", quote: "1", intent: "discuss", sentText: "S1", reopen: true } }, taken: { "c:a.rs#R2": "S2" } }) })
    expect(t.w.brainstormItems().map((i: any) => i.text)).toEqual(["S3"])
    expect(t.w.brainstormAnswers()).toContain("## Discuss with me before the review\n\n- `a.rs:2` on `1`: S3\n")
  })
  test("a comment kept reopened, even unchanged, comes back as an open box", () => {
    const k = open().w.BRAINSTORM_KEY + ":v1"
    const t = open({ [k]: JSON.stringify({ comments: { "a.rs#R2": { file: "a.rs", side: "R", line: 2, text: "same", quote: "1", intent: "review", sentText: "same", reopen: true } }, taken: { "c:a.rs#R2": "same" } }) })
    expect(t.$('[data-ctext="a.rs#R2"]').value).toBe("same")
    expect(t.w.brainstormItems()).toEqual([])
  })
  test("the export and the items are what they were: nothing already sent leaves again", () => {
    const t = open(seeded())
    expect(t.w.brainstormAnswers()).toBe(BEFORE)
    expect(t.w.brainstormItems().map((i: any) => i.text).sort()).toEqual(["edited after", "pressed review", "unsent typed"])
    expect(t.w.brainstormItems().every((i: any) => i.key.startsWith("t:a.rs#R"))).toBe(true)
  })
  test("the old store is emptied, its c: marks gone, and a reload does not move anything twice", () => {
    const t = open(seeded())
    const kept = t.storage(), st = JSON.parse(Object.values(kept).find((v: any) => v.includes("threads")) as string)
    expect(st.comments).toEqual({})
    expect(st.parked).toEqual({})
    expect(Object.keys(st.taken).filter((k) => k.startsWith("c:"))).toEqual([])
    expect(st.taken["f:x"]).toBe("kept")
    expect(Object.keys(st.threads).sort()).toEqual(["a.rs#R1", "a.rs#R2", "a.rs#R3", "a.rs#R5", "a.rs#R6", "a.rs#R7"])
    const again = open(kept)
    expect(again.w.brainstormAnswers()).toBe(BEFORE)
  })
  test("each comment reads as it did: sent ones as sent, a written one as an open box, a parked one back on its line", () => {
    const t = open(seeded())
    expect(t.$('[data-c="a.rs#R3"] .reply.you').textContent).toBe("via the bar")
    expect(t.$('[data-c="a.rs#R2"] .reply.you').textContent).toBe("pressed review")
    expect(t.$('[data-c="a.rs#R2"] button[data-sev]').className).toContain("low")
    expect(t.$('[data-ctext="a.rs#R1"]').value).toBe("unsent typed")
    expect(t.$('[data-c="a.rs#R6"]')).toBeNull()
  })
  test("a send after the move carries them once; the typed one then reads as sent", () => {
    const t = open(seeded())
    t.w.brainstormTake(t.w.brainstormItems())
    expect(t.w.brainstormItems()).toEqual([])
    expect(t.w.brainstormAnswers()).toBe("# Review answers on PR #7: T\n")
    expect(t.$('[data-c="a.rs#R1"] .reply.you').textContent).toBe("unsent typed")
  })
})
