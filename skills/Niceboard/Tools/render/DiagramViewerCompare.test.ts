/**
 * A zoomable compare opens at the height it has in the viewer, not the one it had in the board's narrower
 * column: the copy is measured once the viewer is shown. The real VIEWER_SCRIPT runs here.
 */
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./DiagramViewer.ts"

function page() {
  const w = new Window({ url: "http://127.0.0.1/b.html", width: 1200, height: 800 }) as any
  w.document.write(`<html><head><style>${VIEWER_CSS}</style></head><body>
<div class="fig" data-zoom data-zoom-html><div class="vs"><div>left <a href="#x">a link</a></div><div>right</div></div></div>
${viewerHtml()}</body></html>`)
  const dv = w.document.getElementById("dv")
  // happy-dom lays nothing out: the board's column is tall (900), the viewer's copy 300 once shown, 0 while hidden
  w.Element.prototype.getBoundingClientRect = function (this: any) {
    const inViewer = !!this.closest(".dv"), h = inViewer ? (dv.classList.contains("on") ? 300 : 0) : 900
    return { width: 400, height: h, left: 0, top: 0, right: 400, bottom: h, x: 0, y: 0 }
  }
  const stage = w.document.querySelector(".dv-stage")
  Object.defineProperty(stage, "clientWidth", { value: 1200 }); Object.defineProperty(stage, "clientHeight", { value: 800 })
  new Function("window", "document", "CustomEvent", VIEWER_SCRIPT)(w, w.document, w.CustomEvent)
  return { w, dv, fig: w.document.querySelector("[data-zoom]") as any }
}

describe("a compare in the full-screen viewer", () => {
  test("fits by its height in the viewer, not the board's column", () => {
    const p = page()
    p.fig.click()
    const scale = Number(/scale\(([-\d.]+)\)/.exec(p.dv.querySelector(".dv-cam").style.transform)![1])
    // measured at 300 it fits by width (above 1); measured at the board's 900 it would shrink to 0.8
    expect(scale).toBeGreaterThan(1)
  })

  test("a click on a link inside it follows the link and opens no viewer", () => {
    const p = page()
    p.fig.querySelector("a").click()
    expect(p.dv.classList.contains("on")).toBe(false)
  })
})
