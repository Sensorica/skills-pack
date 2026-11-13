// When the session corrects the reply its reader wrote on a facts board, the correction lands in the box they write in,
// not only beside it: `Live.ts correct` puts the corrected text into the board's reply state (what the page loads)
// and into an open page, and keeps their text one undo away.
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import { correctReply, drain, inject, liveResponse, saveState, stateOf } from "./Live.ts"

const FACTS = "# Facts\n\n## The thread\n\n```board-stickies\n- title: A fact\n  kind: fact\n```\n\n## Your reply\n\n```board-reply\nto: Ada\nlang: English\n```\n"
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "live-correct-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const html = buildBoard(parseBoard(FACTS), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
  writeFileSync(join(dir, "f.html"), html)
  return { dir, html }
}

describe("correctReply", () => {
  test("writes the corrected text into the reply state, keeps the written text as the one-step undo, and leaves a note for an open page", () => {
    const { dir } = fixture()
    saveState(dir, "f.html", JSON.stringify({ reply: { "1": "Hi Ada, teh fix is in." }, savedAt: "2026-11-09T22:00:00.000Z" }))
    const r = correctReply(dir, "f.html", 1, "Hi Ada, the fix is in.")
    expect(r).toEqual({ box: 1, original: "Hi Ada, teh fix is in." })
    const s = stateOf(dir, "f.html")!.state
    expect(s.reply["1"]).toBe("Hi Ada, the fix is in.")
    expect(s.replyOriginal["1"]).toBe("Hi Ada, teh fix is in.")
    expect(s.savedAt > "2026-11-09T22:00:00.000Z").toBe(true)
    const note = JSON.parse(readFileSync(join(dir, "f.correct.json"), "utf8"))
    expect(note).toMatchObject({ box: 1, text: "Hi Ada, the fix is in.", original: "Hi Ada, teh fix is in." })
    expect(note.at).toBe(s.savedAt)
  })
  test("refuses a box the board does not have, and a box nobody has written in yet", () => {
    const { dir } = fixture()
    saveState(dir, "f.html", JSON.stringify({ reply: { "1": "Hi" } }))
    expect(() => correctReply(dir, "f.html", 2, "x")).toThrow("f.html has no reply box 2")
    const empty = fixture()
    expect(() => correctReply(empty.dir, "f.html", 1, "x")).toThrow("reply box 1 of f.html holds nothing yet: there is nothing written to correct")
    expect(existsSync(join(empty.dir, "f.correct.json"))).toBe(false)
  })
})

