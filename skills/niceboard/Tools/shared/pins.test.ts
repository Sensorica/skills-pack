import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Window } from "happy-dom"
import { PLACE_JS } from "./place.ts"
import { PINS_CSS, PINS_JS, pinButtonHtml, pinPopHtml, pinsLayerHtml } from "./pins.ts"
import { CHROME_SCRIPT } from "./chrome.ts"

// shared/pins.js is the brainstorm's comment system, lifted out of BoardRuntime.js. The brainstorm is its test in
// Board.test.ts and Live.test.ts (unchanged); these tests drive the module alone, on a page that declares four things:
// what is pickable, how it is keyed, where an element is now, and the words that say where it is.
// the shared page helpers, then NB.t with its dictionary: the chrome words every script asks for by key
const SHARED = readFileSync(join(import.meta.dir, "page.js"), "utf8") + "\n" + CHROME_SCRIPT + "\n" + readFileSync(join(import.meta.dir, "i18n.js"), "utf8")

type Opts = { state?: any; extra?: boolean; away?: (el: any) => boolean; wordsOf?: boolean; items?: string; after?: string; partSel?: string }
function setup(opts: Opts = {}) {
  const w = new Window({ url: "http://localhost/p.html" }) as any
  w.document.write(`<nav class="bar">${pinButtonHtml()}</nav>${pinsLayerHtml()}${pinPopHtml()}<div id="toast"></div>
<main>${opts.items ?? '<p class="item" data-id="a">first item</p><p class="item" data-id="b">second item</p><p class="item" data-id="c">third item</p>'}<p id="plain">not pickable</p></main>${opts.after ?? ""}`)
  new Function("window", "document", PLACE_JS + "\n" + SHARED + "\n" + PINS_JS)(w, w.document)
  const st: any = opts.state ?? {}
  let saves = 0
  const orphans: any[] = [{ q: "A card", note: "kept" }]
  const find = (id: string) => w.document.querySelector(`.item[data-id="${id}"]`)
  const P = w.NB.pins.create({
    state: () => st, save: () => { saves++ }, fit: () => {}, key: "brainstorm:p.html:v1",
    pickable: (t: any) => (t && t.closest ? t.closest(".item") : null),
    anchorOf: (el: any) => ({ z: "page", key: "i:" + el.dataset.id }),
    element: (pin: any) => { const el = pin.a && pin.a.key ? find(pin.a.key.slice(2)) : null; if (el) delete pin.moved; else pin.moved = true; return el },
    whereOf: (el: any) => ({ zone: "List", label: el.textContent }),
    ...(opts.wordsOf ? { wordsOf: (p: any) => ({ zone: p.where, label: p.label }) } : {}),
    ...(opts.away ? { away: opts.away } : {}),
    ...(opts.partSel ? { partSel: opts.partSel } : {}),
    ...(opts.extra ? { extra: { count: () => orphans.length, rows: (tray: any) => { const r = w.document.createElement("p"); r.className = "extra-row"; r.textContent = "card: " + orphans[0].q; tray.appendChild(r) }, handOver: () => ({ lines: ["- extra line"], settle: () => orphans.splice(0) }) } } : {}),
  })
  P.start()
  const d = w.document
  const press = (key: string, init: object = {}) => d.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))
  const click = (el: any) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
  const pop = d.getElementById("pinpop")
  const ta = pop.querySelector("textarea")
  const write = (text: string) => { ta.value = text; ta.dispatchEvent(new w.Event("input", { bubbles: true })) }
  const saveKey = () => ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
  const pick = (id: string) => { P.setPicking(true); click(find(id)) }
  return { w, d, st, P, find, press, click, pop, ta, write, saveKey, pick, saves: () => saves, orphans }
}

