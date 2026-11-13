/**
 * shared/mermaidColours.ts: which of Mermaid's own colours survive on a board's graphs. Mermaid paints nodes,
 * edges and arrowheads from its theme (#333, #ECECFF, #9370DB in the light one), by stylesheet, by attribute on
 * the hand-drawn paths, and by inheritance from a group or a <marker>. A template that themes only some of them
 * draws #333 on a dark project theme. This lists every colour Mermaid gives a drawn element that no
 * `!important` rule of the board overrides, so a test can demand the list be empty. Test support: nothing at
 * runtime imports it.
 */

const SHAPES = ["path", "rect", "polygon", "ellipse", "circle", "line", "polyline"]
const NOT_A_COLOUR = /^(none|transparent|currentcolor|inherit|initial|unset)$/i
const LITERAL = /^(#|rgb|hsl|[a-z]+$)/i
const rulesOf = (css: string) => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), decls: m[2]! }))

/** Every SVG figure in `html` (light and dark), checked against the board's `css` and the !important rules each
 * SVG carries in its own <style>. `Window` is happy-dom's, passed in so this file needs no dependency. */
export function survivingMermaidColours(html: string, css: string[], Window: new () => any): string[] {
  const w = new Window()
  const missed = new Set<string>()
  for (const [, svg] of html.matchAll(/<div class="m-(?:light|dark)">(<svg[\s\S]*?<\/svg>)/g)) {
    // parsed as XML: happy-dom's HTML parser drops every path of a Mermaid SVG, which once made a test pass on nothing
    w.document.body.innerHTML = `<div class="fig"></div>`
    w.document.querySelector(".fig").appendChild(w.document.importNode(new w.DOMParser().parseFromString(svg!, "image/svg+xml").documentElement, true))
    const root = w.document.querySelector(".fig svg")
    const id = root.getAttribute("id")
    const own = rulesOf(root.querySelector("style")?.textContent ?? "")
    const board = [...css.flatMap(rulesOf), ...own].filter((r) => /!important/.test(r.decls))
    const overrides = (el: any, prop: string) => board.some((r) => new RegExp(`(^|;)\\s*${prop}\\s*:[^;]*!important`).test(r.decls) && (() => { try { return el.matches(r.sel) } catch { return false } })())
    const report = (el: any, prop: string, why: string) => { if (!overrides(el, prop)) missed.add(`${id}: ${why} on <${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}"> in ${el.closest("g[class]")?.getAttribute("class") ?? "svg"}`.replace(/bsvg-\d+-/g, "bsvg-N-")) }
    for (const { sel, decls } of own) {
      for (const [decl, prop, val] of decls.matchAll(/(fill|stroke|color)\s*:\s*([^;]+)/g)) {
        const v = val!.trim()
        if (/!important/.test(decl!) || NOT_A_COLOUR.test(v) || !LITERAL.test(v)) continue
        let els: any[] = []
        try { els = [...root.querySelectorAll(sel)] } catch { continue }
        // a colour set on a group or a <marker> reaches the shapes inside it by inheritance
        if (prop !== "color") els = els.flatMap((el) => SHAPES.includes(el.tagName.toLowerCase()) ? [el] : [...el.querySelectorAll(SHAPES.join(","))].filter((s: any) => !s.hasAttribute(prop!)))
        for (const el of els) {
          const tag = el.tagName.toLowerCase()
          if (prop === "color" ? ["span", "p", "div"].includes(tag) : SHAPES.includes(tag)) report(el, prop!, `${sel.replace(/bsvg-\d+-/g, "bsvg-N-")} {${prop}: ${v}}`)
        }
      }
    }
    for (const el of [...root.querySelectorAll(SHAPES.join(","))]) for (const prop of ["fill", "stroke"]) {
      const v = (el.getAttribute(prop) ?? "").trim()
      if (v && !NOT_A_COLOUR.test(v)) report(el, prop, `${prop}="${v}"`)
    }
  }
  return [...missed]
}

/** How many drawn elements the figures hold, so a check that found nothing is told apart from a check that passed. */
export function drawnCounts(html: string, Window: new () => any): { nodes: number; links: number; markers: number } {
  const w = new Window()
  const c = { nodes: 0, links: 0, markers: 0 }
  for (const [, svg] of html.matchAll(/<div class="m-(?:light|dark)">(<svg[\s\S]*?<\/svg>)/g)) {
    const d = new w.DOMParser().parseFromString(svg!, "image/svg+xml")
    c.nodes += d.querySelectorAll(":is(.node,.rough-node) path, .node rect").length
    c.links += d.querySelectorAll(".flowchart-link").length
    c.markers += d.querySelectorAll(".marker path, .marker polygon").length
  }
  return c
}
