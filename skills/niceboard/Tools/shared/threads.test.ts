import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Window } from "happy-dom"
import { parseThreadAnswers, ThreadsError } from "./threads.ts"
import { CHROME_SCRIPT } from "./chrome.ts"

// the shared page helpers, then NB.t with its dictionary: the chrome words every script asks for by key
const SHARED = readFileSync(join(import.meta.dir, "page.js"), "utf8") + "\n" + CHROME_SCRIPT + "\n" + readFileSync(join(import.meta.dir, "i18n.js"), "utf8")
const THREADS = readFileSync(join(import.meta.dir, "threads.js"), "utf8")
const MDLIVE = readFileSync(join(import.meta.dir, "mdlive.js"), "utf8")

/** A page holding one mount point, the shared scripts run against it, and a thread set wired to a plain state. */
function setup(opts: { answers?: Record<string, { id: string; to: string; html: string }[]>; actions?: { intent: string; label: string; heading: string }[] } = {}) {
  const w = new Window({ url: "http://localhost/t.html" }) as any
  w.document.write('<div id="root"></div>')
  new Function("window", "document", SHARED + "\n" + THREADS)(w, w.document)
  const st: any = { threads: {}, taken: {} }
  const sent: any[] = []
  let saves = 0
  const T = w.NB.threads.create({
    state: () => st,
    save: () => { saves++ },
    answers: opts.answers ?? {},
    actions: opts.actions ?? [
      { intent: "discuss", label: "💬 Discuss with the agent", heading: "Discuss with me" },
      { intent: "reword", label: "✎ Propose a rewording", heading: "Proposed rewordings" },
    ],
    send: (item: any) => sent.push(item),
    label: (a: string) => `Row ${a}`,
  })
  const root = w.document.getElementById("root")
  T.mount(root, "r:P1")
  const box = () => root.querySelector("textarea.thr-in")
  const write = (text: string) => { const b = box(); b.value = text; b.dispatchEvent(new w.Event("input", { bubbles: true })) }
  const press = (intent: string) => root.querySelector(`[data-act="${intent}"]`).click()
  return { w, st, T, root, sent, box, write, press, saves: () => saves }
}

describe("threads: an entry is what was sent, with its own state", () => {
  test("an action sends the box as an entry with its intent, empties the box, and shows the entry as sent", () => {
    const t = setup()
    t.write("Should this cover zome calls too?")
    t.press("discuss")
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toMatchObject({ anchor: "r:P1", intent: "discuss", text: "Should this cover zome calls too?" })
    expect(t.sent[0].key).toMatch(/^t:r:P1:e/)
    expect(t.box().value).toBe("")
    const e = t.root.querySelector(".thr-e")
    expect(e.querySelector(".thr-you").textContent).toBe("Should this cover zome calls too?")
    expect(e.querySelector(".chip").textContent).toBe("sent")
    expect(t.saves()).toBeGreaterThan(0)
  })

  test("a box redrawn while not displayed keeps no height of its own, so it is not 2px tall once shown", () => {
    // happy-dom gives every element a box; a display:none one has none in a browser. The prototype
    // is shared by every Window in the process, so it is put back or other test files inherit it.
    const t = setup()
    const proto = t.w.HTMLTextAreaElement.prototype, rects = proto.getClientRects
    proto.getClientRects = () => []
    try {
      t.write("Sent from the panel")
      t.press("discuss")
      expect(t.box().style.height).toBe("")
    } finally {
      proto.getClientRects = rects
    }
  })

  test("text in the box that was not sent is a draft, kept across a redraw", () => {
    const t = setup()
    t.write("half a thought")
    expect(t.root.querySelector(".thr-draft .chip").textContent).toBe("draft")
    t.T.mount(t.root, "r:P1")
    expect(t.box().value).toBe("half a thought")
  })

  test("an empty box sends nothing", () => {
    const t = setup()
    t.press("reword")
    expect(t.sent).toHaveLength(0)
    expect(t.root.querySelectorAll(".thr-e")).toHaveLength(0)
  })

  test("Ctrl+Enter sends with the first action, Enter alone is a new line", () => {
    const t = setup()
    t.write("line one")
    t.box().dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    expect(t.sent).toHaveLength(0)
    t.box().dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0].intent).toBe("discuss")
  })

  test("Ctrl+Shift+Enter is left to the page (its Send, or copy my answers); Shift+Enter is a new line (#282)", () => {
    const t = setup()
    const heard: KeyboardEvent[] = []
    t.w.document.addEventListener("keydown", (e: any) => heard.push(e))
    t.write("for the page")
    for (const k of [{ ctrlKey: true, shiftKey: true }, { metaKey: true, shiftKey: true }, { shiftKey: true }]) {
      const ev = new t.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...k })
      t.box().dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(false)
    }
    expect(t.sent).toHaveLength(0)
    expect(heard).toHaveLength(3)
    expect(t.box().value).toBe("for the page")
  })
})

