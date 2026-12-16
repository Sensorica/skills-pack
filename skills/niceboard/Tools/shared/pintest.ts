// #232: pins on every board by default, as every board is live.
// The steps every template's pins test runs (each template calls pinCases from its own <template>.pins.test.ts): a pin can be placed on a keyed part of the page, it finds that
// part again after a rebuild, and it leaves with Send. Then `pins: off` takes them away. The module itself is tested in
// shared/pins.test.ts, the brainstorm and the architecture boards in their own suites.
import { describe, expect, test } from "bun:test"
import { tmpdir } from "node:os"
import { join } from "node:path"

/** The page in a DOM with its inline scripts run, its storage seeded by `pre`. */
export async function runPage(html: string, url: string, pre?: (w: any) => void, dom?: (w: any) => void) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url }) as any
  pre?.(w)
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  dom?.(w)
  // a page that reads the viewport through matchMedia (the PR board) gets a quiet one
  const mm = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  w.matchMedia = mm
  // CustomEvent is the page's: the zoom viewer announces itself with one (dv:open), and Bun's own never reaches a happy-dom listener
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS", "matchMedia", "CustomEvent"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x }, mm, w.CustomEvent)
  return w
}

const press = (w: any, key: string) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
const click = (w: any, el: any) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
const pop = (w: any) => w.document.getElementById("pinpop")
function comment(w: any, el: any, text: string) {
  press(w, "Escape"); press(w, "c"); click(w, el)
  const b = pop(w).querySelector("textarea"); b.value = text; b.dispatchEvent(new w.Event("input", { bubbles: true }))
  b.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
}

export type Case = {
  name: string
  build: (src: string, out: string) => string
  src: string
  /** what to click, and the key the pin must carry */
  target: string
  key: string
  /** a block of prose to pin too, when the template has prose */
  prose?: { target: string; key: RegExp }
  /** the template draws mermaid and mounts the zoom viewer: the source gains a diagram, and the viewer is tested */
  diagram?: boolean
}

// A rendered mermaid figure as the page holds it: one drawing per theme, the dark one hidden. Its parts in drawing order: a
// name is a node, "" is an edge's label, which mermaid draws for every edge, labelled or not, ahead of the nodes.
const BUILT: Part[] = ["", "Moteur", "Index"]
// the next build: one more edge with no label, back from Index to Moteur, so every node moves one index on while the
// figure's words stay the same (a new node's name would change the figure's own key and send its pins to the tray)
const REBUILT: Part[] = ["", "", "Moteur", "Index"]
// a part is a node's name, "" for an unlabelled edge, [name, mermaid source id] when the id is not the name in capitals, or
// [label, edge id, "edge"] for a labelled arrow, whose id sits on the `g.label[data-id]` inside its `g.edgeLabel` (L_A_X_0)
type Part = string | [string, string] | [string, string, "edge"]
const idOf = (p: Part) => (typeof p === "string" ? p.toUpperCase() : p[1])
const nameOf = (p: Part) => (typeof p === "string" ? p : p[0])
const part = (p: Part, i: number) => typeof p !== "string" && p[2] === "edge"
  ? `<g class="edgeLabel"><g class="label" data-id="${p[1]}"><text>${p[0]}</text></g></g>`
  : nameOf(p)
  ? `<g class="node" id="my-svg-flowchart-${idOf(p)}-${i}"><rect x="${i * 100}" width="80" height="40"></rect><text>${nameOf(p)}</text></g>`
  : `<g class="edgeLabel"><text></text></g>`
