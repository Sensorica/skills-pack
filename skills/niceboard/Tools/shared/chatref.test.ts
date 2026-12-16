// shared/chatref.js: references to parts of a board in the Claude drawer's chat.
// The first part reads the pure functions on a built board and on a PR board's diff; the second drives the drag, the
// chip and the send on a page with the drawer, the files module (attach-client.js) and the context menu.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { CONTEXTMENU_JS } from "./contextmenu.ts"
import { PLACE_JS } from "./place.ts"
import { buildBoard, parseBoard } from "../Board.ts"
import { inject } from "../Live.ts"
import { runPage } from "./pintest.ts"

const CHATREF = readFileSync(join(import.meta.dir, "chatref.js"), "utf8")
const ATTACH = readFileSync(join(import.meta.dir, "../attach-client.js"), "utf8")
const ATTACHMENTS = readFileSync(join(import.meta.dir, "attachments.js"), "utf8")
const MIME = "application/x-niceboard-ref"
const BOARD = "/boards/b.html"

const SRC = `# Drag board

## Ideas

\`\`\`board-stickies
- title: A sticky worth talking about
  kind: idea
\`\`\`

\`\`\`board-decisions
- q: Which way do we go?
  context: Two roads.
  options:
    - pick: Left
      effect: shorter.
    - pick: Right
      effect: longer.
\`\`\`

## Numbers

| Name | Count |
|---|---|
| apples | 3 |
| pears | 5 |

\`\`\`mermaid
flowchart LR
  A --> B
\`\`\`

\`\`\`board-compare
left:
  title: Old
  items:
    - a
right:
  title: New
  items:
    - b
\`\`\`
`
const dir = mkdtempSync(join(tmpdir(), "chatref-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const HTML = buildBoard(parseBoard(SRC), { out: join(dir, "b.html"), source: "b.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

const PR = `<div id="view" data-tab="file:src/a.ts"><div class="crumbs"><span class="hpath" data-path="src/a.ts" title="src/a.ts"><bdi><span class="hdir">src/</span><b class="hbase">a.ts</b></bdi></span></div>
<table class="diff nb-code unified"><tr class="ctx" id="r-R12"><td class="no L" data-side="L" data-line="11">11</td><td class="no R" data-side="R" data-line="12">12</td><td class="code">const answer = 42</td></tr>
<tr class="ud" id="r-L13"><td class="no L" data-side="L" data-line="13">13</td><td class="no R" data-side="R" data-line=""></td><td class="code">gone()</td></tr></table></div>`
const DRAWER = `<div id="liveSay"><header></header><div id="liveMsgs"></div><form id="liveChat"><textarea></textarea><button type="submit">Send</button></form></div><button id="liveTab" aria-expanded="false">Claude</button>`

/** A page with the board's markup (scripts left out), the drawer, and the modules in the order a served page has them. */
function page(body: string, opts: { drawer?: boolean } = {}) {
  const w = new Window({ url: `http://localhost${BOARD}`, width: 1000, height: 700 }) as any
  w.document.write(body.replace(/<script[\s\S]*?<\/script>/g, "") + (opts.drawer === false ? "" : DRAWER))
  const d = w.document
  const tab = d.getElementById("liveTab")
  if (tab) tab.onclick = () => { const s = d.getElementById("liveSay"); s.classList.toggle("open"); tab.setAttribute("aria-expanded", String(s.classList.contains("open"))) }
  new Function("window", "document", PLACE_JS + "\n" + CONTEXTMENU_JS + "\n" + CHATREF + "\n" + ATTACHMENTS)(w, d)
  if (opts.drawer !== false) {
    new Function("F", "window", "document", ATTACH)("b.html", w, d)
    w.NB.chatref.install(d)
  }
  return { w, d, CR: w.NB.chatref, $: (s: string) => d.querySelector(s), ta: () => d.querySelector("#liveChat textarea"), chips: () => [...d.querySelectorAll("#liveFiles .att-chip")] as any[] }
}
function dataTransfer(seed: Record<string, string> = {}) {
  const store: Record<string, string> = { ...seed }
  return { store, get types() { return Object.keys(store) }, setData: (k: string, v: string) => { store[k] = v }, getData: (k: string) => store[k] ?? "", effectAllowed: "", dropEffect: "", setDragImage() {} }
}
function fire(w: any, el: any, type: string, dt: any) {
  const e = new w.Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(e, "dataTransfer", { value: dt })
  el.dispatchEvent(e)
  return e
}

describe("chatref: the reference of a part", () => {
  const { CR, $, d } = page(HTML, { drawer: false })
  test("every part a reader can point at has an id on the built board, table rows included", () => {
    expect($(".sticky:not(.add)").id).toBe("nb-s1")
    expect($(".dec").id).toBe("nb-d1")
    expect($("figure.figwrap:not(.cmpfig)").id).toBe("nb-f1")
    expect($("figure.cmpfig").id).toBe("nb-fc1")
    expect([...d.querySelectorAll(".md table tbody tr")].map((r: any) => r.id)).toEqual(["nb-t1r1", "nb-t1r2"])
    // the ids are unique on the page, so a link lands on one part
    const ids = [...d.querySelectorAll("[id]")].map((e: any) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
  test("a sticky, a card, a section, a row, a diagram and a compare, each by its visible title", () => {
    expect(CR.refOf($(".sticky:not(.add) .t"), BOARD)).toEqual({ kind: "sticky", label: "A sticky worth talking about", board: BOARD, anchor: "nb-s1" })
    expect(CR.refOf($(".dec .ctx"), BOARD)).toEqual({ kind: "card", label: "Which way do we go?", board: BOARD, anchor: "nb-d1" })
    expect(CR.refOf($("#z2 h2"), BOARD)).toEqual({ kind: "section", label: "Numbers", board: BOARD, anchor: "z2" })
    expect(CR.refOf($("#nb-t1r2 td"), BOARD)).toEqual({ kind: "row", label: "pears · 5", board: BOARD, anchor: "nb-t1r2" })
    expect(CR.refOf($("#nb-f1 figcaption"), BOARD)).toEqual({ kind: "diagram", label: "flowchart diagram", board: BOARD, anchor: "nb-f1" })
    expect(CR.refOf($("#nb-fc1 .prof"), BOARD)).toEqual({ kind: "diagram", label: "Old vs New", board: BOARD, anchor: "nb-fc1" })
  })
  test("the board is the page's served path unless one is given; the add tile and the page's frame have none", () => {
    expect(CR.refOf($(".sticky:not(.add)")).board).toBe(BOARD)
    expect(CR.refOf($(".sticky.add"), BOARD)).toBeNull()
    expect(CR.refOf(d.body, BOARD)).toBeNull()
    expect(CR.refOf($(".bar"), BOARD)).toBeNull()
  })
  test("a label is cut to about 60 characters on a word", () => {
    const long = d.createElement("section"); long.className = "zone"; long.id = "z9"
    long.innerHTML = `<h2><span class="n">9</span>${"a very long heading ".repeat(8)}</h2>`
    d.body.appendChild(long)
    const l = CR.refOf(long, BOARD).label
    expect(l.length).toBeLessThanOrEqual(60)
    expect(l.endsWith("…")).toBe(true)
    expect(l).toStartWith("a very long heading a very")
  })
  test("a PR line by path:line on its new side, else its old; a file header by its path", () => {
    const { CR, $ } = page(PR, { drawer: false })
    expect(CR.refOf($("#r-R12 td.code"), BOARD)).toEqual({ kind: "prline", label: "src/a.ts:12 const answer = 42", board: BOARD, anchor: "src/a.ts:12" })
    expect(CR.refOf($("#r-L13 td.code"), BOARD)).toEqual({ kind: "prline", label: "src/a.ts:13 gone()", board: BOARD, anchor: "src/a.ts:13" })
    expect(CR.refOf($(".hpath .hbase"), BOARD)).toEqual({ kind: "prline", label: "src/a.ts", board: BOARD, anchor: "src/a.ts" })
  })
})

describe("chatref: the text a chip becomes", () => {
  const { CR } = page("<p>x</p>", { drawer: false })
  test("one markdown link line, `[label](board#anchor)`", () => {
    expect(CR.refLine({ kind: "sticky", label: "A sticky", board: BOARD, anchor: "nb-s1" })).toBe("[A sticky](/boards/b.html#nb-s1)")
    expect(CR.refLine({ kind: "prline", label: "src/a.ts:12", board: BOARD, anchor: "src/a.ts:12" })).toBe("[src/a.ts:12](/boards/b.html#src/a.ts:12)")
    expect(CR.refLine({ kind: "section", label: "Whole board", board: BOARD, anchor: "" })).toBe("[Whole board](/boards/b.html)")
  })
  test("a bracket in the label or a space or parenthesis in the target never breaks the link", () => {
    expect(CR.refLine({ kind: "row", label: "a [b] c", board: "/x y.html", anchor: "f(1)" })).toBe("[a \\[b\\] c](/x%20y.html#f%281%29)")
  })
  test("references first, one per line in the order added, each once, then a blank line and the typed words", () => {
    const a = { kind: "sticky", label: "A", board: BOARD, anchor: "nb-s1" }, b = { kind: "card", label: "B", board: BOARD, anchor: "nb-d1" }
    expect(CR.refsToText([a, b, a], "  what about these?\n")).toBe("[A](/boards/b.html#nb-s1)\n[B](/boards/b.html#nb-d1)\n\nwhat about these?")
    expect(CR.refsToText([a], "")).toBe("[A](/boards/b.html#nb-s1)")
    expect(CR.refsToText([], "only words")).toBe("only words")
  })
})

describe("chatref: dragging a part into the drawer", () => {
  test("the grip follows the pointer onto a part; dragging it carries the reference and its link line", () => {
    const { w, d, $ } = page(HTML)
    const sticky = $(".sticky:not(.add)")
    sticky.getBoundingClientRect = () => ({ left: 100, top: 200, width: 180, height: 120, right: 280, bottom: 320, x: 100, y: 200 })
    sticky.querySelector(".t").dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true }))
    const grip = $("#nbGrip")
    expect(grip.hidden).toBe(false)
    expect(grip.getAttribute("draggable")).toBe("true")
    expect(grip.style.left).toBe("78px")
    const dt = dataTransfer()
    fire(w, grip, "dragstart", dt)
    expect(JSON.parse(dt.store[MIME]!)).toEqual({ kind: "sticky", label: "A sticky worth talking about", board: BOARD, anchor: "nb-s1" })
    expect(dt.store["text/plain"]).toBe("[A sticky worth talking about](/boards/b.html#nb-s1)")
    expect(d.body.classList.contains("nb-dragging")).toBe(true)
    fire(w, grip, "dragend", dt)
    expect(d.body.classList.contains("nb-dragging")).toBe(false)
  })
  test("only the grip is draggable: a part's text stays selectable, its context menu and pins untouched", () => {
    const { w, d, $ } = page(HTML)
    expect([...d.querySelectorAll("[draggable]")].map((e: any) => e.id)).toEqual(["nbGrip"])
    const e = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50, button: 2 })
    $(".sticky:not(.add) .t").dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(d.getElementById("nbcm").hidden).toBe(false)
  })
  test("the grip stays off the drawer, text fields and the sketch wall", () => {
    const { w, $ } = page(HTML)
    const sticky = $(".sticky:not(.add)")
    sticky.getBoundingClientRect = () => ({ left: 100, top: 200, width: 180, height: 120, right: 280, bottom: 320, x: 100, y: 200 })
    for (const el of [$("#liveChat textarea"), $(".dec textarea")]) {
      sticky.dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true }))
      expect($("#nbGrip").hidden).toBe(false)
      el.dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true }))
      expect($("#nbGrip").hidden).toBe(true)
    }
  })
  test("the add tile is a control, not a part: hovering it shows no grip, and nothing of the section around it can be dragged", () => {
    const { w, $ } = page(HTML)
    const add = $(".sticky.add"), zone = add.closest("section.zone[id]")
    expect(zone).not.toBeNull()
    // the section around the tile has a box of its own, so a fall back to it would show the grip
    zone.getBoundingClientRect = () => ({ left: 40, top: 60, width: 600, height: 400, right: 640, bottom: 460, x: 40, y: 60 })
    add.dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true }))
    expect($("#nbGrip").hidden).toBe(true)
    const dt = dataTransfer()
    fire(w, $("#nbGrip"), "dragstart", dt)
    expect(dt.store[MIME]).toBeUndefined()
  })
  test("a drop on the drawer field is a chip with its label, not raw markdown, and the field's text is untouched", () => {
    const { w, d, ta, chips } = page(HTML)
    ta().value = "draft"
    const ref = { kind: "row", label: "pears · 5", board: BOARD, anchor: "nb-t1r2" }
    const e = fire(w, ta(), "dragover", dataTransfer({ [MIME]: JSON.stringify(ref) }))
    expect(e.defaultPrevented).toBe(true)
    const drop = fire(w, ta(), "drop", dataTransfer({ [MIME]: JSON.stringify(ref), "text/plain": "[pears · 5](/boards/b.html#nb-t1r2)" }))
    expect(drop.defaultPrevented).toBe(true)
    expect(ta().value).toBe("draft")
    expect(chips().map((c) => c.firstChild.textContent)).toEqual(["pears · 5"])
    expect(chips()[0].classList.contains("ref-chip")).toBe(true)
    expect(chips()[0].dataset.kind).toBe("row")
    expect(d.getElementById("liveSay").classList.contains("open")).toBe(true)
    // the same part again is the same chip
    fire(w, ta(), "drop", dataTransfer({ [MIME]: JSON.stringify(ref) }))
    expect(chips()).toHaveLength(1)
  })
  test("a drop on the closed drawer's tab opens it and adds the chip", () => {
    const { w, d, chips } = page(HTML)
    const ref = JSON.stringify({ kind: "card", label: "Which way do we go?", board: BOARD, anchor: "nb-d1" })
    fire(w, d.getElementById("liveTab"), "dragenter", dataTransfer({ [MIME]: ref }))
    expect(d.getElementById("liveSay").classList.contains("open")).toBe(true)
    fire(w, d.getElementById("liveTab"), "drop", dataTransfer({ [MIME]: ref }))
    expect(chips()).toHaveLength(1)
  })
  test("a file drop is still the files module's, and a plain text drop is the field's own", () => {
    const { w, ta, chips } = page(HTML)
    const e = fire(w, ta(), "drop", dataTransfer({ "text/plain": "typed elsewhere" }))
    expect(e.defaultPrevented).toBe(false)
    expect(chips()).toHaveLength(0)
  })
  test("a chip is removable, and on send each chip is its link line ahead of the typed words, the files after", () => {
    const { w, d, ta, chips } = page(HTML)
    w.liveAddRef({ kind: "sticky", label: "A sticky worth talking about", board: BOARD, anchor: "nb-s1" })
    w.liveAddRef({ kind: "section", label: "Numbers", board: BOARD, anchor: "z2" })
    w.liveAddRef({ kind: "card", label: "Which way do we go?", board: BOARD, anchor: "nb-d1" })
    chips()[1].querySelector("button").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(chips().map((c) => c.firstChild.textContent)).toEqual(["A sticky worth talking about", "Which way do we go?"])
    ta().value = "why these two?"
    d.getElementById("liveChat").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }))
    expect(ta().value).toBe("[A sticky worth talking about](/boards/b.html#nb-s1)\n[Which way do we go?](/boards/b.html#nb-d1)\n\nwhy these two?")
    expect(chips()).toHaveLength(0)
  })
})

