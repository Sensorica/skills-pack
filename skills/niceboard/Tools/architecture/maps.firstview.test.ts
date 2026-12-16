// A map too wide for its column opens at the readable floor (pm#82) on the part of the drawing that holds the most of
// it whole, and a minimap in the map's head shows where that view sits (maps.js fitIfWide, focusOf, paintMini). Pinned to
// the drawing's top left, the R&O Context map (4929 × 2521) opened on a strip of arrow labels with no box in sight,
// 2026-11-20. Run alone: systemd-run --user --scope -p MemoryMax=2G -p RuntimeMaxSec=300 env -u PAI_DIR bun test architecture/maps.firstview.test.ts
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildArchitecture } from "./Architecture.ts"

const FIXTURE = readFileSync(join(import.meta.dir, "fixtures/sample.md"), "utf8")

function runPage(html: string) {
  const w = new Window({ url: "http://localhost/page.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  // a page built without diagrams keeps each level as Mermaid source: a light and a dark stand-in svg go where Board.ts
  // draws them, on the page and in the level store (as architecture.test.ts runPage does)
  const stored = [...w.document.querySelectorAll("template.lvlsrc")].flatMap((t: any) => [...t.content.querySelectorAll(".fig pre.m-src")])
  for (const pre of [...w.document.querySelectorAll(".fig pre.m-src"), ...stored]) pre.outerHTML = '<div class="m-light"><svg></svg></div><div class="m-dark"><svg></svg></div>'
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height })
// a 3000 × 1500 drawing in a 1000 × 600 column: a lone box at the top left, and three joined boxes low on the right
const W = 3000, H = 1500, FW = 1000, FH = 600, Z = 0.875
const BOXES: Record<string, [number, number, number, number]> = { lone: [100, 100, 200, 120], a: [2000, 900, 200, 120], b: [2400, 900, 200, 120], c: [2200, 1080, 200, 120] }
const EDGES = ["a_b", "b_c", "a_c"]

async function opened() {
  const w = runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "firstview.html"), source: "arch.md", noDiagrams: true }))
  const sec = w.document.querySelector('section[data-map][data-start^="containers"]')
  const f = sec.querySelector(".lvl:not([hidden]) .fig")
  // one drawing on screen, its boxes and arrows as Mermaid writes them; every copy but it measures nothing
  const svgs = [...f.querySelectorAll("svg")]
  svgs.forEach((s: any) => { s.getBoundingClientRect = () => rect(0, 0, 0, 0) })
  const svg = svgs[0]
  svg.setAttribute("width", String(W)); svg.setAttribute("height", String(H))
  svg.innerHTML = Object.keys(BOXES).map((id, i) => `<g class="node default k_service" id="bsvg-1-default-flowchart-${id}-${i}"><rect></rect></g>`).join("")
    + EDGES.map((e) => `<path class="flowchart-link" data-id="L_${e}_0"></path>`).join("")
  svg.getBoundingClientRect = () => rect(0, 0, W, H)
  for (const [id, [x, y, bw, bh]] of Object.entries(BOXES)) svg.querySelector(`g[id*="-flowchart-${id}-"]`).getBoundingClientRect = () => rect(x, y, bw, bh)
  Object.defineProperty(f, "clientWidth", { get: () => FW })
  Object.defineProperty(f, "clientHeight", { get: () => FH })
  // ⤢ settles the view again, through the same opening rule
  sec.querySelector("[data-zoomer]").click()
  return { w, sec, f }
}
const view = (f: any) => ({ z: Number(f.style.getPropertyValue("--z")), x: parseFloat(f.style.getPropertyValue("--x")), y: parseFloat(f.style.getPropertyValue("--y")) })