describe("pins: picking", () => {
  test("the bar's button toggles picking, its words and its key change, and Esc ends it", () => {
    const t = setup()
    const b = t.d.getElementById("pinMode")
    expect(b.querySelector(".l").textContent).toBe("comment on…")
    t.click(b)
    expect(t.d.body.classList.contains("picking")).toBe(true)
    expect(b.querySelector(".l").textContent).toBe("pick a part…")
    expect(b.querySelector("kbd").textContent).toBe("Esc")
    const e: any = { key: "Escape" }
    expect(t.P.escape(e)).toBe(true)
    expect(e.dvKept).toBe(true)
    expect(t.d.body.classList.contains("picking")).toBe(false)
    expect(b.querySelector("kbd").textContent).toBe("c")
  })

  test("a click on a pickable element opens the box on it and ends picking; a click on nothing pickable passes through", () => {
    const t = setup()
    t.P.setPicking(true)
    let reached = 0
    t.d.getElementById("plain").addEventListener("click", () => reached++)
    t.click(t.d.getElementById("plain"))
    expect(reached).toBe(1)
    expect(t.pop.classList.contains("on")).toBe(false)
    t.click(t.find("b"))
    expect(t.pop.classList.contains("on")).toBe(true)
    expect(t.pop.querySelector(".pp-where").textContent).toBe("On List: “second item”")
    expect(t.find("b").classList.contains("pin-target")).toBe(true)
    expect(t.d.body.classList.contains("picking")).toBe(false)
  })

  test("the pick swallows the click: what the element does on a click does not happen", () => {
    const t = setup()
    let reached = 0
    t.find("a").addEventListener("click", () => reached++)
    t.pick("a")
    expect(reached).toBe(0)
  })

  test("Esc closes the box after it ends picking, and says nothing when there is nothing to close", () => {
    const t = setup()
    t.pick("a")
    expect(t.P.isOpen()).toBe(true)
    expect(t.P.escape({})).toBe(true)
    expect(t.P.isOpen()).toBe(false)
    expect(t.P.escape({})).toBe(false)
  })
})

describe("pins: the box and the stored shape", () => {
  test("Ctrl+Enter saves a pin in the brainstorm's shape, numbered on the page", () => {
    const t = setup()
    t.pick("b")
    t.write("mind this")
    t.saveKey()
    expect(t.pop.classList.contains("on")).toBe(false)
    expect(t.st.pins).toHaveLength(1)
    const pin = t.st.pins[0]
    expect(Object.keys(pin).sort()).toEqual(["a", "id", "label", "text", "where"])
    expect(pin).toMatchObject({ a: { z: "page", key: "i:b" }, where: "List", label: "second item", text: "mind this" })
    expect(pin.id).toMatch(/^p[0-9a-z]+$/)
    const btn = t.d.querySelector("#pins .pin")
    expect(btn.textContent).toBe("1")
    expect(btn.dataset.id).toBe(pin.id)
    expect(t.saves()).toBeGreaterThan(0)
  })

  test("Cmd+Enter, the save button, and a click elsewhere with text typed all keep the comment", () => {
    const t = setup()
    t.pick("a"); t.write("one"); t.ta.dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }))
    t.pick("b"); t.write("two"); t.click(t.pop.querySelector('[data-act="save"]'))
    t.pick("c"); t.write("three"); t.click(t.d.getElementById("plain"))
    expect(t.st.pins.map((p: any) => p.text)).toEqual(["one", "two", "three"])
  })

  test("a pin opens its comment again; saving an emptied box deletes it; delete deletes it", () => {
    const t = setup()
    t.pick("a"); t.write("first"); t.saveKey()
    t.pick("b"); t.write("second"); t.saveKey()
    t.click(t.d.querySelectorAll("#pins .pin")[0])
    expect(t.ta.value).toBe("first")
    t.write("first, edited"); t.saveKey()
    expect(t.st.pins[0].text).toBe("first, edited")
    t.click(t.d.querySelectorAll("#pins .pin")[1])
    t.click(t.pop.querySelector('[data-act="del"]'))
    expect(t.st.pins.map((p: any) => p.text)).toEqual(["first, edited"])
    t.click(t.d.querySelector("#pins .pin"))
    t.write("")
    t.click(t.pop.querySelector('[data-act="save"]'))
    expect(t.st.pins).toHaveLength(0)
  })

  test("what is being typed is kept as a draft on every keystroke, dropped on close, and given back by start()", () => {
    const t = setup()
    t.pick("c"); t.write("half a thou")
    expect(t.st.draft).toMatchObject({ a: { key: "i:c" }, where: "List", label: "third item", text: "half a thou" })
    const again = setup({ state: JSON.parse(JSON.stringify(t.st)) })
    expect(again.pop.classList.contains("on")).toBe(true)
    expect(again.ta.value).toBe("half a thou")
    expect(again.find("c").classList.contains("pin-target")).toBe(true)
    t.P.close()
    expect(t.st.draft).toBeUndefined()
  })

  test("the box remembers where it was put for the rest of the session, and a double-click on its header puts it back", () => {
    const t = setup()
    t.pick("a")
    const grip = t.pop.querySelector(".pp-where")
    const ev = (type: string, x: number, y: number) => grip.dispatchEvent(new t.w.PointerEvent(type, { pointerId: 1, button: 0, clientX: x, clientY: y, bubbles: true, cancelable: true }))
    ev("pointerdown", 10, 10); ev("pointermove", 200, 150); ev("pointerup", 200, 150)
    const x = t.pop.style.left, y = t.pop.style.top
    expect(JSON.parse(t.w.sessionStorage.getItem("brainstorm:p.html:v1:pop"))).toMatchObject({ x: parseFloat(x), y: parseFloat(y) })
    t.P.close(); t.pick("b")
    expect([t.pop.style.left, t.pop.style.top]).toEqual([x, y])
    grip.dispatchEvent(new t.w.MouseEvent("dblclick", { bubbles: true, cancelable: true }))
    expect(t.w.sessionStorage.getItem("brainstorm:p.html:v1:pop")).toBeNull()
  })
})

