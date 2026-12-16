// The sketch wall's canvas: light (Excalidraw's dark theme inverts every fill), gridded, in a legible embedded font,
// and probe-able in a real browser under ?sketchtest.
import { PLACE_JS } from "./shared/place.ts"
import { Window } from "happy-dom"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard, sketchBundle } from "./Board.ts"

const HERE = import.meta.dir
const dir = mkdtempSync(join(tmpdir(), "board-canvas-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#000}")
writeFileSync(join(dir, "plan.excalidraw"), JSON.stringify({
  type: "excalidraw",
  elements: [{ id: "table", type: "rectangle", x: 156, y: 900, width: 96, height: 57, customData: { demeure: "table" } }],
  appState: { viewBackgroundColor: "#faf6ec", gridSize: 30 },
}))
const html = buildBoard(parseBoard("# T\n\n## Z\n\n```board-sketch\nscene: plan.excalidraw\n```\n"), { out: join(dir, "x.html"), source: "x.md", sourcePath: join(dir, "x.md"), themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))

function open(search = "") {
  const w = new Window({ url: "http://localhost/x.html" + search }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  w.BRAINSTORM_KEY = "brainstorm:x.html"
  const seen = { mount: null as any, updates: [] as any[] }
  const els = [{ id: "table", type: "rectangle", x: 156, y: 900, width: 96, height: 57, customData: { demeure: "table" } }]
  const api = { getSceneElements: () => els, updateScene: (u: any) => seen.updates.push(u), scrollToContent: () => {} }
  w.NB = { dialog: { confirm: async () => true } }
  w.BrainstormSketch = {
    mount: (_el: unknown, o: any) => { seen.mount = o; return { unmount() {}, api: () => api, load: async (p: () => any) => p() } },
    fromScene: (s: any) => ({ elements: s.elements.map((e: any) => ({ ...e, version: 1 })) }),
    fromSeed: () => ({ elements: [] }),
  }
  new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  return { w, seen }
}

describe("the sketch wall's canvas", () => {
  test("the scene's background and grid cell reach the mounted wall", () => {
    const { seen } = open()
    expect(seen.mount.background).toBe("#faf6ec")
    expect(seen.mount.gridSize).toBe(30)
  })

  test("the mount is light with grid mode on, whatever the board's theme", () => {
    const src = readFileSync(join(HERE, "SketchEntry.tsx"), "utf8")
    expect(src).toContain('theme: "light"')
    expect(src).not.toMatch(/theme: opts\.dark/)
    expect(src).toContain("gridModeEnabled: true")
    expect(src).toContain("CANVAS_BG")
  })

  test("the wall's labels are in a font the board embeds", () => {
    expect(Object.keys(sketchBundle().fonts).some((f) => f.startsWith("Nunito"))).toBe(true)
  }, 120_000)
})

describe("?sketchtest, the browser probe", () => {
  test("without it nothing is exposed", async () => {
    const { w } = open()
    await tick()
    expect(w.__sketch).toBeUndefined()
    expect(w.document.getElementById("sketchtest")).toBeNull()
  })

  test("with it the wall's handle is exposed, and a label is selected and reported", async () => {
    const { w, seen } = open("?sketchtest=table")
    expect(w.__sketch["wall-0"]).toBeDefined()
    await tick(4000)
    const d = w.document.getElementById("sketchtest")
    expect(d.textContent).toContain('"label":"table"')
    expect(d.textContent).toContain("SELECTED table")
    expect(seen.updates.some((u) => u.appState?.selectedElementIds?.table)).toBe(true)
  }, 10_000)
})
