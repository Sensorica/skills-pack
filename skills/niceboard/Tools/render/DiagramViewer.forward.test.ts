// A click on a part of a diagram shown full page does what the same click does on the page: the viewer shows a copy of the SVG, and hands a click on the copy to
// the original part, so a board's own handlers run. A panel the click opens shows above the viewer, and Esc closes
// that panel first, then the viewer.
import { describe, expect, test } from "bun:test"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { VIEWER_CSS } from "./DiagramViewer.ts"
import { buildIssues } from "../issues/Issues.ts"

const FM = "---\ntemplate: issues\nrepo: acme/widgets\nboard: 3\nparent: 10\n---\n# T\n\nIntro.\n"
const issue = (id: string) => `- id: ${id}\n  title: Issue ${id}\n  epic: E1\n  kind: feature\n  size: S\n  depends_on: []\n  body: |\n    Body of ${id}.\n`
const SRC = `${FM}\n\`\`\`board-epics\n- id: E1\n  title: First\n\`\`\`\n\n\`\`\`board-issues\n${issue("A1")}${issue("A2")}\`\`\`\n`

async function page() {
  const html = buildIssues(SRC, { out: join(tmpdir(), "dvf.html"), source: "dvf.md", noDiagrams: true })
  const { Window } = await import("happy-dom")
  const w = new Window({ url: "http://localhost/dvf.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  // the drawn graph, as Mermaid ids its nodes; happy-dom cannot run Mermaid
  for (const pre of [...w.document.querySelectorAll(".fig pre.m-src")]) pre.outerHTML = `<div class="m-light"><svg viewBox="0 0 200 100"><g id="bsvg-1-default-flowchart-n_0-0"><rect></rect></g><g id="bsvg-1-default-flowchart-n_1-1"><rect></rect></g></svg></div>`
  for (const s of [...w.document.querySelectorAll("#graph svg")]) s.getBoundingClientRect = () => ({ width: 200, height: 100, top: 0, left: 0, right: 200, bottom: 100 })
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}
const key = (w: any, k: string) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }))

describe("a click on the full-page copy is a click on the page", () => {
  test("a node clicked in the viewer opens its step's panel, and the viewer stays open on it", async () => {
    const w = await page(), d = w.document
    d.querySelector("#graph [data-zoom]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    const lb = d.getElementById("dv")
    expect(lb.classList.contains("on")).toBe(true)
    lb.querySelector('.dv-cam g[id$="-flowchart-n_1-1"] rect').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(d.getElementById("panel").hidden).toBe(false)
    expect(d.querySelector("#panel .rid").textContent).toBe("A2")
    expect(lb.classList.contains("on")).toBe(true)
  }, 60_000)
  test("Esc closes the panel first, then the viewer", async () => {
    const w = await page(), d = w.document
    d.querySelector("#graph [data-zoom]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    d.querySelector('#dv .dv-cam g[id$="-flowchart-n_0-0"] rect').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(d.getElementById("panel").hidden).toBe(false)
    key(w, "Escape")
    expect(d.getElementById("panel").hidden).toBe(true)
    expect(d.getElementById("dv").classList.contains("on")).toBe(true)
    key(w, "Escape")
    expect(d.getElementById("dv").classList.contains("on")).toBe(false)
  }, 60_000)
  // the user, 2026-11-10 02:13: (translated) "full page on the graph diagram I still cannot see the panels". The
  // stage takes pointer capture on press, so Chrome delivers the click to the stage, the camera's parent, and a
  // listener on the camera never hears it. The test above fires on the copied rect directly and stayed green.
  test("a click delivered to the stage after a captured press still opens the step's panel", async () => {
    const w = await page(), d = w.document
    d.querySelector("#graph [data-zoom]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    const lb = d.getElementById("dv")
    const target = lb.querySelector('.dv-cam g[id$="-flowchart-n_1-1"] rect')
    d.elementFromPoint = () => target
    lb.querySelector(".dv-stage").dispatchEvent(new w.MouseEvent("click", { bubbles: true, clientX: 150, clientY: 50 }))
    expect(d.getElementById("panel").hidden).toBe(false)
    expect(d.querySelector("#panel .rid").textContent).toBe("A2")
  }, 60_000)
  test("a drag that panned is not a click", async () => {
    const w = await page(), d = w.document
    d.querySelector("#graph [data-zoom]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    const lb = d.getElementById("dv"); lb.dvMoved = true
    lb.querySelector('.dv-cam g[id$="-flowchart-n_1-1"] rect').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(d.getElementById("panel").hidden).toBe(true)
  }, 60_000)
  test("an open side panel (NB.panel marks it data-nb-panel) shows above the viewer", () => {
    expect(VIEWER_CSS).toMatch(/body\.dv-open \.panel\[data-nb-panel\]:not\(\[hidden\]\)\{[^}]*position:fixed[^}]*z-index:3[1-9]\d/)
  })
})