// a figure's words past the first 120 characters never reach the figure's own key (shared/pinkeys.js hashes 120), so a
// node added to a long figure leaves the block alone and only the node's own key decides where a pin lands
const LONG = "a figure whose words are long enough that the figure's own key hashes only its first lines and never sees what follows later in the drawing of the whole system"
const FIGURE = (parts: Part[], theme: string, hidden: boolean) => `<div class="mermaid-${theme}"${hidden ? " hidden" : ""}><svg id="my-svg" viewBox="0 0 500 100" xmlns="http://www.w3.org/2000/svg"><title>${LONG}</title>${parts.map(part).join("")}</svg></div>`
const DIAGRAM = "\n```mermaid\nflowchart LR\n  M[Moteur] --> I[Index]\n```\n"
const REDIAGRAM = "\n```mermaid\nflowchart LR\n  M[Moteur] --> I[Index]\n  I --> M\n```\n"
// the build draws the figure with mermaid, and happy-dom's parser stops at a <style> inside an svg (nothing after it reaches
// the DOM): the test swaps in a drawing of the same shape, one copy per theme, before the page is parsed
const simpleFigures = (html: string, parts = BUILT) => html.replace(/(<figure class="mermaid"[^>]*>)[\s\S]*?<\/figure>/g, (_m, open) => open + FIGURE(parts, "light", false) + FIGURE(parts, "dark", true) + "</figure>")
// where each node of the shown drawing sits, by its source id, whatever its place in the drawing: a pin is drawn at its node's right edge
const RIGHT: Record<string, number> = { MOTEUR: 180, INDEX: 280, A: 180, B: 280, Z: 380, L_A_X_0: 180, L_B_Y_0: 280, L_C_W_0: 380 }
function addFigure(w: any) {
  const fig = w.document.querySelector("figure.mermaid[data-zoom]")
  // happy-dom lays nothing out: the viewer copies the drawing that has a width, and a hidden one has none
  for (const svg of fig.querySelectorAll("svg")) svg.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 100, width: svg.closest("[hidden]") ? 0 : 200, height: 100 })
  for (const g of fig.querySelectorAll(".mermaid-light g.node, .mermaid-light g.edgeLabel")) {
    const id = g.classList.contains("node") ? /flowchart-(.+)-\d+$/.exec(g.id)![1]! : g.querySelector(".label")?.getAttribute("data-id")
    if (!id) continue
    const r = RIGHT[id]!
    g.getBoundingClientRect = () => ({ x: r - 80, y: 0, left: r - 80, top: 0, right: r, bottom: 40, width: 80, height: 40 })
    g.getClientRects = () => [g.getBoundingClientRect()]
  }
}

