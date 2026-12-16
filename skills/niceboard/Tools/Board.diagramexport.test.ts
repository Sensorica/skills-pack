/**
 * Every diagram figure exports as an image: ⬇ SVG, ⬇ PNG and ⧉ copy image sit beside ⧉ copy mermaid, in the same
 * toolbar, and one shared script (shared/figexport.js) does the work on every template that draws a figure.
 * The build is checked for the buttons, the script for the standalone SVG, the file name and the click.
 */
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildBoard, parseBoard, SHARED_JS } from "./Board.ts"

const dir = mkdtempSync(join(tmpdir(), "figexport-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff;--ink:#111;--dim:#555}")
const SRC = "# T\n\n## Z\n\n```mermaid\n%% caption: Overview: entities & relations, à voir\nflowchart TD\n A-->B\n```\n\n```mermaid\nflowchart TD\n C-->D\n```\n"
const html = buildBoard(parseBoard(SRC), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const doc = (h: string) => { const w = new Window(); w.document.write(h.replace(/<script[\s\S]*?<\/script>/g, "")); return w.document as any }

describe("the figure's toolbar", () => {
  const d = doc(html)
  const figs = [...d.querySelectorAll("figure.figwrap")]

  test("every figure carries the three export buttons beside copy mermaid, in the same toolbar and style", () => {
    expect(figs.length).toBe(2)
    for (const f of figs) {
      const bar = f.querySelector(".figtools")
      const labels = [...bar.querySelectorAll("button")].map((b: any) => b.textContent.trim())
      expect(labels).toContain("⧉ copy mermaid")
      for (const [kind, label] of [["svg", "⬇ SVG"], ["png", "⬇ PNG"], ["copy", "⧉ copy image"]] as const) {
        const b = bar.querySelector(`button[data-export="${kind}"]`)
        expect(b?.textContent.trim()).toBe(label)
        expect(b.className).toContain("btn")
      }
    }
  })

  test("a figure names its file by its explicit caption, and carries none when it has none", () => {
    expect(figs[0].querySelector(".figtools").getAttribute("data-caption")).toBe("Overview: entities & relations, à voir")
    expect(figs[1].querySelector(".figtools").hasAttribute("data-caption")).toBe(false)
  })

  test("the shared page script carries the export, so every template that inlines it has it", () => {
    expect(SHARED_JS).toContain("figexport")
  })
})

const FIGEXPORT = join(import.meta.dir, "shared/figexport.js")
const SVG = (id: string, fill: string) =>
  `<svg id="${id}" width="100%" viewBox="-10 -20 300.5 150" style="max-width: 300px;"><g font-family="Caveat"><rect width="40" height="20" fill="${fill}"/><text>A</text></g></svg>`
const page = (dark: boolean) => {
  const w: any = new Window({ url: "file:///tmp/boards/my-board.html" })
  w.document.write(`<html class="${dark ? "dark" : ""}"><body style="background-color: ${dark ? "rgb(15, 17, 21)" : "rgb(250, 248, 240)"}">${html.match(/<figure class="figwrap"[\s\S]*?<\/figure>/g)!.map((f) => f.replace(/<pre class="m-src">[\s\S]*?<\/pre>/, `<div class="m-light">${SVG("l", "red")}</div><div class="m-dark">${SVG("d", "blue")}</div>`)).join("")}</body></html>`)
  w.document.head.insertAdjacentHTML("beforeend", `<style>@font-face{font-family:"Caveat";src:url(data:font/woff2;base64,AAAA) format("woff2")}</style>`)
  const G = ["window", "document", "getComputedStyle", "XMLSerializer"], V = [w, w.document, w.getComputedStyle.bind(w), w.XMLSerializer]
  new Function(...G, readFileSync(join(import.meta.dir, "shared/page.js"), "utf8"))(...V)
  new Function(...G, readFileSync(FIGEXPORT, "utf8"))(...V)
  return w
}

describe("shared/figexport.js", () => {
  test("the SVG is standalone: namespace, explicit size from the viewBox, the theme's background, the font inlined", async () => {
    const w = page(false)
    const out = await w.NB.figexport.svg(w.document.querySelector("figure.figwrap"))
    const root = new w.DOMParser().parseFromString(out.svg, "image/svg+xml").documentElement
    expect(root.localName).toBe("svg")
    expect(out.svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(root.getAttribute("width")).toBe("300.5")
    expect(root.getAttribute("height")).toBe("150")
    expect(root.getAttribute("viewBox")).toBe("-10 -20 300.5 150")
    expect(out.svg).not.toContain("max-width")
    const bg = root.querySelector("rect")
    expect(bg.getAttribute("fill")).toBe("rgb(250, 248, 240)")
    expect([bg.getAttribute("x"), bg.getAttribute("y"), bg.getAttribute("width"), bg.getAttribute("height")]).toEqual(["-10", "-20", "300.5", "150"])
    expect(out.svg).toContain("@font-face")
    expect(out.svg).toContain("fill=\"red\"")
  })

  test("the export follows the theme in front: the dark variant and the dark background", async () => {
    const w = page(true)
    const out = await w.NB.figexport.svg(w.document.querySelector("figure.figwrap"))
    expect(out.svg).toContain('fill="blue"')
    expect(out.svg).not.toContain('fill="red"')
    expect(out.svg).toContain("rgb(15, 17, 21)")
  })

  test("the file name is the slugified caption, else <board>-diagram-<n>", () => {
    const w = page(false)
    const [a, b] = [...w.document.querySelectorAll("figure.figwrap")]
    expect(w.NB.figexport.nameFor(a)).toBe("overview-entities-relations-a-voir")
    expect(w.NB.figexport.nameFor(b)).toBe("my-board-diagram-2")
    expect(w.NB.figexport.slug("  Été: Ça  va?! ")).toBe("ete-ca-va")
  })

  test("a click on each button hands the right file to deliver()", async () => {
    const w = page(false)
    const got: any[] = []
    w.NB.figexport.deliver = (name: string, blob: any) => { got.push([name, blob.type]); return Promise.resolve() }
    w.NB.figexport.render = () => Promise.resolve(new w.Blob(["png"], { type: "image/png" }))
    const fig = w.document.querySelector("figure.figwrap")
    fig.querySelector('[data-export="svg"]').click()
    fig.querySelector('[data-export="png"]').click()
    await new Promise((r) => setTimeout(r, 50))
    // the two downloads finish in whatever order their drawing does
    expect(got.sort()).toEqual([["overview-entities-relations-a-voir.png", "image/png"], ["overview-entities-relations-a-voir.svg", "image/svg+xml"]])
  })
})

// The real render() and the real clipboard path, with no stubbed render(): happy-dom has no canvas, so a fake canvas
// records what is drawn on it and a fake Image "loads" the SVG data URL. Everything else is figexport.js and attachments.js as shipped.
type Canvas = { width: number; height: number; fills: { style: string; rect: number[] }[]; draws: number[][] }
function paintable(w: any, opts: { drawFails?: boolean } = {}) {
  const canvases: Canvas[] = []
  const realCreate = w.document.createElement.bind(w.document)
  w.document.createElement = (tag: string, o?: unknown) => {
    if (String(tag).toLowerCase() !== "canvas") return realCreate(tag, o)
    const c: any = { width: 0, height: 0, fills: [], draws: [] }
    const g: any = { fillStyle: "", fillRect: (...r: number[]) => c.fills.push({ style: g.fillStyle, rect: r }), drawImage: (_i: unknown, ...a: number[]) => c.draws.push(a) }
    c.getContext = () => g
    c.toBlob = (cb: (b: Blob) => void, type: string) => cb(new w.Blob(["png"], { type }))
    canvases.push(c)
    return c
  }
  w.Image = class {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(v: string) { setTimeout(() => (opts.drawFails ? this.onerror?.() : this.onload?.()), 0) }
  }
  return canvases
}
const pageWithClipboard = (dark: boolean) => {
  const w = page(dark)
  const G = ["window", "document", "getComputedStyle", "XMLSerializer"]
  new Function(...G, readFileSync(join(import.meta.dir, "shared/attachments.js"), "utf8"))(w, w.document, w.getComputedStyle.bind(w), w.XMLSerializer)
  return w
}

describe("shared/figexport.js drawn for real", () => {
  test("the PNG is drawn at 2x the SVG's size", async () => {
    const w = page(false)
    const canvases = paintable(w)
    const blob = await w.NB.figexport.render(w.document.querySelector("figure.figwrap"))
    expect(blob.type).toBe("image/png")
    expect(canvases).toHaveLength(1)
    expect([canvases[0]!.width, canvases[0]!.height]).toEqual([601, 300])
    expect(canvases[0]!.draws).toEqual([[0, 0, 601, 300]])
  })

  test("the PNG is painted on the theme's background, light and dark, over the whole canvas", async () => {
    for (const [dark, bg] of [[false, "rgb(250, 248, 240)"], [true, "rgb(15, 17, 21)"]] as const) {
      const w = page(dark)
      const canvases = paintable(w)
      await w.NB.figexport.render(w.document.querySelector("figure.figwrap"))
      expect(canvases[0]!.fills).toEqual([{ style: bg, rect: [0, 0, 601, 300] }])
    }
  })

  test("copy image hands the clipboard a PNG still being drawn, inside the click", async () => {
    const w = pageWithClipboard(false)
    paintable(w)
    const written: any[] = []
    w.ClipboardItem = class { constructor(public parts: Record<string, unknown>) {} }
    Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { write: (items: unknown[]) => { written.push(...items); return Promise.resolve() } } })
    const btn = w.document.querySelector('figure.figwrap [data-export="copy"]')
    btn.click()
    // written before any await: the write starts inside the click, with a promise, not a finished Blob
    expect(written).toHaveLength(1)
    const png = written[0].parts["image/png"]
    expect(typeof png.then).toBe("function")
    const blob = await png
    expect(blob.type).toBe("image/png")
    await new Promise((r) => setTimeout(r, 20))
    expect(btn.textContent).toBe("copied")
  })
})

describe("the button after a refused export", () => {
  test("the tooltip that named the refusal goes back to the button's own hint with its label", async () => {
    const w = page(false)
    paintable(w, { drawFails: true })
    const timers: (() => void)[] = []
    w.setTimeout = (f: () => void) => { timers.push(f); return 0 }
    const btn = w.document.querySelector('figure.figwrap [data-export="png"]')
    const hint = btn.title
    expect(hint).toContain("PNG")
    btn.click()
    await new Promise((r) => setTimeout(r, 50))
    expect(btn.textContent).toBe("refused")
    expect(btn.title).toBe("the browser could not draw this diagram")
    timers.forEach((f) => f())
    expect(btn.textContent).toBe("⬇ PNG")
    expect(btn.title).toBe(hint)
    expect(btn.disabled).toBe(false)
  })
})