describe("the open page", () => {
  test("the server hands the note to the page at /live/correct", async () => {
    const { dir } = fixture()
    saveState(dir, "f.html", JSON.stringify({ reply: { "1": "Hi teh" } }))
    correctReply(dir, "f.html", 1, "Hi the")
    const res = await liveResponse(dir, new Request("http://127.0.0.1/live/correct?f=f.html"), "/live/correct", new Map())
    expect(res).not.toBeNull()
    expect(await res!.json()).toMatchObject({ box: 1, text: "Hi the", original: "Hi teh" })
  })
  test("the live layer polls it and hands it to the board", () => {
    const { html } = fixture()
    const out = inject(html, "/d/f.html", "1")
    expect(out).toContain("/live/correct?f=")
    expect(out).toContain("brainstormReplySet")
  })

  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  const open = (html: string, stored: string | null = null) => {
    const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
    const w = new Window({ url: "http://localhost/f.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (stored) w.localStorage.setItem("brainstorm:f.html:v1", stored)
    w.BRAINSTORM_KEY = "brainstorm:f.html"
    new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }
  test("the board puts the correction in the reader's box, saves it, and offers one undo back to what they wrote", () => {
    const { html } = fixture()
    const w = open(html), d = w.document, ta = d.querySelector(".reply-box")
    ta.value = "Hi Ada, teh fix"; ta.dispatchEvent(new w.Event("input"))
    expect(w.brainstormReplySet(1, "Hi Ada, the fix", "Hi Ada, teh fix", "2999-01-01T00:00:00.000Z")).toBe(true)
    expect(ta.value).toBe("Hi Ada, the fix")
    expect(JSON.parse(w.localStorage.getItem("brainstorm:f.html:v1")).reply["1"]).toBe("Hi Ada, the fix")
    const undo = d.querySelector('.reply[data-r="1"] .reply-undo')
    expect(undo).not.toBeNull()
    undo.dispatchEvent(new w.Event("click"))
    expect(ta.value).toBe("Hi Ada, teh fix")
    expect(d.querySelector('.reply[data-r="1"] .reply-undo')).toBeNull()
  })
  test("an undone correction stays undone: a new tab holding the same board state does not apply it again", () => {
    const { html } = fixture()
    const w = open(html), d = w.document, ta = d.querySelector(".reply-box")
    ta.value = "Hi teh"; ta.dispatchEvent(new w.Event("input"))
    const AT = "2999-01-01T00:00:00.000Z"
    expect(w.brainstormReplySet(1, "Hi the", "Hi teh", AT)).toBe(true)
    d.querySelector('.reply[data-r="1"] .reply-undo').dispatchEvent(new w.Event("click"))
    expect(ta.value).toBe("Hi teh")
    // a new tab: the same stored state, no session memory of the correction
    const w2 = open(html, w.localStorage.getItem("brainstorm:f.html:v1"))
    expect(w2.brainstormReplySet(1, "Hi the", "Hi teh", AT)).toBe(false)
    expect(w2.document.querySelector(".reply-box").value).toBe("Hi teh")
  })
  test("the live layer says so when a correction is not applied", () => {
    const { html } = fixture()
    const out = inject(html, "/d/f.html", "1")
    expect(out).toMatch(/brainstormReplySet\(j\.box,j\.text,j\.original,j\.at\)===false[^;]*console\.warn/)
  })
  test("a correction older than what was typed since is not applied over it", () => {
    const { html } = fixture()
    const w = open(html), ta = w.document.querySelector(".reply-box")
    ta.value = "newer words of the reader"; ta.dispatchEvent(new w.Event("input"))
    expect(w.brainstormReplySet(1, "old correction", "old", "2000-01-01T00:00:00.000Z")).toBe(false)
    expect(ta.value).toBe("newer words of the reader")
  })
})

// A correction the page refuses (undone, already taken, or older than what was typed since) reaches the session: the
// page says so to the server, and the session's tail prints one line naming the board, the box and the correction.
describe("a refused correction reaches the session", () => {
  test("the page posts the refusal, and the tail prints it", async () => {
    const { dir } = fixture()
    const r = await liveResponse(dir, new Request("http://127.0.0.1/live/correct?f=f.html", { method: "POST", body: JSON.stringify({ refused: true, box: 1, at: "2026-11-09T23:20:00.000Z" }) }), "/live/correct", new Map())
    expect(r!.status).toBe(200)
    const lines = drain(dir)
    expect(lines.some((l) => /^CORRECT_REFUSED \S+ f\.html box 1 \(correction of 2026-11-09T23:20:00\.000Z\): not applied/.test(l))).toBe(true)
  })
  test("anything else posted there is refused, and nothing reaches the tail", async () => {
    const { dir } = fixture()
    const r = await liveResponse(dir, new Request("http://127.0.0.1/live/correct?f=f.html", { method: "POST", body: JSON.stringify({ box: "x" }) }), "/live/correct", new Map())
    expect(r!.status).toBe(400)
    expect(drain(dir)).toEqual([])
  })
  test("the live layer posts it when the board refuses a correction", () => {
    const { html } = fixture()
    const out = inject(html, "/d/f.html", "1")
    expect(out).toMatch(/brainstormReplySet\(j\.box,j\.text,j\.original,j\.at\)===false\)\{[^}]*fetch\("\/live\/correct\?f="/)
  })
})
