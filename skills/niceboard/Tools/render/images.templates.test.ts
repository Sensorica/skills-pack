// One image treatment for every template: a markdown image is fitted to its
// container and zooms in the shared viewer on every page we render, and the rules for it live in one module.
// The bug that set this down: an implementation board's step panel showed a 1196px screenshot at its natural size,
// cropped by the ~480px panel, because the issues family carried no `.md-img` rules (they were copied into Board.css
// and RenderMarkdown's layout only) and the viewer armed only the figures present at load, never the panel's.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./DiagramViewer.ts"
import { buildBoard, parseBoard } from "../Board.ts"

const TOOLS = join(import.meta.dir, "..")
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  if (n === "node_modules" || n.startsWith(".")) return []
  const p = join(dir, n)
  return statSync(p).isDirectory() ? files(p) : [p]
})
const sources = files(TOOLS).filter((p) => /\.(ts|js|css)$/.test(p) && !/\.test\.ts$/.test(p) && !/fixtures/.test(p))
const rel = (p: string) => relative(TOOLS, p)
const text = (p: string) => readFileSync(p, "utf8")

/** every page builder that renders markdown: it writes a whole page and draws markdown through the shared renderer */
const builders = sources.filter((p) => p.endsWith(".ts") && /<!doctype html/i.test(text(p)) && (rel(p) === "render/RenderMarkdown.ts" || /RenderMarkdown\.ts"|from "\.\/parse\.ts"/.test(text(p))))
/** templates that build no page of their own: they hand their source to another template's builder */
const DELEGATES: Record<string, RegExp> = { "implementation/Implementation.ts": /buildIssues\(/ }

describe("markdown images, one module for every template", () => {
  test("the builders found are the templates we know, so the sweep below can never pass on an empty list", () => {
    const got = builders.map(rel)
    for (const t of ["Board.ts", "issues/Issues.ts", "requirements/Requirements.ts", "architecture/Architecture.ts", "interfaces/Interfaces.ts", "meeting/Meeting.ts", "dogfood/Dogfood.ts", "release/Release.ts", "pr/PR.ts", "proofs/Proofs.ts", "prototype/Prototype.ts", "codeexplain/CodeExplain.ts", "batch/BatchBoard.ts", "render/RenderMarkdown.ts"]) expect(got, t).toContain(t)
  })

  test("every template that renders markdown carries the shared viewer: its CSS (with the image rules), its overlay and its script", () => {
    const missing = builders.filter((p) => !["VIEWER_CSS", "VIEWER_SCRIPT", "viewerHtml("].every((k) => text(p).includes(k))).map(rel)
    expect(missing).toEqual([])
    for (const [t, via] of Object.entries(DELEGATES)) expect(text(join(TOOLS, t)), t).toMatch(via)
  })

  test("the image rules are defined once, in the viewer module; a template-local copy is a defect", () => {
    const copies = sources.filter((p) => /\.md-img(\s+img)?\s*\{/.test(text(p))).map(rel)
    expect(copies).toEqual(["render/DiagramViewer.ts"])
  })

  test("the shared rules fit an image to its container, keep its ratio, and bound it in a table cell", () => {
    expect(VIEWER_CSS).toMatch(/\.md-img\{display:inline-block;max-width:100%;[^}]*cursor:zoom-in\}/)
    expect(VIEWER_CSS).toMatch(/\.md-img img\{display:block;max-width:100%;height:auto;[^}]*background:var\(--panel\)\}/)
    expect(VIEWER_CSS).toMatch(/td \.md-img,th \.md-img\{max-width:22rem\}/)
    expect(VIEWER_CSS).toContain(".md-img-refused{")
  })

  test("the viewer arms a zoomable image drawn after load (a panel, a thread, the drawer) and opens it", async () => {
    const { Window } = await import("happy-dom")
    const w = new Window({ url: "http://localhost/p.html" }) as any
    w.document.write(`<!doctype html><body><p><span class="md-img" data-zoom data-zoom-html><img src="early.png" alt="e"></span></p>${viewerHtml()}</body>`)
    new Function("window", "document", VIEWER_SCRIPT)(w, w.document)
    expect(w.document.querySelector(".md-img").getAttribute("role")).toBe("button")
    const late = w.document.createElement("div")
    late.innerHTML = `<span class="md-img" data-zoom data-zoom-html><img src="late.png" alt="l"></span>`
    w.document.body.appendChild(late)
    await new Promise((r) => setTimeout(r, 0))
    const span = late.querySelector(".md-img")
    expect(span.getAttribute("role")).toBe("button")
    expect(span.getAttribute("tabindex")).toBe("0")
    span.dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.getElementById("dv").classList.contains("on")).toBe(true)
    expect(w.document.querySelector("#dv .dv-cam img[src='late.png']")).not.toBeNull()
    // the copy in the viewer is not itself armed: a click on it is the viewer's, never a second viewer
    expect(w.document.querySelector("#dv .dv-cam [data-zoom]")?.getAttribute("role") ?? null).toBeNull()
  })

  test("Esc closes the viewer over a panel that is part of the layout (the PR board's), and leaves it to a side panel first", async () => {
    const { Window } = await import("happy-dom")
    const run = async (panel: string) => {
      const w = new Window({ url: "http://localhost/p.html" }) as any
      w.document.write(`<!doctype html><body>${panel}<span class="md-img" data-zoom data-zoom-html><img src="a.png" alt="a"></span>${viewerHtml()}</body>`)
      new Function("window", "document", VIEWER_SCRIPT)(w, w.document)
      w.document.querySelector(".md-img").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
      w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
      return w.document.getElementById("dv").classList.contains("on")
    }
    expect(await run(`<aside class="panel" id="panel">review</aside>`)).toBe(false)
    expect(await run(`<aside class="panel" id="panel" data-nb-panel>step</aside>`)).toBe(true)
  })

  test("a board still draws its images through the same wrap and carries the shared rules", () => {
    const html = buildBoard(parseBoard("# T\n\n## Z\n\nText ![a](shot.png) here.\n"), { out: "/tmp/imgtpl.html", source: "b.md", noDiagrams: true, noSketch: true })
    expect(html).toMatch(/<span class="md-img" data-zoom data-zoom-html[^>]*><img src="shot\.png"/)
    expect(html).toMatch(/\.md-img img\{display:block;max-width:100%;height:auto/)
  })
})