/** The three steps on one template: place and key, rebuild and find again with Send, then `pins: off`. */
export function pinCases(c: Case) { describe(`pins on the ${c.name} board (#232)`, () => {
  const out = join(tmpdir(), `pins-${c.name}.html`)
  const url = `http://localhost/pins-${c.name}.html`
  const KEY = `brainstorm:pins-${c.name}.html:v1`
  const html = () => c.build(c.src, out)
  const state = (w: any) => JSON.parse(w.localStorage.getItem(KEY))

  test("the bar carries comment on… with its c key, and a click pins a comment keyed by the template's own id", async () => {
    const w = await runPage(html(), url)
    expect(w.document.querySelector(".bar #pinMode kbd").textContent).toBe("c")
    expect(w.document.getElementById("errsMsg")?.textContent ?? "").toBe("")
    const el = w.document.querySelector(c.target)
    comment(w, el, "is this testable?")
    const pins = state(w).pins
    expect(pins).toHaveLength(1)
    expect(pins[0].a.key.startsWith(c.key)).toBe(true)
    expect(pins[0].text).toBe("is this testable?")
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(1)
    if (c.prose) {
      comment(w, w.document.querySelector(c.prose.target), "and this paragraph?")
      expect(state(w).pins[1].a.key).toMatch(c.prose.key)
    }
  })

  test("after a rebuild each pin finds its element again, nothing goes to the tray, and Send carries them", async () => {
    const w1 = await runPage(html(), url)
    comment(w1, w1.document.querySelector(c.target), "is this testable?")
    if (c.prose) comment(w1, w1.document.querySelector(c.prose.target), "and this paragraph?")
    const kept = w1.localStorage.getItem(KEY)
    const w = await runPage(html(), url, (x) => x.localStorage.setItem(KEY, kept))
    const pins = state(w).pins
    expect(pins.every((p: any) => !p.moved)).toBe(true)
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(pins.length)
    const md = w.brainstormAnswers()
    expect(md).toContain("### Comments I pinned on the board")
    expect(md).toContain("is this testable?")
    const items = w.brainstormItems().filter((i: any) => i.key.startsWith("p:"))
    expect(items.map((i: any) => i.text)).toContain("is this testable?")
    // once a send took them, they are not carried again
    w.brainstormTake(items)
    expect(w.brainstormItems().filter((i: any) => i.key.startsWith("p:"))).toEqual([])
    // and a page whose only comments were taken has nothing to copy
    expect(w.brainstormAnswers()).not.toContain("Already received")
    // and what was taken stays taken after a reload
    const after = w.localStorage.getItem(KEY)
    const w2 = await runPage(html(), url, (x) => x.localStorage.setItem(KEY, after))
    expect(w2.brainstormItems().filter((i: any) => i.key.startsWith("p:"))).toEqual([])
  })

  // a busy machine is slow here: the build, two pages and the viewer took 10 to 55 s under a full suite
  const SLOW = 120000

  // Pick the second node (Index) in the viewer's copy of the figure and save a comment on it.
  async function pinInViewer(parts: Part[] = BUILT, node = 1, sel = "g.node") {
    const w = await runPage(simpleFigures(c.build(c.src + DIAGRAM, out), parts), url, undefined, addFigure)
    const doc = w.document, dv = doc.getElementById("dv")
    expect(dv).not.toBeNull()
    click(w, doc.querySelector("figure.mermaid[data-zoom]"))
    expect(dv.classList.contains("on")).toBe(true)
    const dvBtn = [...dv.querySelectorAll("button")].find((b: any) => /comment on/.test(b.textContent))
    expect(dvBtn).toBeTruthy()
    click(w, dvBtn)
    expect(doc.body.classList.contains("picking")).toBe(true)
    const copy = dv.querySelectorAll(".dv-cam svg " + sel)[node]
    copy.dispatchEvent(new w.PointerEvent("pointerdown", { bubbles: true }))
    click(w, copy)
    const box = pop(w)
    expect(box && !box.hidden && box.querySelector("textarea")).toBeTruthy()
    const t = box.querySelector("textarea"); t.value = "why two engines?"; t.dispatchEvent(new w.Event("input", { bubbles: true }))
    t.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    return w
  }
  // The pins the board shows. A pin whose part is gone keeps its button in #pins, hidden (shared/pins.js placePins), and
  // is listed in the tray: "not on the board" means no button shown, never no button at all. A tray test compares the
  // shown buttons' html, never a happy-dom element: a failed match on an element makes bun print it, which walks the
  // whole page's object graph for minutes and gigabytes and then drops the failure.
  const shownPins = (w: any) => [...w.document.querySelectorAll("#pins .pin")].filter((p: any) => p.style.display !== "none")
  const boardPin = (w: any) => shownPins(w)[0] ?? null
  const noPinShown = (w: any) => expect(shownPins(w).map((p: any) => p.outerHTML)).toEqual([])

  if (c.diagram) test("in the zoom viewer, comment on… picks a node and the pin lands on that node on the board", async () => {
    const w = await pinInViewer()
    const pins = state(w).pins
    expect(pins).toHaveLength(1)
    // keyed by the node itself, never by its place among the figure's parts
    expect(pins[0].a.key).toMatch(/^p:.+@[0-9a-z]+$/)
    expect(pins[0].label).toContain("Index")
    // after a reload the key finds the same node in the drawing on show, never the whole figure
    const kept = w.localStorage.getItem(KEY)
    const w2 = await runPage(simpleFigures(c.build(c.src + DIAGRAM, out)), url, (x) => x.localStorage.setItem(KEY, kept), addFigure)
    expect(state(w2).pins.every((p: any) => !p.moved)).toBe(true)
    expect(boardPin(w2).style.left).toBe(RIGHT.INDEX! - 12 + "px")
    // and the viewer, opened again, draws the pin on its copy of that node
    click(w2, w2.document.querySelector("figure.mermaid[data-zoom]"))
    expect(w2.document.querySelectorAll("#dv .dv-pins .pin")).toHaveLength(1)
  }, SLOW)

  if (c.diagram) test("a rebuild with one more edge leaves the pin on its node", async () => {
    const kept = (await pinInViewer()).localStorage.getItem(KEY)
    // the new edge's empty label is drawn ahead of every node: a pin keyed by its index would now land on Moteur
    const w2 = await runPage(simpleFigures(c.build(c.src + REDIAGRAM, out), REBUILT), url, (x) => x.localStorage.setItem(KEY, kept), addFigure)
    const pins = state(w2).pins
    expect(pins).toHaveLength(1)
    expect(pins[0].moved).toBeFalsy()
    expect(boardPin(w2).style.left).toBe(RIGHT.INDEX! - 12 + "px")
  }, SLOW)

  // two nodes that share a label are told apart by their mermaid source id, which survives a swap, a removal and an addition
  if (c.diagram) describe("two nodes with one name", () => {
    const A: Part = ["Store", "A"], B: Part = ["Store", "B"], Z: Part = ["Store", "Z"]
    const rebuilt = async (parts: Part[]) => {
      const kept = (await pinInViewer(["", A, B], 0)).localStorage.getItem(KEY)
      return runPage(simpleFigures(c.build(c.src + DIAGRAM, out), parts), url, (x) => x.localStorage.setItem(KEY, kept), addFigure)
    }
    test("the pin on A stays on A when the two swap places", async () => {
      const w = await rebuilt(["", B, A])
      expect(state(w).pins[0].moved).toBeFalsy()
      expect(boardPin(w).style.left).toBe(RIGHT.A! - 12 + "px")
    }, SLOW)
    test("the pin on A goes to the tray when A is removed, never onto B", async () => {
      const w = await rebuilt(["", B])
      expect(w.document.querySelector("#pinTray h2").textContent).toContain("(1)")
      noPinShown(w)
    }, SLOW)
    test("the pin on A stays on A when a new Store is added before it", async () => {
      const w = await rebuilt(["", Z, A, B])
      expect(state(w).pins[0].moved).toBeFalsy()
      expect(boardPin(w).style.left).toBe(RIGHT.A! - 12 + "px")
    }, SLOW)
    test("a changed label sends the pin to the tray, the id notwithstanding", async () => {
      const w = await rebuilt(["", ["Cache", "A"], B])
      expect(w.document.querySelector("#pinTray h2").textContent).toContain("(1)")
      noPinShown(w)
    }, SLOW)
  })

  // an arrow's label has no id of its own: its source id is the data-id of the g.label inside it, and two arrows may read alike
  if (c.diagram) describe("two arrows with one label", () => {
    const E1: Part = ["possède", "L_A_X_0", "edge"], E2: Part = ["possède", "L_B_Y_0", "edge"], E3: Part = ["possède", "L_C_W_0", "edge"]
    const rebuilt = async (parts: Part[]) => {
      const kept = (await pinInViewer([E1, E2], 0, "g.edgeLabel")).localStorage.getItem(KEY)
      return runPage(simpleFigures(c.build(c.src + DIAGRAM, out), parts), url, (x) => x.localStorage.setItem(KEY, kept), addFigure)
    }
    test("the pin on the first arrow stays on it when the two swap places", async () => {
      const w = await rebuilt([E2, E1])
      expect(boardPin(w).style.left).toBe(RIGHT.L_A_X_0! - 12 + "px")
    }, SLOW)
    test("the pin on the first arrow stays on it when a new arrow of that label is added before it", async () => {
      const w = await rebuilt([E3, E1, E2])
      expect(boardPin(w).style.left).toBe(RIGHT.L_A_X_0! - 12 + "px")
    }, SLOW)
    test("the pin on the first arrow goes to the tray when it is removed, never onto the other", async () => {
      const w = await rebuilt([E2])
      expect(w.document.querySelector("#pinTray h2").textContent).toContain("(1)")
      noPinShown(w)
    }, SLOW)
  })

  test("`pins: off` in the frontmatter takes them away", async () => {
    const off = c.src.replace(/^---\n/, "---\npins: off\n")
    const w = await runPage(c.build(off, out), url)
    expect(w.document.getElementById("pinMode")).toBeNull()
    expect(w.document.getElementById("pinpop")).toBeNull()
    expect(w.document.getElementById("errsMsg")?.textContent ?? "").toBe("")
    press(w, "c")
    expect(w.document.body.classList.contains("picking")).toBe(false)
  })
}) }
