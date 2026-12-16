// NB.drafts: every box Niceboard draws outside the board state keeps what is typed in localStorage on each change,
// gives it back after a reload, keeps two boards and two fields apart, and forgets it only on a successful send.
// the user, 2026-11-15 21:40: every input change saved to localStorage, for safety.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Window } from "happy-dom"

const DRAFTS = readFileSync(join(import.meta.dir, "drafts.js"), "utf8")

/** A page with one box, the helper run against it; `blocked` makes every touch of localStorage throw, as a private window can. */
function page(o: { url?: string; stored?: Record<string, string>; blocked?: boolean; window?: any } = {}) {
  const w = o.window ?? (new Window({ url: o.url ?? "http://localhost/a.html" }) as any)
  if (!o.window) w.document.write('<textarea id="box"></textarea><textarea id="other"></textarea>')
  for (const [k, v] of Object.entries(o.stored ?? {})) w.localStorage.setItem(k, v)
  if (o.blocked) Object.defineProperty(w, "localStorage", { configurable: true, get() { throw new Error("SecurityError: storage is blocked") } })
  new Function("window", "document", DRAFTS)(w, w.document)
  return { w, d: w.document, box: w.document.getElementById("box"), other: w.document.getElementById("other") }
}
function type(w: any, el: any, text: string) { el.value = text; el.dispatchEvent(new w.Event("input", { bubbles: true })) }

describe("NB.drafts", () => {
  test("saves on every input, under <board>:<field>", () => {
    const p = page()
    p.w.NB.drafts("brainstorm:a.html:v1").bind(p.box, "chatdraft")
    type(p.w, p.box, "half a")
    expect(p.w.localStorage.getItem("brainstorm:a.html:v1:chatdraft")).toBe("half a")
    type(p.w, p.box, "half a thought")
    expect(p.w.localStorage.getItem("brainstorm:a.html:v1:chatdraft")).toBe("half a thought")
  })

  test("restores the draft into the empty box after a reload, and tells the page it did", () => {
    const p = page({ stored: { "brainstorm:a.html:v1:chatdraft": "not sent yet" } })
    let told = ""
    p.w.NB.drafts("brainstorm:a.html:v1").bind(p.box, "chatdraft", (t: string) => { told = t })
    expect(p.box.value).toBe("not sent yet")
    expect(told).toBe("not sent yet")
  })

  test("never writes over what a box already holds", () => {
    const p = page({ stored: { "b:chatdraft": "old words" } })
    p.box.value = "words the page put there"
    p.w.NB.drafts("b").bind(p.box, "chatdraft")
    expect(p.box.value).toBe("words the page put there")
  })

  test("two boards never share a draft", () => {
    const w = new Window({ url: "http://localhost/a.html" }) as any
    w.document.write('<textarea id="box"></textarea><textarea id="other"></textarea>')
    const p = page({ window: w })
    p.w.NB.drafts("brainstorm:a.html:v1").bind(p.box, "chatdraft")
    p.w.NB.drafts("brainstorm:b.html:v1").bind(p.other, "chatdraft")
    type(p.w, p.box, "for board a")
    type(p.w, p.other, "for board b")
    expect(p.w.localStorage.getItem("brainstorm:a.html:v1:chatdraft")).toBe("for board a")
    expect(p.w.localStorage.getItem("brainstorm:b.html:v1:chatdraft")).toBe("for board b")
  })

  test("two fields on one board never share a draft", () => {
    const p = page()
    const D = p.w.NB.drafts("b")
    D.bind(p.box, "chatdraft")
    D.bind(p.other, "askdraft:q1")
    type(p.w, p.box, "chat words")
    type(p.w, p.other, "answer words")
    expect(D.read("chatdraft")).toBe("chat words")
    expect(D.read("askdraft:q1")).toBe("answer words")
  })

  test("a box emptied by hand drops its key", () => {
    const p = page()
    const D = p.w.NB.drafts("b")
    D.bind(p.box, "chatdraft")
    type(p.w, p.box, "something")
    type(p.w, p.box, "   ")
    expect(p.w.localStorage.getItem("b:chatdraft")).toBeNull()
  })

  test("drop forgets one field and leaves the others", () => {
    const p = page({ stored: { "b:chatdraft": "sent now", "b:askdraft:q1": "still mine" } })
    const D = p.w.NB.drafts("b")
    D.drop("chatdraft")
    expect(p.w.localStorage.getItem("b:chatdraft")).toBeNull()
    expect(p.w.localStorage.getItem("b:askdraft:q1")).toBe("still mine")
  })

  test("JSON drafts round-trip, an empty one drops its key, and an unreadable one reads as nothing", () => {
    const p = page({ stored: { "b:askdraft:bad": "{not json" } })
    const D = p.w.NB.drafts("b")
    D.writeJson("askdraft:q1", { picks: ["A"], other: "and B" })
    expect(D.readJson("askdraft:q1")).toEqual({ picks: ["A"], other: "and B" })
    D.writeJson("askdraft:q1", { picks: [], other: "" }, true)
    expect(p.w.localStorage.getItem("b:askdraft:q1")).toBeNull()
    expect(D.readJson("askdraft:bad")).toBeNull()
  })

  test("an ephemeral store reads nothing and writes nothing", () => {
    const p = page({ stored: { "b:chatdraft": "a stored draft" } })
    const D = p.w.NB.drafts("b", { ephemeral: true })
    D.bind(p.box, "chatdraft")
    expect(p.box.value).toBe("")
    type(p.w, p.box, "probe words")
    D.drop("chatdraft")
    expect(p.w.localStorage.getItem("b:chatdraft")).toBe("a stored draft")
  })

  test("storage that throws leaves the box working, unsaved, and never throws out of the helper", () => {
    const p = page({ blocked: true })
    const D = p.w.NB.drafts("b")
    expect(() => D.bind(p.box, "chatdraft")).not.toThrow()
    expect(() => type(p.w, p.box, "typed in a private window")).not.toThrow()
    expect(p.box.value).toBe("typed in a private window")
    expect(D.read("chatdraft")).toBeNull()
    expect(D.write("chatdraft", "x")).toBe(false)
    expect(D.writeJson("askdraft:q1", { picks: [] })).toBe(false)
    expect(D.readJson("askdraft:q1")).toBeNull()
    expect(() => D.drop("chatdraft")).not.toThrow()
  })

  test("a quota error on write is swallowed and reported as not kept", () => {
    const p = page()
    const D = p.w.NB.drafts("b")
    const full = { getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error("QuotaExceededError") } }
    Object.defineProperty(p.w, "localStorage", { configurable: true, get: () => full })
    expect(D.write("chatdraft", "too much")).toBe(false)
  })
})