describe("threads: an answer shows only under the entry its to names", () => {
  const answer = (to: string, html = "<p>Yes.</p>", id = "a1") => ({ "r:P1": [{ id, to, html }] })

  test("the answer whose to opens the entry's words sits under it, and the entry reads answered", () => {
    const t = setup({ answers: answer("should this cover") })
    t.write("Should this cover zome calls too?")
    t.press("discuss")
    const e = t.root.querySelector(".thr-e")
    expect(e.querySelector(".thr-ans").innerHTML).toBe("<p>Yes.</p>")
    expect(e.querySelector(".chip").textContent).toBe("answered")
  })

  test("an answer to other words, or with no to, shows nowhere", () => {
    const t = setup({ answers: { "r:P1": [{ id: "a1", to: "something else", html: "<p>A</p>" }, { id: "a2", to: "", html: "<p>B</p>" }] } })
    t.write("Should this cover zome calls too?")
    t.press("discuss")
    expect(t.root.querySelectorAll(".thr-ans")).toHaveLength(0)
    expect(t.root.querySelector(".chip").textContent).toBe("sent")
  })
})

describe("threads: clear, taken and export", () => {
  test("✓ clear drops the answered entry, keeps its answer hidden after a redraw, and forgets it was sent", () => {
    const t = setup({ answers: { "r:P1": [{ id: "a1", to: "should", html: "<p>Yes.</p>" }] } })
    t.write("Should this cover zome calls too?")
    t.press("discuss")
    const key = t.sent[0].key
    t.T.take([{ key, text: "Should this cover zome calls too?" }])
    expect(t.st.taken[key]).toBe("Should this cover zome calls too?")
    t.root.querySelector("[data-clear]").click()
    expect(t.root.querySelectorAll(".thr-e")).toHaveLength(0)
    expect(t.st.taken[key]).toBeUndefined()
    t.T.mount(t.root, "r:P1")
    expect(t.root.querySelectorAll(".thr-ans")).toHaveLength(0)
    expect(t.st.threads["r:P1"].cleared).toEqual(["a1"])
  })

  test("only an answered entry can be cleared", () => {
    const t = setup()
    t.write("no answer yet")
    t.press("discuss")
    expect(t.root.querySelector("[data-clear]")).toBeNull()
  })

  test("items lists what a send would carry now, and take marks it so it is not carried again", () => {
    const t = setup()
    t.write("first")
    t.press("discuss")
    expect(t.T.items().map((i: any) => i.text)).toEqual(["first"])
    t.T.take(t.T.items())
    expect(t.T.items()).toEqual([])
  })

  test("the export groups entries under each action's heading, labelled by their anchor", () => {
    const t = setup()
    t.write("Cover zome calls?")
    t.press("discuss")
    t.write("Every route names its caller")
    t.press("reword")
    expect(t.T.exportMd()).toBe("## Discuss with me\n\n- **Row r:P1**: Cover zome calls?\n\n## Proposed rewordings\n\n- **Row r:P1**: Every route names its caller\n")
  })

  test("one intent can carry a label and a heading per site, as the PR board needs", () => {
    const t = setup({ actions: [{ intent: "review", label: "↻ Improve the finding", heading: "Improve these findings" }, { intent: "review", label: "＋ Add to review", heading: "Add to the review" }] })
    expect([...t.root.querySelectorAll("[data-act]")].map((b: any) => b.textContent)).toEqual(["↻ Improve the finding", "＋ Add to review"])
    t.write("tighten this")
    t.root.querySelectorAll("[data-act]")[1].click()
    expect(t.sent[0]).toMatchObject({ intent: "review", action: 1 })
    expect(t.T.exportMd()).toContain("## Add to the review")
    expect(t.T.exportMd()).not.toContain("Improve these findings")
  })
})