describe("a map opens on what it holds most of, whole, and says where that is", () => {
  test("at the floor, centred on the joined boxes, never on the drawing's empty top left", async () => {
    const { f } = await opened()
    const v = view(f)
    expect(v.z).toBe(Z)
    // a, b and c span x 2000 to 2600 and y 900 to 1200: their middle, 2300 × 1050, at the column's middle
    expect(v.x).toBeCloseTo(FW / 2 - 2300 * Z, 5)
    expect(v.y).toBeCloseTo(FH / 2 - 1050 * Z, 5)
    // every one of them is whole in the view
    for (const id of ["a", "b", "c"]) {
      const [x, y, bw, bh] = BOXES[id]!
      expect(x * Z + v.x).toBeGreaterThanOrEqual(0); expect((x + bw) * Z + v.x).toBeLessThanOrEqual(FW)
      expect(y * Z + v.y).toBeGreaterThanOrEqual(0); expect((y + bh) * Z + v.y).toBeLessThanOrEqual(FH)
    }
  })

  // the minimap sits in the map's head beside the breadcrumb, never over the figure: in the figure's corner it hid the ND
  // Context map's left box and its words at 1280, 2026-11-20
  test("the minimap sits in the map's head, never over the figure", async () => {
    const { sec, f } = await opened()
    const mm = sec.querySelector(".maphead .minimap")
    expect(mm).not.toBeNull()
    expect(mm.hidden).toBe(false)
    expect(f.parentNode.querySelector(":scope > .minimap")).toBeNull()
    expect(f.querySelector(".minimap")).toBeNull()
    expect(mm.previousElementSibling?.classList.contains("crumbs")).toBe(true)
  })

  test("the minimap draws every box, fills the hub, and frames the view", async () => {
    const { sec, f } = await opened()
    const mm = sec.querySelector(".maphead .minimap")
    expect(mm).not.toBeNull()
    expect(mm.hidden).toBe(false)
    expect(mm.querySelector(".mm-cap").textContent).toBe("whole map")
    expect(mm.querySelector("svg").getAttribute("viewBox")).toBe(`0 0 ${W} ${H}`)
    expect(mm.querySelectorAll(".mm-n").length).toBe(4)
    expect(mm.querySelectorAll(".mm-hub").length).toBe(1)
    // every arrow between two boxes is a line in the minimap, drawn under the boxes, centre to centre
    const lines = [...mm.querySelectorAll(".mm-l")]
    expect(lines.length).toBe(EDGES.length)
    const svgKids = [...mm.querySelector("svg").children]
    expect(svgKids.indexOf(lines[lines.length - 1])).toBeLessThan(svgKids.indexOf(mm.querySelector(".mm-n")))
    const v = view(f), fr = mm.querySelector(".mm-v")
    expect(Number(fr.getAttribute("x"))).toBeCloseTo(-v.x / Z, 5)
    expect(Number(fr.getAttribute("y"))).toBeCloseTo(-v.y / Z, 5)
    expect(Number(fr.getAttribute("width"))).toBeCloseTo(FW / Z, 5)
    expect(Number(fr.getAttribute("height"))).toBeCloseTo(FH / Z, 5)
  })

  test("the minimap takes focus, and Enter or Space looks at the filled box", async () => {
    const { w, sec, f } = await opened()
    const mm = sec.querySelector(".maphead .minimap")
    expect(mm.tabIndex).toBe(0)
    const hub = mm.querySelector(".mm-hub")
    const cx = Number(hub.getAttribute("x")) + Number(hub.getAttribute("width")) / 2, cy = Number(hub.getAttribute("y")) + Number(hub.getAttribute("height")) / 2
    const ex = Math.min(0, Math.max(FW - W * Z, FW / 2 - cx * Z))
    // the first view is centred on a, b and c together, not on the filled box alone, so the move below is the key's doing
    expect(Math.abs(view(f).x - ex)).toBeGreaterThan(1)
    for (const key of ["Enter", " "]) {
      const ev = new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      mm.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
      const v = view(f)
      expect(v.z).toBe(Z)
      expect(v.x).toBeCloseTo(Math.min(0, Math.max(FW - W * Z, FW / 2 - cx * Z)), 5)
      expect(v.y).toBeCloseTo(Math.min(0, Math.max(FH - H * Z, FH / 2 - cy * Z)), 5)
    }
  })

  test("a press on the minimap centres the view there; fit, which shows the whole drawing, hides it", async () => {
    const { w, sec, f } = await opened()
    const mm = sec.querySelector(".maphead .minimap"), s = mm.querySelector("svg")
    s.getBoundingClientRect = () => rect(0, 0, 300, 150)
    // (150, 75) on a 300 × 150 minimap is the drawing's middle, 1500 × 750
    mm.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, clientX: 150, clientY: 75 }))
    const v = view(f)
    expect(v.x).toBeCloseTo(FW / 2 - 1500 * Z, 5)
    expect(v.y).toBeCloseTo(FH / 2 - 750 * Z, 5)
    sec.querySelector('[data-z="fit"]').click()
    expect(mm.hidden).toBe(true)
  })
})
