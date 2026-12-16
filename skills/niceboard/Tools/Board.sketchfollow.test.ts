// A wall's saved drawing wins over its source only while the reader has changed something: an untouched wall
// follows the source when it changes (demo#703), an edited one is kept and offers the board's version.
import { PLACE_JS } from "./shared/place.ts"
import { Window } from "happy-dom"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"

const dir = mkdtempSync(join(tmpdir(), "board-follow-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
writeFileSync(join(dir, "plan.excalidraw"), JSON.stringify({
  type: "excalidraw",
  elements: [
    { id: "room", type: "rectangle", x: 340, y: 120, width: 200, height: 90 },
    { id: "label", type: "text", x: 360, y: 150, text: "Salon", originalText: "Salon" },
  ],
}))
const SRC = "# T\n\n## Z\n\n```board-sketch\nscene: plan.excalidraw\n```\n"
const html = buildBoard(parseBoard(SRC), { out: join(dir, "x.html"), source: "x.md", sourcePath: join(dir, "x.md"), themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
const KEY = "brainstorm:x.html:v1"
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
const tick = () => new Promise((r) => setTimeout(r, 20))

/** The wall as an old build left it in the browser: a drawing of the old seed, its baseline and no signature. */
const oldDrawing = (extra: any[] = [], version = 1) => ({
  scenes: { "wall-0": { elements: [{ id: "s0", type: "text", text: "Entrée", originalText: "Entrée", version }, ...extra] } },
  base: { "wall-0": { s0: "Entrée" } },
})

function open(stored: object | null, confirmAnswer = true) {
  const w = new Window({ url: "http://localhost/x.html" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  if (stored) w.localStorage.setItem(KEY, JSON.stringify(stored))
  w.BRAINSTORM_KEY = "brainstorm:x.html"
  const loads: any[] = []
  w.NB = { dialog: { confirm: async () => confirmAnswer } }
  w.BrainstormSketch = {
    mount: (_el: unknown, o: any) => ({ unmount() {}, load: async (produce: () => any) => { const sc = produce(); loads.push(sc); o.onChange?.(sc); return sc } }),
    fromScene: (s: any) => ({ elements: s.elements.map((e: any) => ({ ...e, version: 1 })) }),
    fromSeed: () => ({ elements: [] }),
  }
  new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  const state = () => JSON.parse(w.localStorage.getItem(KEY))
  const notice = () => w.document.querySelector(".sk-notice")
  return { w, loads, state, notice }
}

describe("a wall follows its source unless the reader changed it", () => {
  test("a fresh wall loads the scene and stores the source's signature", async () => {
    const r = open(null)
    await tick()
    expect(r.loads.length).toBe(1)
    expect(r.state().sig["wall-0"]).toMatch(/\./)
  })

  test("an untouched wall saved from an old source, with no signature, reloads from the new scene", async () => {
    const r = open(oldDrawing())
    await tick()
    expect(r.loads.length).toBe(1)
    expect(r.loads[0].elements.map((e: any) => e.id)).toEqual(["room", "label"])
    expect(r.state().base["wall-0"]).toEqual({ room: "", label: "Salon" })
    expect(r.notice()).toBeNull()
  })

  test("a wall already on the current source is left alone", async () => {
    const first = open(null)
    await tick()
    const second = open(first.state())
    await tick()
    expect(second.loads.length).toBe(0)
    expect(second.notice()).toBeNull()
  })

  test("a wall the reader typed on keeps its drawing and offers the board's version", async () => {
    const r = open(oldDrawing([{ id: "mine", type: "text", text: "ma porte", originalText: "ma porte", version: 1 }]))
    await tick()
    expect(r.loads.length).toBe(0)
    expect(r.state().scenes["wall-0"].elements.length).toBe(2)
    expect(r.notice()).not.toBeNull()
    expect(r.notice().querySelector("button")).not.toBeNull()
  })

  test("a board element the reader moved counts as an edit", async () => {
    const first = open(null)
    await tick()
    const s = first.state()
    s.scenes["wall-0"].elements[0].version = 7
    s.sig["wall-0"] = "old"
    const r = open(s)
    await tick()
    expect(r.loads.length).toBe(0)
    expect(r.notice()).not.toBeNull()
  })

  test("the button replaces the drawing after a confirmation, and the notice goes", async () => {
    const r = open(oldDrawing([{ id: "mine", type: "text", text: "ma porte", originalText: "ma porte", version: 1 }]))
    await tick()
    r.notice().querySelector("button").click()
    await tick()
    expect(r.loads.length).toBe(1)
    expect(r.notice()).toBeNull()
    expect(r.state().sig["wall-0"]).toMatch(/\./)
  })

  test("a refused confirmation keeps the drawing and the notice", async () => {
    const r = open(oldDrawing([{ id: "mine", type: "text", text: "ma porte", originalText: "ma porte", version: 1 }]), false)
    await tick()
    r.notice().querySelector("button").click()
    await tick()
    expect(r.loads.length).toBe(0)
    expect(r.notice()).not.toBeNull()
  })
})