describe("threads on the server: answers parsed from a board-threads block", () => {
  const known = new Set(["r:P1", "r:P2"])

  test("answers group by anchor, render as markdown, and carry a revised wording when there is one", () => {
    const a = parseThreadAnswers([{ on: "r:P1", to: "Should this", text: "Yes, **both**." }, { on: "r:P2", to: "Every route", text: "Agreed.", revised: "Every route names its caller" }], 10, known)
    expect(Object.keys(a)).toEqual(["r:P1", "r:P2"])
    expect(a["r:P1"]![0]!.html).toContain("<strong>both</strong>")
    expect(a["r:P2"]![0]!.revised).toBe("Every route names its caller")
  })

  test("an answer's id comes from its words, not its place, so reordering keeps a cleared answer cleared", () => {
    const one = parseThreadAnswers([{ on: "r:P1", to: "a", text: "x" }, { on: "r:P1", to: "b", text: "y" }], 1, known)
    const two = parseThreadAnswers([{ on: "r:P1", to: "b", text: "y" }, { on: "r:P1", to: "a", text: "x" }], 1, known)
    expect(one["r:P1"]!.find((x) => x.to === "a")!.id).toBe(two["r:P1"]!.find((x) => x.to === "a")!.id)
  })

  test("an answer on an anchor the board does not have fails the build, naming it and the line", () => {
    expect(() => parseThreadAnswers([{ on: "r:P9", to: "a", text: "x" }], 42, known)).toThrow(ThreadsError)
    expect(() => parseThreadAnswers([{ on: "r:P9", to: "a", text: "x" }], 42, known)).toThrow(/board-threads at line 42: item 1: r:P9 is not on this board/)
  })

  test("an answer without to or text fails the build", () => {
    expect(() => parseThreadAnswers([{ on: "r:P1", text: "x" }], 3, known)).toThrow(/item 1: to is required/)
    expect(() => parseThreadAnswers([{ on: "r:P1", to: "a" }], 3, known)).toThrow(/item 1: text is required/)
  })
})

describe("threads: per-anchor actions and a second mount", () => {
  test("an anchor offers only its actions, and Ctrl+Enter uses the first of them", () => {
    const w = new Window({ url: "http://localhost/t.html" }) as any
    w.document.write('<div id="a"></div>')
    new Function("window", "document", SHARED + "\n" + THREADS)(w, w.document)
    const st: any = {}, sent: any[] = []
    const T = w.NB.threads.create({ state: () => st, save() {}, answers: {}, actions: [{ intent: "discuss", label: "D", heading: "HD" }, { intent: "reword", label: "R", heading: "HR" }], actionsFor: (a: string) => (a.startsWith("q:") ? [0] : [1, 0]), send: (i: any) => sent.push(i), label: (a: string) => a })
    const root = w.document.getElementById("a")
    T.mount(root, "q:Q1")
    expect([...root.querySelectorAll("[data-act]")].map((b: any) => b.dataset.act)).toEqual(["discuss"])
    T.mount(root, "r:P1")
    const box = root.querySelector("textarea.thr-in")
    box.value = "x"; box.dispatchEvent(new w.Event("input", { bubbles: true }))
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))
    expect(sent[0].intent).toBe("reword")
  })

  test("changed hears a send and a clear, with the anchor and the mount it came from", () => {
    const w = new Window({ url: "http://localhost/t.html" }) as any
    w.document.write('<div id="a"></div>')
    new Function("window", "document", SHARED + "\n" + THREADS)(w, w.document)
    const st: any = {}, heard: string[] = []
    const T = w.NB.threads.create({ state: () => st, save() {}, answers: { "r:P1": [{ id: "a1", to: "x", html: "ok" }] }, actions: [{ intent: "discuss", label: "D", heading: "HD" }], send() {}, label: (a: string) => a, changed: (a: string) => heard.push(a) })
    const root = w.document.getElementById("a")
    T.mount(root, "r:P1")
    const box = root.querySelector("textarea.thr-in")
    box.value = "x"; box.dispatchEvent(new w.Event("input", { bubbles: true }))
    root.querySelector("[data-act]").click()
    root.querySelector("[data-clear]").click()
    expect(heard).toEqual(["r:P1", "r:P1"])
  })
})