describe("pins: lost, away and the tray", () => {
  const lost = (key: string) => ({ id: "p1", a: { z: "page", key }, where: "List", label: "an old item", text: "left on a gone item" })

  test("a pin whose element is nowhere goes to the tray with its words, editable and deletable", () => {
    const t = setup({ state: { pins: [lost("i:gone")], taken: {} } })
    const tray = t.d.getElementById("pinTray")
    expect(tray.querySelector("h2").textContent).toContain("Comments whose place changed (1)")
    expect(tray.querySelector(".tray-where").textContent).toBe("1. On List: “an old item”")
    expect(t.d.querySelector("#pins .pin").style.display).toBe("none")
    const box = tray.querySelector("textarea")
    box.value = "edited in the tray"; box.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    expect(t.st.pins[0].text).toBe("edited in the tray")
    expect(t.P.exportLines(false).lines.join("\n")).toContain("On **List**, “an old item” (no longer on the board): edited in the tray")
    t.click(tray.querySelector(".tray-del"))
    expect(t.st.pins).toHaveLength(0)
    expect(t.d.getElementById("pinTray")).toBeNull()
  })

  test("a pin whose element is only away is hidden, not lost", () => {
    const t = setup({ state: { pins: [lost("i:a")], taken: {} }, away: (el) => el.dataset.id === "a" })
    expect(t.d.getElementById("pinTray")).toBeNull()
    expect(t.d.querySelector("#pins .pin").style.display).toBe("none")
  })

  test("the template's own rows join the tray, and take into account hands everything over, then settles", () => {
    const t = setup({ state: { pins: [lost("i:gone")], taken: {} }, extra: true })
    const tray = t.d.getElementById("pinTray")
    expect(tray.querySelector("h2").textContent).toContain("(2)")
    expect(tray.querySelector(".extra-row").textContent).toBe("card: A card")
    const sent: string[] = []
    let finish: Function = () => {}
    t.w.liveHandOver = (txt: string, done: Function) => { sent.push(txt); finish = done }
    t.click(tray.querySelector(".tray-take"))
    expect(sent[0]).toContain("## Comments whose place changed: take into account, then clean up")
    expect(sent[0]).toContain("- 1. [p1] On List, “an old item”: left on a gone item")
    expect(sent[0]).toContain("- extra line")
    finish(null, "received")
    expect(t.st.pins).toHaveLength(0)
    expect(t.orphans).toHaveLength(0)
    expect(t.d.getElementById("pinTray")).toBeNull()
  })

  test("without the live server the hand-over goes to the clipboard", async () => {
    const t = setup({ state: { pins: [lost("i:gone")], taken: {} } })
    let copied = ""
    Object.defineProperty(t.w.navigator, "clipboard", { value: { writeText: (s: string) => { copied = s; return Promise.resolve() } }, configurable: true })
    const b = t.d.querySelector(".tray-take")
    t.click(b)
    expect(copied).toContain("left on a gone item")
  })
})

