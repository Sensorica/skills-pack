// #264 C: the replies to the forge's open threads and change requests run on shared/threads.js, in the board's own
// markup; what left before leaves the same, and nothing already sent leaves again.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR } from "./PR.ts"

const dir = mkdtempSync(join(tmpdir(), "prreplies-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const lines = ["fn a() {", "  1", "}"]
writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({ forge: "github", repo: "o/r", number: 7, title: "T", url: "https://github.com/o/r/pull/7", author: "a", draft: false, base: "main", head: "f", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z", commits: [], checks: [], tree: ["a.rs"], gatheredAt: "2026-10-26T00:00:00Z", conversation: { comments: [], reviews: [{ author: "sam", at: "2026-10-26T01:00:00Z", html: "<p>Please split it.</p>", state: "CHANGES_REQUESTED" }], threads: [{ path: "a.rs", line: 2, side: "R", resolved: false, outdated: false, pending: false, comments: [{ author: "sam", at: "2026-10-26T01:05:00Z", html: "<p>Why 1?</p>" }] }] }, files: [{ path: "a.rs", status: "added", additions: 3, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) }] }))
const html = buildPR("---\ntemplate: pr\ndata: pr7.pr.json\nview: author\n---\n\n# T\n", { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)
const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "eval", "globalThis"])
// kept: a page that keeps its state, seeded with a previous page's storage, which is what a reload is
function open(kept?: Record<string, string>, page: string = html) {
  const w = new Window({ url: kept ? "http://localhost/pr7.html" : "http://localhost/pr7.html?ephemeral", width: 1400, height: 900 }) as any
  if (kept) for (const [k, v] of Object.entries(kept)) w.localStorage.setItem(k, v)
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(page)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const no = (n: number) => $(`#view td.no.R[data-line="${n}"]`)
  const pick = (n: number) => { no(n).dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, button: 0 })); no(n).dispatchEvent(new w.MouseEvent("mouseup", { bubbles: true, button: 0 })) }
  const box = () => $('[data-ctext="a.rs#R2"]')
  const storage = () => Object.fromEntries(Array.from({ length: w.localStorage.length }, (_, i) => w.localStorage.key(i)).map((k: string) => [k, w.localStorage.getItem(k)]))
  const write = (v: string) => { box().value = v; box().dispatchEvent(new w.Event("input", { bubbles: true })) }
  return { w, $, no, pick, box, storage, write }
}

const CR = "rv:sam:2026-10-26T01:00:00Z", TH = "t:a.rs#R2"
const note = (t: any, k: string) => t.$(`[data-atext="${k}"]`)
const say = (t: any, k: string, v: string) => { const b = note(t, k); b.value = v; b.dispatchEvent(new t.w.Event("input", { bubbles: true })) }
const HEAD = "## Draft my replies\n\nMy notes as the author: write each reply properly (board-replies), for me to post.\n\n"
const replies = (t: any) => { const a = t.w.brainstormAnswers(), i = a.indexOf("## Draft my replies"); return i < 0 ? "" : a.slice(i) }

describe("a reply note on the forge's threads and change requests (#264 C)", () => {
  test("a typed note leaves only once Draft my reply is pressed, then reads as sent", () => {
    const t = open()
    say(t, TH, "It is the default.")
    expect(t.w.brainstormItems()).toEqual([])
    t.$(`[data-areply="${TH}"] [data-adraft]`).click()
    expect(replies(t)).toBe(HEAD + "- thread `a.rs#R2`: It is the default.\n")
    expect(t.$(`[data-areply="${TH}"] .reply.you .body`)?.textContent).toBe("It is the default.")
    t.w.brainstormTake(t.w.brainstormItems())
    expect(replies(t)).toBe("")
  })
  test("a note changed after it was sent leaves with Send, with no second press, and reads as sent once taken", () => {
    const t = open()
    say(t, CR, "Splitting it."); t.$(`[data-areply="${CR}"] [data-adraft]`).click()
    t.w.brainstormTake(t.w.brainstormItems())
    t.$(`[data-areply="${CR}"] [data-areopen]`).click()
    expect(note(t, CR).value).toBe("Splitting it.")
    expect(t.w.brainstormItems()).toEqual([])
    say(t, CR, "Splitting it in two.")
    expect(replies(t)).toBe(HEAD + "- change request by sam: Splitting it in two.\n")
    t.w.brainstormTake(t.w.brainstormItems())
    expect(replies(t)).toBe("")
    // the one difference from before, as on the line comments (#281): once taken, the changed note reads as sent,
    // where the old board left its box open
    expect(t.$(`[data-areply="${CR}"] .reply.you .body`)?.textContent).toBe("Splitting it in two.")
  })
  test("Ctrl+Enter in a note presses Draft my reply; Enter and Shift+Enter are a new line", () => {
    const t = open()
    say(t, TH, "Short.")
    for (const k of [{}, { shiftKey: true }]) note(t, TH).dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...k }))
    expect(t.w.brainstormItems()).toEqual([])
    note(t, TH).dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    expect(replies(t)).toBe(HEAD + "- thread `a.rs#R2`: Short.\n")
  })
})