describe("threads: a box closed by the reader (pm#101)", () => {
  function closable() {
    const w = new Window({ url: "http://localhost/t.html" }) as any
    w.document.write('<div id="root"></div>')
    new Function("window", "document", SHARED + "\n" + THREADS)(w, w.document)
    const st: any = { threads: {}, taken: {} }
    const closed: any[] = []
    const T = w.NB.threads.create({ state: () => st, save() {}, answers: {}, actions: [{ intent: "discuss", label: "Discuss", heading: "Discuss" }], send() {}, label: (a: string) => a, close: (anchor: string, draft: string) => closed.push([anchor, draft]) })
    const root = w.document.getElementById("root")
    T.mount(root, "f:a.ts#R1")
    return { w, st, root, closed }
  }
  test("× on an empty box hands the template an empty draft and leaves no thread in the state", () => {
    const t = closable()
    t.root.querySelector(".thr-x").click()
    expect(t.closed).toEqual([["f:a.ts#R1", ""]])
    expect("f:a.ts#R1" in t.st.threads).toBe(false)
  })
  test("Esc on a written box hands the template its words", () => {
    const t = closable()
    const box = t.root.querySelector("textarea.thr-in")
    box.value = "kept"
    box.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    box.dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(t.closed).toEqual([["f:a.ts#R1", "kept"]])
  })
  test("typing into an empty box puts the draft chip in the header row beside its ×, where a redraw puts it", () => {
    const t = closable()
    const box = t.root.querySelector("textarea.thr-in")
    box.value = "a word"
    box.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    expect(t.root.querySelector(".thr-dh > .chip.draft")).not.toBeNull()
    expect(t.root.querySelectorAll(".thr-draft .chip").length).toBe(1)
  })
  test("× on a thread with a sent entry keeps the thread and its entry", () => {
    const t = closable()
    t.st.threads["f:a.ts#R1"] = { entries: [{ id: "e1", text: "said", action: 0, at: 1 }], draft: "", cleared: [] }
    t.root.querySelector(".thr-x").click()
    expect(t.st.threads["f:a.ts#R1"].entries.map((e: any) => e.text)).toEqual(["said"])
  })
  test("a board that gives no close hook shows no × and no Cancel", () => {
    const t = setup()
    expect(t.root.querySelector(".thr-x, .thr-cancel")).toBeNull()
  })
})