describe("pins: what leaves, taken", () => {
  test("exportLines is the brainstorm's section: the heading, one numbered line per pin, newlines indented", () => {
    const t = setup()
    t.pick("a"); t.write("line one\nline two"); t.saveKey()
    const { lines, skipped } = t.P.exportLines(false)
    expect(skipped).toBe(0)
    expect(lines[0]).toBe("")
    expect(lines[1]).toBe("### Comments I pinned on the board")
    expect(lines[2]).toMatch(/^- 1\. \[p[0-9a-z]+\] On \*\*List\*\*, “first item”: line one\n {2}line two$/)
    expect(t.P.exportLines(false).lines).toHaveLength(3)
    expect(setup().P.exportLines(false)).toEqual({ lines: [], skipped: 0 })
  })

  test("wordsOf keeps the stored words in the line when the page's words differ", () => {
    const t = setup({ wordsOf: true })
    t.pick("a"); t.write("note"); t.saveKey()
    t.find("a").textContent = "first item, reworded"
    expect(t.P.exportLines(false).lines[2]).toContain("“first item”")
    const plain = setup()
    plain.pick("a"); plain.write("note"); plain.saveKey()
    plain.find("a").textContent = "first item, reworded"
    expect(plain.P.exportLines(false).lines[2]).toContain("“first item, reworded”")
  })

  test("items lists what a send carries; once taken, a pin is marked, held back, and counted as skipped; all brings it back", () => {
    const t = setup()
    t.pick("a"); t.write("one"); t.saveKey()
    t.pick("b"); t.write("two"); t.saveKey()
    const items = t.P.items()
    expect(items.map((i: any) => i.text)).toEqual(["one", "two"])
    t.st.taken[items[0].key] = items[0].text
    t.P.draw()
    expect(t.P.items().map((i: any) => i.text)).toEqual(["two"])
    expect(t.d.querySelectorAll("#pins .pin.taken")).toHaveLength(1)
    expect(t.P.exportLines(false).skipped).toBe(1)
    expect(t.P.exportLines(false).lines.join("\n")).not.toContain("one")
    expect(t.P.exportLines(true).lines.join("\n")).toContain("one")
    t.P.setEffects({ [items[0].key]: { text: "done in the board" } })
    expect(t.d.querySelector("#pins .pin.taken").title).toContain("taken: done in the board")
    expect(t.P.hasEffect(items[0].key)).toBe(true)
    // edited again, it is new again
    t.click(t.d.querySelectorAll("#pins .pin")[0]); t.write("one, edited"); t.saveKey()
    expect(t.P.items().map((i: any) => i.text)).toEqual(["one, edited", "two"])
  })

  // the user, 2026-10-30: no "send now" on a pin; a pinned comment leaves with the board's Send like the rest
  test("the comment box saves, deletes and closes, and offers no send of its own", () => {
    const t = setup()
    t.pick("c"); t.write("kept for the board's send")
    expect([...t.pop.querySelectorAll("[data-act]")].map((x: any) => x.dataset.act)).toEqual(["save", "del", "close"])
    t.click(t.pop.querySelector('[data-act="save"]'))
    expect(t.st.taken).toEqual({})
    expect(t.P.items().map((i: any) => i.text)).toEqual(["kept for the board's send"])
  })
})