describe("chatref: served live", () => {
  test("a page with the drawer carries the module and installs it; a page without the drawer has neither", () => {
    const served = inject(HTML, "b.html", "v1")
    expect(served).toContain("window.NB.chatref.install(document)")
    expect(served).toContain('var MIME = "application/x-niceboard-ref"')
    expect(served.indexOf("window.liveAddRef")).toBeGreaterThan(served.indexOf('var MIME = "application/x-niceboard-ref"'))
    const off = inject(buildBoard(parseBoard("---\ndrawer: off\n---\n" + SRC), { out: join(dir, "b.html"), source: "b.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true }), "b.html", "v1")
    expect(off).not.toContain("chatref.install")
  })
})

// #511 keeps what waits to go under <board>:v1:files and gives back only file markers: a reference chip has to be kept
// and given back on its own, or a reload loses it without a word
describe("chatref: a reference chip survives a reload", () => {
  const KS = JSON.parse(HTML.match(/window\.BRAINSTORM_KEY=("[^"]*")/)![1]!) + ":v1"
  async function open(pre?: (w: any) => void) {
    const realm = globalThis.CustomEvent
    ;(globalThis as any).CustomEvent = new Window().CustomEvent
    try { return await runPage(inject(HTML, "/boards/b.html", "1"), "http://127.0.0.1:4390/boards/b.html", pre) }
    finally { globalThis.CustomEvent = realm }
  }
  const chipsOf = (w: any) => [...w.document.querySelectorAll("#liveFiles .att-chip")] as any[]
  const storage = (w: any) => { const kept: Record<string, string> = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); kept[k] = w.localStorage.getItem(k) } return kept }

  test("a chip dragged in before the reload is a chip after it, with its label, its kind and its link line on send", async () => {
    const w = await open()
    w.liveAddRef({ kind: "sticky", label: "A sticky worth talking about", board: BOARD, anchor: "nb-s1" })
    expect(chipsOf(w)).toHaveLength(1)
    const kept = storage(w)
    const again = await open((x: any) => { for (const [k, v] of Object.entries(kept)) x.localStorage.setItem(k, v) })
    const cs = chipsOf(again)
    expect(cs.map((c) => c.firstChild.textContent)).toEqual(["A sticky worth talking about"])
    expect(cs[0].classList.contains("ref-chip")).toBe(true)
    expect(cs[0].dataset.kind).toBe("sticky")
    const ta = again.document.querySelector("#liveChat textarea")
    ta.value = "why this one?"
    again.document.getElementById("liveChat").dispatchEvent(new again.Event("submit", { bubbles: true, cancelable: true }))
    expect(ta.value).toBe("[A sticky worth talking about](/boards/b.html#nb-s1)\n\nwhy this one?")
    expect(chipsOf(again)).toHaveLength(0)
  })

  test("a stored reference that is not one (no kind, a label that is not text, an anchor with a space) is not given back", async () => {
    const bad = [{ ref: { label: "no kind", board: BOARD, anchor: "x" } }, { ref: { kind: "sticky", label: 3, board: BOARD } }, { ref: { kind: "sticky", label: "spaced", board: BOARD, anchor: "a b" } }, { ref: null }]
    const w = await open((x: any) => x.localStorage.setItem(KS + ":refs", JSON.stringify(bad)))
    expect(chipsOf(w)).toHaveLength(0)
  })
})

describe("chatref: Ask Claude goes through the same chip", () => {
  test("the part as a chip, the field keeping only its quoted words", () => {
    const { w, d, $, ta, chips } = page(HTML)
    ta().value = "a draft already there"
    $(".sticky:not(.add) .t").dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50, button: 2 }))
    d.querySelector('#nbcm [data-act="ask"]').click()
    expect(chips().map((c) => c.firstChild.textContent)).toEqual(["A sticky worth talking about"])
    expect(ta().value).toBe("a draft already there\n\n> A sticky worth talking about\n\n")
    d.getElementById("liveChat").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }))
    expect(ta().value).toBe("[A sticky worth talking about](/boards/b.html#nb-s1)\n\na draft already there\n\n> A sticky worth talking about")
  })
  test("a PR line is asked about by its path:line", () => {
    const { w, d, $, chips } = page(PR)
    $("#r-R12 td.code").dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50, button: 2 }))
    // the PR board's own context (pr/contextmenu.js) names the line; without it the part is the row's nearest anchor
    const ask = d.querySelector('#nbcm [data-act="ask"]')
    expect(ask).not.toBeNull()
    ask.click()
    expect(chips()).toHaveLength(1)
    expect(chips()[0].dataset.kind).toBe("prline")
  })
})