// #264 A: what the PR board needs to sit on this module, each one opt-in, so a template that asks for none of it draws
// exactly what it drew before
describe("threads for a template that keeps more per thread (#264 A)", () => {
  function setup2(extra: Record<string, unknown>) {
    const w = new Window({ url: "http://localhost/t.html" }) as any
    w.document.write('<div id="root"></div>')
    new Function("window", "document", SHARED + "\n" + THREADS)(w, w.document)
    const st: any = { threads: {}, taken: {} }, sent: any[] = [], closed: any[] = []
    const T = w.NB.threads.create({
      state: () => st, save: () => {}, answers: {}, send: (i: any) => sent.push(i), label: (a: string) => a,
      actions: [{ intent: "review", label: "Write it up", heading: "Write these up as review comments" }, { intent: "discuss", label: "Discuss", heading: "Discuss with me before the review" }],
      close: (a: string, d: string) => closed.push([a, d]),
      ...extra,
      answers: (extra as any).answers ?? {},
    })
    const root = w.document.getElementById("root")
    T.mount(root, "a.rs#R3")
    const write = (text: string) => { const b = root.querySelector("textarea.thr-in"); b.value = text; b.dispatchEvent(new w.Event("input", { bubbles: true })) }
    const press = (intent: string) => root.querySelector(`[data-act="${intent}"]`).click()
    return { w, st, T, root, sent, closed, write, press }
  }

  test("a thread keeps the template's metadata, merged by patch, and its head is drawn from it", () => {
    const t = setup2({ head: (_a: string, m: any) => `<div class="hd">lines ${m.start}–${m.line} · ${m.sev || "no severity"}</div>` })
    t.T.meta("a.rs#R3", { start: 3, line: 5, quote: "let y = x" })
    t.T.meta("a.rs#R3", { sev: "high" })
    t.T.mount(t.root, "a.rs#R3")
    expect(t.st.threads["a.rs#R3"].meta).toEqual({ start: 3, line: 5, quote: "let y = x", sev: "high" })
    expect(t.root.querySelector(".hd").textContent).toBe("lines 3–5 · high")
    t.T.meta("a.rs#R3", { sev: null })
    expect(t.T.meta("a.rs#R3").sev).toBeUndefined()
  })

  test("an entry's header carries the template's words, and a hidden entry is off the drawing but still sent", () => {
    const t = setup2({ entryHead: (_a: string, e: any) => `<span class="eh">${e.intent}</span>`, hide: (_a: string, e: any) => e.text === "taken into the review" })
    t.write("a plain note"); t.press("discuss")
    t.write("taken into the review"); t.press("review")
    const drawn = [...t.root.querySelectorAll(".thr-e .thr-you")].map((x: any) => x.textContent)
    expect(drawn).toEqual(["a plain note"])
    expect(t.root.querySelector(".thr-e .eh").textContent).toBe("discuss")
    expect(t.T.items().map((i: any) => i.text)).toEqual(["a plain note", "taken into the review"])
    expect(t.T.exportMd()).toContain("## Write these up as review comments\n\n- **a.rs#R3**: taken into the review")
  })

  test("an editable sent entry goes back in the box, and the next action rewrites it in place: same id, carried once more", () => {
    const t = setup2({ editable: true })
    t.write("first words"); t.press("review")
    const id = t.st.threads["a.rs#R3"].entries[0].id, key = t.sent[0].key
    t.T.take([{ key, text: "first words" }])
    expect(t.T.items()).toEqual([])
    t.root.querySelector(`[data-edit="${id}"]`).click()
    expect(t.root.querySelector("textarea.thr-in").value).toBe("first words")
    // the entry being edited is not drawn twice: it is in the box
    expect(t.root.querySelectorAll(".thr-e")).toHaveLength(0)
    t.write("better words"); t.press("discuss")
    const e = t.st.threads["a.rs#R3"].entries
    expect(e).toHaveLength(1)
    expect(e[0]).toMatchObject({ id, text: "better words", intent: "discuss" })
    expect(t.T.items()).toEqual([{ key, text: "better words" }])
  })

  test("closing an edit cancels it: the entry stays as sent and the thread's own draft is untouched; closing a draft parks it", () => {
    const t = setup2({ editable: true })
    t.write("sent words"); t.press("review")
    expect(t.T.edit(t.root, "a.rs#R3", t.st.threads["a.rs#R3"].entries[0].id)).toBe(true)
    expect(t.root.querySelector("textarea.thr-in").value).toBe("sent words")
    t.write("half an edit")
    t.root.querySelector("[data-close]").click()
    expect(t.st.threads["a.rs#R3"].entries[0].text).toBe("sent words")
    expect(t.st.threads["a.rs#R3"].editing).toBeUndefined()
    expect(t.st.threads["a.rs#R3"].draft).toBe("")
    // a draft closed outside an edit is parked for when the line opens again
    t.T.mount(t.root, "a.rs#R3"); t.write("a parked draft")
    t.root.querySelector("[data-close]").click()
    t.T.mount(t.root, "a.rs#R3")
    expect(t.root.querySelector("textarea.thr-in").value).toBe("a parked draft")
    expect(t.closed.at(-1)).toEqual(["a.rs#R3", "a parked draft"])
  })

  test("a thread holding only its metadata is kept on close, so a block's range survives an empty box", () => {
    const t = setup2({})
    t.T.meta("a.rs#R3", { start: 3, line: 5 })
    t.root.querySelector("[data-close]").click()
    expect(t.st.threads["a.rs#R3"].meta).toEqual({ start: 3, line: 5 })
  })

  test("an edit belongs to its mount and is never stored: a reload and a second mount of the anchor see the entry", () => {
    const t = setup2({ editable: true })
    t.write("sent"); t.press("review")
    const id = t.st.threads["a.rs#R3"].entries[0].id
    t.root.querySelector(`[data-edit="${id}"]`).click()
    expect(t.st.threads["a.rs#R3"].editing).toBeUndefined()
    // a second mount of the same anchor still shows the entry, and a send there is a new entry, never a rewrite
    const other = t.w.document.createElement("div"); t.w.document.body.appendChild(other)
    t.T.mount(other, "a.rs#R3")
    expect(other.querySelectorAll(".thr-e")).toHaveLength(1)
    const ob = other.querySelector("textarea.thr-in"); ob.value = "from the other mount"; ob.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    other.querySelector('[data-act="discuss"]').click()
    expect(t.st.threads["a.rs#R3"].entries.map((e: any) => e.text)).toEqual(["sent", "from the other mount"])
    // a fresh mount, as after a reload, draws every entry
    const fresh = t.w.document.createElement("div"); t.T.mount(fresh, "a.rs#R3")
    expect(fresh.querySelectorAll(".thr-e")).toHaveLength(2)
  })

  test("an edit's words stay with the mount: never the stored draft, never sent as a draft, gone on reload", () => {
    const t = setup2({ editable: true, draftsLeave: "Line comments" })
    t.write("sent once"); t.press("review")
    t.T.take(t.T.items())
    t.write("a separate draft")
    t.T.edit(t.root, "a.rs#R3", t.st.threads["a.rs#R3"].entries[0].id)
    expect(t.root.querySelector("textarea.thr-in").value).toBe("sent once")
    t.write("sent once, edited")
    // the thread's draft is still its own, and only it leaves as a draft
    expect(t.st.threads["a.rs#R3"].draft).toBe("a separate draft")
    expect(t.T.items().map((i: any) => i.text)).toEqual(["a separate draft"])
    // a reload forgets the edit
    const fresh = t.w.document.createElement("div"); t.T.mount(fresh, "a.rs#R3")
    expect(fresh.querySelector("textarea.thr-in").value).toBe("a separate draft")
    // pressing in the editing mount rewrites the entry and keeps the separate draft
    t.press("review")
    expect(t.st.threads["a.rs#R3"].entries[0].text).toBe("sent once, edited")
    expect(t.st.threads["a.rs#R3"].draft).toBe("a separate draft")
  })

  test("Ctrl+Enter during an edit keeps the entry's own action", () => {
    const t = setup2({ editable: true })
    t.write("let us talk"); t.press("discuss")
    const id = t.st.threads["a.rs#R3"].entries[0].id
    t.T.edit(t.root, "a.rs#R3", id)
    t.write("let us talk more")
    t.root.querySelector("textarea.thr-in").dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    expect(t.st.threads["a.rs#R3"].entries[0]).toMatchObject({ id, text: "let us talk more", intent: "discuss" })
    expect(t.T.exportMd()).toContain("## Discuss with me before the review")
  })

  test("a rewrite clears the answers the old words had, and an unchanged close parks nothing", () => {
    const w0 = setup2({ editable: true, answers: { "a.rs#R3": [{ id: "a1", to: "why not", html: "<p>because</p>" }] } })
    w0.write("why not a map?"); w0.press("discuss")
    expect(w0.root.querySelector(".thr-ans")).not.toBeNull()
    const id = w0.st.threads["a.rs#R3"].entries[0].id
    w0.T.edit(w0.root, "a.rs#R3", id); w0.write("why not a map at all?"); w0.press("discuss")
    expect(w0.st.threads["a.rs#R3"].cleared).toContain("a1")
    expect(w0.root.querySelector(".thr-ans")).toBeNull()
    // an edit closed with the same words, a trailing space aside, parks no duplicate draft
    w0.T.edit(w0.root, "a.rs#R3", id); w0.write("why not a map at all? ")
    w0.root.querySelector("[data-close]").click()
    expect(w0.st.threads["a.rs#R3"].draft).toBe("")
  })

  test("a metadata emptied by its patches is gone, and the empty thread is forgotten on close", () => {
    const t = setup2({})
    t.T.meta("a.rs#R3", { sev: "high" }); t.T.meta("a.rs#R3", { sev: null })
    expect(t.st.threads["a.rs#R3"].meta).toBeUndefined()
    t.root.querySelector("[data-close]").click()
    expect(t.st.threads["a.rs#R3"]).toBeUndefined()
  })

  test("a hidden entry's answers are the template's to draw, through answersOf; T.esc escapes for head and entryHead", () => {
    const holder: any = {}
    const t = setup2({ hide: () => true, answers: { "a.rs#R3": [{ id: "a1", to: "in review", html: "<p>ok</p>" }] }, head: (_a: string, m: any) => `<b class="q">${holder.T ? holder.T.esc(m.quote || "") : ""}</b>` })
    holder.T = t.T
    t.write("in review now"); t.press("review")
    const e = t.st.threads["a.rs#R3"].entries[0]
    expect(t.root.querySelector(".thr-ans")).toBeNull()
    expect(t.T.answersOf("a.rs#R3", e).map((x: any) => x.id)).toEqual(["a1"])
    t.T.meta("a.rs#R3", { quote: '<img src=x onerror="alert(1)">' }); t.T.mount(t.root, "a.rs#R3")
    expect(t.root.querySelector(".q img")).toBeNull()
    expect(t.root.querySelector(".q").textContent).toBe('<img src=x onerror="alert(1)">')
  })

  test("a thread that cannot be edited keeps a draft identical to an entry already sent, across mounts (pm#71)", () => {
    const t = setup2({})
    t.write("+1"); t.press("review")
    t.write("+1")
    expect(t.st.threads["a.rs#R3"].draft).toBe("+1")
    const again = t.w.document.createElement("div"); t.T.mount(again, "a.rs#R3")
    expect(t.st.threads["a.rs#R3"].draft).toBe("+1")
    expect(again.querySelector("textarea.thr-in").value).toBe("+1")
  })

  test("draftsLeave: a typed draft leaves with Send under its heading, with no action pressed, once per wording", () => {
    const t = setup2({ draftsLeave: "Line comments" })
    t.write("typed, not pressed")
    expect(t.T.items()).toEqual([{ key: "t:a.rs#R3:draft", text: "typed, not pressed" }])
    expect(t.T.exportMd()).toBe("## Line comments\n\n- **a.rs#R3**: typed, not pressed\n")
    t.T.take(t.T.items())
    expect(t.T.items()).toEqual([])
    expect(t.T.exportMd()).toBe("")
    t.write("typed, then changed")
    expect(t.T.items()).toEqual([{ key: "t:a.rs#R3:draft", text: "typed, then changed" }])
    // a pressed action still makes an entry, under its own heading, and empties the draft
    t.press("discuss")
    expect(t.T.exportMd()).toBe("## Discuss with me before the review\n\n- **a.rs#R3**: typed, then changed\n")
  })

  test("draftsLeave: an action pressed on words that already left is the same comment, carried; an emptied box forgets", () => {
    const t = setup2({ draftsLeave: "Line comments" })
    t.write("one comment"); t.T.take(t.T.items())
    t.press("review")
    // it left once as the draft; now it is an entry with its intent, already carried
    expect(t.T.items()).toEqual([])
    expect(t.T.exportMd()).toBe("")
    // the same words typed again after the box was emptied leave again
    t.write("again"); t.T.take(t.T.items()); t.write(""); t.write("again")
    expect(t.T.items().map((i: any) => i.text)).toEqual(["again"])
  })

  test("draftsLeave with editable: ✎ on a carried entry sends nothing, changed or not, until pressed", () => {
    const t = setup2({ draftsLeave: "Line comments", editable: true })
    t.write("sent and carried"); t.press("review"); t.T.take(t.T.items())
    expect(t.T.items()).toEqual([])
    t.T.edit(t.root, "a.rs#R3", t.st.threads["a.rs#R3"].entries[0].id)
    expect(t.T.items()).toEqual([])
    t.write("sent and carried, half edited")
    expect(t.T.items()).toEqual([])
    expect(t.T.exportMd()).toBe("")
  })

  test("draftsLeave: pressing changed words spends the draft, so its old words typed again leave again", () => {
    const t = setup2({ draftsLeave: "Line comments" })
    t.write("x"); t.T.take(t.T.items())
    t.write("x and y"); t.press("review"); t.T.take(t.T.items())
    t.write("x")
    expect(t.T.items().map((i: any) => i.text)).toEqual(["x"])
  })

  test("box and wrap: the template draws the box in its own markup and threads.js still reads it", () => {
    const seen: any[] = []
    const t = setup2({ wrap: "cbox-thr", box: (_a: string, ctx: any) => { seen.push(ctx); return `<div class="mybox"><textarea class="thr-in">${ctx.draft}</textarea>${ctx.offered.map((o: any) => `<button data-act="${o.intent}" data-i="${o.i}">${o.label}</button>`).join("")}<button data-close>×</button></div>` } })
    expect(t.root.querySelector(".thr")).toBeNull()
    expect(t.root.querySelector(".cbox-thr .mybox textarea.thr-in")).not.toBeNull()
    expect(t.root.querySelector(".thr-draft")).toBeNull()
    t.write("in my box"); t.press("review")
    expect(t.sent.map((x: any) => x.text)).toEqual(["in my box"])
    const last = seen.at(-1)
    expect(last.entry.text).toBe("in my box")
    expect(last.carried).toBe(false)
    expect(last.offered.map((o: any) => o.i)).toEqual([0, 1])
  })

  test("oneEntry: one comment per anchor; a press rewrites it, a send folds the draft into it, a close parks other words", () => {
    const t = setup2({ draftsLeave: "Line comments", oneEntry: true })
    const th = () => t.st.threads["a.rs#R3"]
    // typed and sent with the bar: the draft becomes the anchor's entry, carried, with no action
    t.write("first words"); t.T.take(t.T.items())
    expect(th().entries.map((e: any) => [e.text, e.action])).toEqual([["first words", -1]])
    expect(th().draft).toBe("")
    expect(t.T.items()).toEqual([])
    // opened again: the box holds the entry's words, which never leave as a draft
    t.T.open("a.rs#R3"); t.T.mount(t.root, "a.rs#R3")
    expect(t.root.querySelector("textarea.thr-in").value).toBe("first words")
    expect(t.T.items()).toEqual([])
    // changed, then closed: the other words are parked and leave with nothing
    t.write("second thoughts"); t.root.querySelector("[data-close]").click()
    expect(th().parked).toBe(true)
    expect(t.T.items()).toEqual([])
    // opened again: the parked words come back and leave again
    t.T.open("a.rs#R3"); t.T.mount(t.root, "a.rs#R3")
    expect(t.root.querySelector("textarea.thr-in").value).toBe("second thoughts")
    expect(t.T.items().map((i: any) => i.text)).toEqual(["second thoughts"])
    // pressed: the same entry is rewritten in place, with its intent, and nothing else stays behind
    t.press("discuss")
    expect(th().entries.map((e: any) => [e.text, e.intent])).toEqual([["second thoughts", "discuss"]])
    expect(t.T.items().map((i: any) => i.key)).toEqual([`t:a.rs#R3:${th().entries[0].id}`])
    // remove forgets the thread and its marks
    t.T.take(t.T.items()); t.T.remove("a.rs#R3")
    expect(t.st.threads["a.rs#R3"]).toBeUndefined()
    expect(Object.keys(t.st.taken)).toEqual([])
  })

  test("oneEntry: words typed after a send are not folded, they leave again", () => {
    const t = setup2({ draftsLeave: "Line comments", oneEntry: true })
    t.write("v1"); const sent = t.T.items(); t.write("v2"); t.T.take(sent)
    expect(t.st.threads["a.rs#R3"].entries).toEqual([])
    expect(t.T.items().map((i: any) => i.text)).toEqual(["v2"])
  })

  test("oneEntry: a closed fresh comment is parked; an empty one leaves no thread", () => {
    const t = setup2({ draftsLeave: "Line comments", oneEntry: true })
    t.write("unsent"); t.root.querySelector("[data-close]").click()
    expect(t.T.items()).toEqual([])
    t.T.open("a.rs#R3")
    expect(t.T.items().map((i: any) => i.text)).toEqual(["unsent"])
    t.T.mount(t.root, "a.rs#R3"); t.write(""); t.root.querySelector("[data-close]").click()
    expect(t.st.threads["a.rs#R3"]).toBeUndefined()
  })

  test("leavesOnceEntered: a note leaves only once pressed; a change after that leaves with Send, once (#264 C)", () => {
    const t = setup2({ leavesOnceEntered: true, oneEntry: true })
    const th = () => t.st.threads["a.rs#R3"]
    t.write("my note")
    expect(t.T.items()).toEqual([])
    t.press("review")
    expect(t.T.items().map((i: any) => i.text)).toEqual(["my note"])
    t.T.take(t.T.items())
    expect(t.T.items()).toEqual([])
    // opened again and changed: the new words leave with Send, no second press
    t.T.open("a.rs#R3"); t.T.mount(t.root, "a.rs#R3")
    expect(t.T.items()).toEqual([])
    t.write("my note, changed")
    expect(t.T.items().map((i: any) => [i.key, i.text])).toEqual([["t:a.rs#R3:draft", "my note, changed"]])
    // a send folds it into the same entry, keeping its action
    t.T.take(t.T.items())
    expect(th().entries.map((e: any) => [e.text, e.intent])).toEqual([["my note, changed", "review"]])
    expect(t.T.items()).toEqual([])
  })

  test("leavesOnceEntered without oneEntry: an entry makes the next draft count, under no heading of its own", () => {
    const t = setup2({ leavesOnceEntered: true })
    t.write("first"); t.press("discuss")
    t.write("second, typed")
    expect(t.T.items().map((i: any) => i.text).sort()).toEqual(["first", "second, typed"])
  })

  test("without draftsLeave a draft never leaves, as before", () => {
    const t = setup2({})
    t.write("only a draft")
    expect(t.T.items()).toEqual([])
    expect(t.T.exportMd()).toBe("")
  })

  test("a template that asks for none of it draws and stores exactly what it did before", () => {
    const t = setup2({})
    t.write("x"); t.press("review")
    t.write("a draft")
    expect(t.root.querySelector(".thr-edit, .hd, .eh")).toBeNull()
    t.T.mount(t.w.document.createElement("div"), "a.rs#R3")
    const th = t.st.threads["a.rs#R3"]
    expect(Object.keys(th).sort()).toEqual(["cleared", "draft", "entries"])
    expect(th.draft).toBe("a draft")
    expect(Object.keys(th.entries[0]).sort()).toEqual(["action", "at", "id", "intent", "text"])
  })
})