describe("pins: the shared assets", () => {
  test("the markup helpers carry the ids the module looks for", () => {
    expect(pinButtonHtml()).toContain('id="pinMode"')
    expect(pinsLayerHtml()).toContain('id="pins"')
    expect(pinPopHtml()).toContain('id="pinpop"')
    expect(pinPopHtml()).not.toContain('data-act="send"')
  })

  test("the stylesheet holds the pins, the box and the tray, on the page's theme tokens only", () => {
    for (const sel of [".pin{", ".pins{", ".pinpop{", ".pinpop.on{", ".pin.taken{", ".pintray{", ".tray-item{", ".dv-pins{", ".pin-hover{", ".pin-target{"]) expect(PINS_CSS).toContain(sel)
    expect(PINS_CSS).toContain("font-family:var(--hand,inherit)")
  })

  test("no template carries its own copy of the pin system", () => {
    const here = import.meta.dir
    expect(readFileSync(join(here, "../Board.css"), "utf8")).not.toMatch(/(^|\n)\.(pin|pinpop|pintray|pins)[{ .:]/)
    const runtime = readFileSync(join(here, "../BoardRuntime.js"), "utf8")
    for (const gone of ["function placePins", "function openPop", "function drawTray", "function viewerTwin"]) expect(runtime).not.toContain(gone)
    expect(runtime).toContain("window.NB.pins.create")
    expect(readFileSync(join(here, "../architecture/architecture.js"), "utf8")).toContain("window.NB.pins.create")
  })
})

// The pin's number was white on every theme; on a dark theme's light accent that is 2.5:1, under WCAG AA's 4.5:1.
describe("pins: the number reads on the pin's colour in every theme", () => {
  const api = () => { const w = new Window() as any; new Function("window", "document", PLACE_JS + "\n" + SHARED + "\n" + PINS_JS)(w, w.document); return w.NB.pins }
  test("each theme's accent gets the ink that passes AA, white or the page's background", () => {
    const P = api()
    // [accent, page background]: the default theme dark and light, and three project themes whose dark accents are light
    for (const [accent, bg] of [["#7aa8d6", "#15161a"], ["#2f5d8a", "#f6f6f4"], ["#70acb6", "#212529"], ["#2f5d8a", "#0a0b0f"], ["#7e63cd", "#242c46"]]) {
      const f = P.parseColor(accent), b = P.parseColor(bg)
      const ink = P.inkFor(f, b) === "bg" ? b : [255, 255, 255]
      expect(P.contrast(f, ink)).toBeGreaterThanOrEqual(4.5)
    }
    expect(P.inkFor(P.parseColor("#7aa8d6"), P.parseColor("#15161a"))).toBe("bg")
    expect(P.inkFor(P.parseColor("#2f5d8a"), P.parseColor("#f6f6f4"))).toBe("white")
    expect(P.parseColor("rgb(122, 168, 214)")).toEqual([122, 168, 214])
    expect(P.parseColor("#abc")).toEqual([170, 187, 204])
  })

  test("the page sets the ink from its own theme on start, and again when the theme changes", () => {
    const t = setup()
    const css = t.d.createElement("style")
    css.textContent = ':root{--accent:#7aa8d6;--bg:#15161a;--ok:#2e7d32}:root[data-theme="light"]{--accent:#2f5d8a;--bg:#f6f6f4}'
    t.d.head.appendChild(css)
    t.P.start()
    const root = t.d.documentElement.style
    expect(root.getPropertyValue("--pin-ink")).toBe("var(--bg)")
    expect(root.getPropertyValue("--pin-shadow")).toBe("none")
    t.d.documentElement.setAttribute("data-theme", "light")
    return new Promise<void>((done) => setTimeout(() => {
      expect(root.getPropertyValue("--pin-ink")).toBe("#fff")
      expect(PINS_CSS).toContain("color:var(--pin-ink,#fff)")
      done()
    }, 0))
  })
})

describe("pins: the zoom viewer", () => {
  // the viewer open on a figure the page keys as nothing: no frame, no block, so neither the part nor the whole can be pinned
  const VIEWER = '<figure id="fig" data-zoom><svg><g class="node"><text>Index</text></g></svg></figure><div id="dv" class="on"><div class="dv-stage"><div class="dv-cam"><svg><g class="node"><text>Index</text></g></svg></div></div><div class="dv-ctl"></div></div>'
  test("a click in the viewer that can take no comment ends picking and says so, never silently", () => {
    const t = setup({ after: VIEWER, partSel: "g.node" })
    const dv = t.d.getElementById("dv")
    dv.dvFigure = t.d.getElementById("fig")
    t.P.setPicking(true)
    t.click(dv.querySelector(".dv-cam g.node text"))
    expect(t.d.body.classList.contains("picking")).toBe(false)
    expect(t.d.getElementById("toast").textContent).toBe("this part of the diagram cannot take a comment")
    expect(t.pop.classList.contains("on")).toBe(false)
  })
})

// A fence in a pinned comment: the line of the export is a list item, and a fence only opens at the start of a
// line, so a comment that BEGINS with one must leave it on a line of its own or the session reads inline code. The words never change.
describe("pins: a fenced block leaves with its three backticks on lines of their own", () => {
  const FENCE = "```js\nconst a = 1\n  indented()\n```"
  const lineOf = (text: string) => { const t = setup(); t.pick("a"); t.write(text); t.saveKey(); return t.P.exportLines(false).lines[2] as string }
  test("a comment that begins with a fence: the opening fence is not on the label's line", () => {
    const l = lineOf(FENCE)
    expect(l).toMatch(/On \*\*List\*\*, “first item”:\n {2}```js\n {2}const a = 1\n {2} {2}indented\(\)\n {2}```$/)
  })
  test("a fence in the middle of a comment keeps its content and its three backticks", () => {
    const l = lineOf("why?\n\n" + FENCE + "\n\nthanks")
    expect(l.replace(/\n {2}/g, "\n")).toContain("\n" + FENCE + "\n")
    expect(l).toContain("“first item”: why?")
  })
  test("a comment with no fence keeps the one-line shape it always had", () => {
    expect(lineOf("a `code` word")).toMatch(/“first item”: a `code` word$/)
  })
})
