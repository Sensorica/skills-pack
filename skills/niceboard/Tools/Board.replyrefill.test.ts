// A reply box that keeps its text through a Send (BoardRuntime.js, replySent) and opens on the latest corrected version
// (refill). The cases the independent review of #596 reproduced: an undone correction stays undone across a reload, the
// first look at the sent copy does not make the page refuse a correction that landed, and a box emptied on purpose is
// not refilled from a correction that was never sent.
import { PLACE_JS } from "./shared/place.ts"
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"

const SRC = "# Facts\n\n## The thread\n\n```board-stickies\n- title: A fact\n  kind: fact\n```\n\n## Reply\n\n```board-reply\nto: \"Ada on #9\"\nlang: English\n```\n"
const dir = mkdtempSync(join(tmpdir(), "rrefill-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const html = buildBoard(parseBoard(SRC), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const KEY = "brainstorm:f.html:v1"
const G = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "CustomEvent", "navigator"]
function open(stored: string | null = null, scripts: { client?: boolean; toggle?: boolean } = { client: true }) {
  const w = new Window({ url: "http://localhost/f.html" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  if (stored) w.localStorage.setItem(KEY, stored)
  w.BRAINSTORM_KEY = "brainstorm:f.html"
  const run = (c: string) => new Function(...G, c)(...G.map((k) => (k === "window" ? w : w[k])))
  const client = html.match(/<script id="mdclient">\n([\s\S]*?)\n<\/script>/)?.[1]
  const toggle = [...html.matchAll(/<script>\n([\s\S]*?)\n<\/script>/g)].map((m) => m[1]!).find((c) => c.includes("mdb-bar"))
  if (scripts.client && client) run(client)
  run(PLACE_JS + "\n" + html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!)
  if (scripts.toggle && toggle) run(toggle)
  return w
}
const type = (w: any, t: string) => { const ta = w.document.querySelector(".reply-box"); ta.value = t; ta.dispatchEvent(new w.Event("input")) }
const val = (w: any) => w.document.querySelector(".reply-box").value
const SENT = { at: "2026-11-19T09:13:00.000Z", to: "Ada on #9", text: "Hi the fix", correctedAt: "2026-11-19T09:20:00.000Z" }
const AT = SENT.correctedAt

describe("an undone correction", () => {
  test("stays undone across a reload, and the original does not count as already received", () => {
    const w = open()
    type(w, "Hi teh fix")
    w.brainstormReplyTaken(w.brainstormReplies(), SENT.at)
    expect(w.brainstormReplySet("1", "Hi the fix", "Hi teh fix", AT)).toBe(true)
    w.brainstormSent({ "1": SENT })
    w.document.querySelector(".reply-undo").dispatchEvent(new w.Event("click"))
    expect(val(w)).toBe("Hi teh fix")
    // the sent copy holds the corrected text: their own text is not what was delivered, so the next Send carries it
    expect(w.brainstormAnswers()).toContain("### My reply to Ada on #9\n\nHi teh fix")
    expect(w.brainstormAnswers()).not.toContain("Already received: my reply")
    const two = open(w.localStorage.getItem(KEY))
    two.brainstormSent({ "1": SENT })
    expect(val(two)).toBe("Hi teh fix")
  })
})

describe("the first look at the sent copy", () => {
  test("a correction it applied is not refused when /live/correct hands the same one over", () => {
    const w = open()
    type(w, "Hi teh fix")
    w.brainstormReplyTaken(w.brainstormReplies(), SENT.at)
    const two = open(w.localStorage.getItem(KEY))
    two.brainstormSent({ "1": SENT })
    expect(val(two)).toBe("Hi the fix")
    expect(two.brainstormReplySet("1", "Hi the fix", "Hi teh fix", AT)).not.toBe(false)
    expect(two.document.querySelectorAll(".reply-undo").length).toBe(1)
    expect(val(two)).toBe("Hi the fix")
  })
  test("it still refuses one the reader undid", () => {
    const w = open()
    type(w, "Hi teh fix")
    w.brainstormReplyTaken(w.brainstormReplies(), SENT.at)
    const two = open(w.localStorage.getItem(KEY))
    two.brainstormSent({ "1": SENT })
    two.document.querySelector(".reply-undo").dispatchEvent(new two.Event("click"))
    expect(two.brainstormReplySet("1", "Hi the fix", "Hi teh fix", AT)).toBe(false)
    expect(val(two)).toBe("Hi teh fix")
  })
})

describe("a box emptied on purpose", () => {
  test("a corrected but never sent reply, cleared by the reader, is not refilled and not marked received", () => {
    const w = open()
    type(w, "Hi teh fix")
    expect(w.brainstormReplySet("1", "Hi the fix", "Hi teh fix", AT)).toBe(true)
    type(w, "")
    const two = open(w.localStorage.getItem(KEY))
    two.brainstormSent({ "1": { to: "", text: "Hi the fix", correctedAt: AT } })
    expect(val(two)).toBe("")
    expect(two.brainstormAnswers()).not.toContain("Already received: my reply")
    expect(JSON.parse(two.localStorage.getItem(KEY) ?? "{}").replySent?.["1"]).toBeUndefined()
  })
  test("a sent reply an older board emptied still opens on the sent copy, marked with its send time", () => {
    const w = open()
    w.brainstormSent({ "1": SENT })
    expect(val(w)).toBe("Hi the fix")
    expect(JSON.parse(w.localStorage.getItem(KEY)).replySent["1"].at).toBe(SENT.at)
  })
})

describe("an open Preview", () => {
  test("is redrawn when the box changes under it: a correction, or anything that sets the value", () => {
    const w = open(null, { client: true, toggle: true })
    type(w, "Hi **teh** fix")
    w.document.getElementById("rp1-tab-prev").dispatchEvent(new w.Event("click", { bubbles: true }))
    expect(w.document.getElementById("rp1-prev").innerHTML).toContain("<strong>teh</strong>")
    w.brainstormReplySet("1", "Hi **the** fix", "Hi **teh** fix", AT)
    expect(w.document.getElementById("rp1-prev").innerHTML).toContain("<strong>the</strong>")
    expect(w.document.getElementById("rp1-prev").hidden).toBe(false)
  })
})

describe("the tab bar of a page without the preview renderer", () => {
  test("stays hidden, so no tab is a dead button", () => {
    const w = open(null, { client: false, toggle: true })
    expect(w.document.querySelector(".reply .mdb-bar").hasAttribute("hidden")).toBe(true)
  })
})