// The side panel's thread box is the live markdown box (mdlive.js). Its Ctrl+Enter reached nothing: the live box hands the
// page's keys to the textarea behind it as a copy that does not bubble, and the thread listened on the mount, bubbling
//.
describe("threads: the keyboard shortcut works in the live markdown box", () => {
  async function live() {
    const t = setup()
    new Function("window", "document", MDLIVE)(t.w, t.w.document)
    t.w.NB.mdLive.attach(t.box(), {})
    await new Promise((r) => setTimeout(r, 0))
    const ta = t.box(), box = ta.__mdlive.box
    box.textContent = "Does this cover zome calls?"
    box.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    return { ...t, ta, live: box }
  }
  const key = (t: any, init: Record<string, unknown>) => t.live.dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, ...init }))

  test("Ctrl+Enter in the live box sends the thread message, and Cmd+Enter too", async () => {
    for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
      const t = await live()
      expect(t.ta.value).toBe("Does this cover zome calls?")
      key(t, init)
      expect(t.sent, JSON.stringify(init)).toHaveLength(1)
      expect(t.sent[0]).toMatchObject({ anchor: "r:P1", text: "Does this cover zome calls?" })
    }
  })

  test("Enter and Shift+Enter send nothing: they are a new line", async () => {
    const t = await live()
    key(t, {})
    key(t, { shiftKey: true })
    expect(t.sent).toHaveLength(0)
  })
})