// two open forge threads on one line: the board gives them one reply key, so a press must redraw both boxes
const two = JSON.parse(readFileSync(join(dir, "pr7.pr.json"), "utf8"))
two.conversation.threads.push({ ...two.conversation.threads[0], comments: [{ author: "leo", at: "2026-10-26T02:00:00Z", html: "<p>Same line.</p>" }] })
writeFileSync(join(dir, "two.pr.json"), JSON.stringify(two))
const twoHtml = buildPR("---\ntemplate: pr\ndata: two.pr.json\nview: author\n---\n\n# T\n", { sourcePath: join(dir, "two.md"), out: join(dir, "two.html"), source: "two.md", drawer: false } as any)

describe("several replies (#264 C pre-open review)", () => {
  test("two forge threads on one line: a press shows the sent note in both boxes", () => {
    const t = open(undefined, twoHtml)
    expect(t.w.document.querySelectorAll(`[data-areply="${TH}"]`).length).toBe(2)
    say(t, TH, "one answer for both"); t.$(`[data-areply="${TH}"] [data-adraft]`).click()
    const bodies = Array.from(t.w.document.querySelectorAll(`[data-areply="${TH}"] .reply.you .body`)).map((b: any) => b.textContent)
    expect(bodies).toEqual(["one answer for both", "one answer for both"])
  })
  test("the replies leave in the order their notes were first written, not the order they are drawn", () => {
    const t = open()
    say(t, TH, "thread first"); t.$(`[data-areply="${TH}"] [data-adraft]`).click()
    say(t, CR, "cr second"); t.$(`[data-areply="${CR}"] [data-adraft]`).click()
    expect(replies(t)).toBe(HEAD + "- thread `a.rs#R2`: thread first\n- change request by sam: cr second\n")
  })
})

describe("the replies kept before threads move onto them once (#264 C)", () => {
  const legacy = {
    replies: {
      [CR]: { text: "Splitting it.", ask: true, sentText: "Splitting it." },
      [TH]: { text: "It is the default, see #12.", ask: true, sentText: "It is the default.", open: true },
      "t:a.rs#R3": { text: "not asked yet" },
    },
    taken: { [`a:${CR}`]: "Splitting it.", [`a:${TH}`]: "It is the default.", "f:x": "kept" },
  }
  const seeded = () => { const k = open().w.BRAINSTORM_KEY + ":v1"; return { [k]: JSON.stringify(legacy) } }
  test("what leaves is what left before, byte for byte; nothing already sent leaves again", () => {
    const t = open(seeded())
    expect(replies(t)).toBe(HEAD + "- thread `a.rs#R2`: It is the default, see #12.\n")
    expect(t.w.brainstormItems().map((i: any) => i.text)).toEqual(["It is the default, see #12."])
  })
  test("the old store is emptied and its a: marks gone; a reload moves nothing twice", () => {
    const t = open(seeded())
    const kept = t.storage(), st = JSON.parse(Object.values(kept).find((v: any) => v.includes("replyThreads")) as string)
    expect(st.replies).toEqual({})
    expect(Object.keys(st.taken).filter((k) => k.startsWith("a:"))).toEqual([])
    expect(st.taken["f:x"]).toBe("kept")
    expect(replies(open(kept))).toBe(HEAD + "- thread `a.rs#R2`: It is the default, see #12.\n")
  })
  test("each note reads as it did: a sent one as sent, an open one as its box", () => {
    const t = open(seeded())
    expect(t.$(`[data-areply="${CR}"] .reply.you .body`)?.textContent).toBe("Splitting it.")
    expect(note(t, TH)?.value).toBe("It is the default, see #12.")
  })
})

describe("a take routes each key to its own store (#264 C, pm#115)", () => {
  test("a line comment sent, then opened with ✎, keeps no draft mark after a take, and stays open after a reload", () => {
    const t = open({})
    t.w.document.querySelector('#side [data-open="file:a.rs"]').click()
    const no = t.$('#view td.no.R[data-line="3"]')
    no.dispatchEvent(new t.w.MouseEvent("mousedown", { bubbles: true, button: 0 })); no.dispatchEvent(new t.w.MouseEvent("mouseup", { bubbles: true, button: 0 }))
    const box = t.$('[data-ctext="a.rs#R3"]'); box.value = "a line comment"; box.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    t.w.brainstormTake(t.w.brainstormItems())
    t.$('[data-c="a.rs#R3"] [data-creopen]').click()
    t.w.brainstormTake(t.w.brainstormItems())
    const st = JSON.parse(Object.values(t.storage()).find((v: any) => v.includes("replyThreads")) as string)
    expect(Object.keys(st.taken).filter((k) => /^t:a\.rs#R3:draft$/.test(k))).toEqual([])
    const again = open(t.storage())
    again.w.document.querySelector('#side [data-open="file:a.rs"]').click()
    expect(!!again.$('[data-ctext="a.rs#R3"]')).toBe(true)
  })
  test("a note kept closed whose words the session never received migrates as the sent card, and those words leave", () => {
    const k = open().w.BRAINSTORM_KEY + ":v1"
    const t = open({ [k]: JSON.stringify({ replies: { [CR]: { text: "B", ask: true, sentText: "B", open: false } }, taken: { [`a:${CR}`]: "A" } }) })
    expect(t.$(`[data-areply="${CR}"] .reply.you .body`)?.textContent).toBe("B")
    expect(!!note(t, CR)).toBe(false)
    expect(replies(t)).toBe(HEAD + "- change request by sam: B\n")
  })
})

