// The words of an edit of a sent thread entry are kept in localStorage (NB.drafts), keyed by entry id, given back when the
// edit is reopened after a reload, and dropped on save or cancel; they never become the thread's draft and never overwrite
// the sent entry until pressed, and a stale edit (the entry changed since) never comes back.
// the user, 2026-11-15 21:40: every input change saved to localStorage, for safety.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Window } from "happy-dom"

const SRC = ["page.js", "drafts.js", "threads.js"].map((f) => readFileSync(join(import.meta.dir, f), "utf8")).join("\n")

/** A page with one mounted thread, editable; `st` and `stored` carry the board state and localStorage across a "reload". */
function setup(o: { st?: any; stored?: Record<string, string>; search?: string } = {}) {
  const w = new Window({ url: "http://localhost/t.html" + (o.search ?? "") }) as any
  w.document.write('<div id="root"></div>')
  for (const [k, v] of Object.entries(o.stored ?? {})) w.localStorage.setItem(k, v)
  new Function("window", "document", SRC)(w, w.document)
  const st: any = o.st ?? { threads: {}, taken: {} }
  const T = w.NB.threads.create({
    state: () => st, save: () => {}, answers: {}, send: () => {}, label: (a: string) => a, editable: true, close: () => {}, draftsKey: "b",
    actions: [{ intent: "discuss", label: "Discuss", heading: "Discuss with me" }],
  })
  const root = w.document.getElementById("root")
  T.mount(root, "A")
  const box = () => root.querySelector("textarea.thr-in")
  const type = (t: string) => { box().value = t; box().dispatchEvent(new w.Event("input", { bubbles: true })) }
  const click = (sel: string) => root.querySelector(sel).dispatchEvent(new w.Event("click", { bubbles: true }))
  const stored = () => { const out: Record<string, string> = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); out[k] = w.localStorage.getItem(k) } return out }
  return { w, st, T, root, box, type, click, stored }
}
/** A thread with one sent entry, then its edit opened and typed in. */
function editing(text: string) {
  const p = setup()
  p.type("ce que j'ai envoyé")
  p.click('[data-act][data-i="0"]')
  const id = p.st.threads.A.entries[0].id
  p.click(`[data-edit="${id}"]`)
  p.type(text)
  return { ...p, id, key: `b:edit:thread:A:${id}` }
}

describe("thread edits keep their words in localStorage", () => {
  test("each input of an edit is saved under its entry id, apart from the board state", () => {
    const p = editing("reformuler ce passage")
    expect(JSON.parse(p.w.localStorage.getItem(p.key))).toEqual({ base: "ce que j'ai envoyé", text: "reformuler ce passage" })
    expect(p.st.threads.A.entries[0].text).toBe("ce que j'ai envoyé")
    expect(p.st.threads.A.draft).toBe("")
  })

  test("reopening the edit after a reload gives its words back", () => {
    const p = editing("reformuler ce passage")
    const again = setup({ st: JSON.parse(JSON.stringify(p.st)), stored: p.stored() })
    again.click(`[data-edit="${p.id}"]`)
    expect(again.box().value).toBe("reformuler ce passage")
    expect(again.st.threads.A.entries[0].text).toBe("ce que j'ai envoyé")
  })

  test("pressing the action saves the edit into the entry and drops the stored words", () => {
    const p = editing("new words")
    p.click('[data-act][data-i="0"]')
    expect(p.st.threads.A.entries[0].text).toBe("new words")
    expect(p.w.localStorage.getItem(p.key)).toBeNull()
  })

  test("cancelling the edit keeps the entry as sent and drops the stored words", () => {
    const p = editing("words I gave up on")
    p.click("[data-close]")
    expect(p.st.threads.A.entries[0].text).toBe("ce que j'ai envoyé")
    expect(p.w.localStorage.getItem(p.key)).toBeNull()
  })

  test("a stale edit, started from words the entry no longer holds, never comes back and is dropped", () => {
    const p = editing("old edit")
    const st = JSON.parse(JSON.stringify(p.st))
    st.threads.A.entries[0].text = "a newer send"
    const again = setup({ st, stored: p.stored() })
    again.click(`[data-edit="${p.id}"]`)
    expect(again.box().value).toBe("a newer send")
    expect(again.w.localStorage.getItem(p.key)).toBeNull()
  })

  test("an edit box emptied by hand drops its key, and an ephemeral view stores nothing", () => {
    const p = editing("something")
    p.type("")
    expect(p.w.localStorage.getItem(p.key)).toBeNull()
    const e = setup({ search: "?ephemeral" })
    e.type("sent"); e.click('[data-act][data-i="0"]')
    const id = e.st.threads.A.entries[0].id
    e.click(`[data-edit="${id}"]`); e.type("probe")
    expect(e.w.localStorage.getItem(`b:edit:thread:A:${id}`)).toBeNull()
  })
})
