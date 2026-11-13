/**
 * The full-screen viewer shows the open figure's number and caption, for a diagram and a zoomable compare
 * alike, keeps it clear of the figure at fit zoom, and follows the viewer to the next figure.
 * The real VIEWER_SCRIPT runs here, not a copy of what it does.
 */
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./DiagramViewer.ts"

function page() {
  const w = new Window({ url: "http://127.0.0.1/b.html", width: 1200, height: 800 }) as any
  w.document.write(`<html><head><style>${VIEWER_CSS}</style></head><body>
<figure class="figwrap"><div class="fig" data-fig="1" data-zoom><svg viewBox="0 0 400 300"><rect width="400" height="300"/></svg></div><figcaption><span class="fn">1</span>The flow from <b>source</b> to board</figcaption></figure>
<figure class="figwrap cmpfig"><div class="fig" data-fig="c1" data-zoom data-zoom-html><div class="vs"><div>left</div><div>right</div></div></div><figcaption><span class="fn">C1</span>Two ways to hold the record</figcaption></figure>
<div class="fig bare" data-zoom><svg viewBox="0 0 10 10"></svg></div>
${viewerHtml()}</body></html>`)
  // happy-dom lays nothing out: give every element a box, and the stage the window's size
  w.Element.prototype.getBoundingClientRect = function () { return { width: 400, height: 300, left: 0, top: 0, right: 400, bottom: 300, x: 0, y: 0 } }
  const stage = w.document.querySelector(".dv-stage")
  Object.defineProperty(stage, "clientWidth", { value: 1200 }); Object.defineProperty(stage, "clientHeight", { value: 800 })
  new Function("window", "document", "CustomEvent", VIEWER_SCRIPT)(w, w.document, w.CustomEvent)
  const dv = w.document.getElementById("dv"), cap = () => dv.querySelector(".dv-cap")
  const [diagram, compare, bare] = [...w.document.querySelectorAll("[data-zoom]")] as any[]
  return { w, dv, cap, diagram, compare, bare }
}

describe("the full-screen viewer shows the figure's caption", () => {
  test("a diagram opens with its number and caption, as written on the board", () => {
    const p = page()
    p.diagram.click()
    expect(p.dv.classList.contains("on")).toBe(true)
    expect(p.cap().hidden).toBe(false)
    expect(p.cap().querySelector(".fn").textContent).toBe("1")
    expect(p.cap().textContent).toContain("The flow from source to board")
    expect(p.cap().querySelector("b").textContent).toBe("source")
  })

  test("a zoomable compare shows its own, and opening another figure replaces the caption", () => {
    const p = page()
    p.diagram.click()
    p.dv.querySelector('[data-dv="close"]').click()
    p.compare.click()
    expect(p.cap().textContent).toContain("Two ways to hold the record")
    expect(p.cap().textContent).not.toContain("The flow")
    expect(p.cap().querySelector(".fn").textContent).toBe("C1")
  })

  test("a figure with no caption shows none, and closing clears it", () => {
    const p = page()
    p.bare.click()
    expect(p.cap().hidden).toBe(true)
    p.dv.querySelector('[data-dv="close"]').click()
    p.diagram.click()
    p.dv.querySelector('[data-dv="close"]').click()
    expect(p.cap().textContent).toBe("")
  })

  test("at fit zoom the figure starts below the caption, never under it", () => {
    const p = page()
    Object.defineProperty(p.cap(), "offsetHeight", { configurable: true, get: () => 48 })
    p.diagram.click()
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(p.dv.querySelector(".dv-cam").style.transform)!
    const top = Number(m[2])
    const capBottom = 16 + 48
    expect(top).toBeGreaterThanOrEqual(capBottom)
  })

  test("the caption reads in both themes: panel background, ink text, a line border, from the tokens", () => {
    expect(VIEWER_CSS).toMatch(/\.dv-cap\{[^}]*background:var\(--panel/)
    expect(VIEWER_CSS).toMatch(/\.dv-cap\{[^}]*color:var\(--ink/)
    expect(VIEWER_CSS).toMatch(/\.dv-cap\{[^}]*border:1px solid var\(--line/)
  })
})
