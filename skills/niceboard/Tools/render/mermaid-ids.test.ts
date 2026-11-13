// Two copies of a diagram, and two diagrams, on one page each style and draw only themselves. mermaid names every svg
// "my-svg" and scopes its stylesheet to #my-svg, so the dark copy's rules, coming later, painted the light copy too:
// black entity boxes in light mode on the requirements board. The copies also shared their marker and
// gradient ids, and a `url(#…)` resolves to the first element with that id in the document: the dark copy drew its
// arrowheads with the light copy's markers, which are hidden in dark.
import { describe, expect, test } from "bun:test"
import { ownId, render } from "./RenderMarkdown.ts"

const SVG = (fill: string) => `<svg id="my-svg" width="100%" xmlns="http://www.w3.org/2000/svg"><style>#my-svg{font-size:16px}#my-svg .entityBox{fill:${fill};}#my-svg .marker{fill:#333}</style><defs><marker id="my-svg_er-onlyOneEnd" class="marker"><path d="M0 0"/></marker><marker id="my-svg_er-onlyOneEnd-margin" class="marker"><path d="M0 0"/></marker><linearGradient id="my-svg-gradient"/></defs><g id="my-svg-entity-SERVEUR-0"><rect class="entityBox" fill="url(#my-svg-gradient)"/></g><path marker-end="url(#my-svg_er-onlyOneEnd)"/><path marker-start="url(#my-svg_er-onlyOneEnd-margin)"/></svg>`

const rootId = (svg: string) => /<svg\b[^>]*\bid="([^"]+)"/.exec(svg)![1]!
const idsOf = (svg: string) => [...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]!)
const refsOf = (svg: string) => [...svg.matchAll(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)|href="#([^"]+)"/g)].map((m) => (m[1] ?? m[2])!)

/** Every svg is drawn alone: its stylesheet selects only its own root, and each id it points at is its own and no other svg's. */
function drawsAlone(svgs: string[]) {
  const roots = svgs.map(rootId)
  expect(new Set(roots).size).toBe(svgs.length)
  svgs.forEach((s, i) => {
    const css = [...s.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("")
    const sel = [...css.matchAll(/#([\w-]+)(?=[\s.{,:>])/g)].map((m) => m[1])
    expect(sel.every((x) => x === roots[i])).toBe(true)
    const refs = refsOf(s)
    const others = new Set(svgs.filter((_, j) => j !== i).flatMap(idsOf))
    for (const r of refs) {
      expect(idsOf(s)).toContain(r)
      expect(others.has(r)).toBe(false)
    }
  })
}

describe("each rendered diagram has ids of its own", () => {
  test("two theme copies of two diagrams: four roots, each stylesheet and each reference staying inside its own svg", () => {
    const out = [ownId(SVG("#ECECFF"), "erDiagram A", "l"), ownId(SVG("#1f2020"), "erDiagram A", "d"), ownId(SVG("#ECECFF"), "flowchart B", "l"), ownId(SVG("#1f2020"), "flowchart B", "d")] as string[]
    drawsAlone(out)
    for (const s of out) {
      // the ids nothing inside points at stay shared by the copies, so a link to an entity works in either theme
      expect(s).toContain('id="my-svg-entity-SERVEUR-0"')
      expect(s).not.toMatch(/url\(#my-svg/)
    }
  })
  test("the same source and theme give the same ids, build after build", () => {
    expect(ownId(SVG("#fff"), "x", "l")).toBe(ownId(SVG("#fff"), "x", "l"))
  })
  const has = Bun.spawnSync(["bash", "-lc", "command -v mmdc"]).exitCode === 0
  test.if(has)("a page rendered with two diagrams, light and dark, draws each svg from its own stylesheet and its own markers", () => {
    const html = render("```mermaid\nflowchart LR\n  A[Alpha] --> B[Beta]\n```\n\n```mermaid\nerDiagram\n  SERVEUR ||--o{ SESSION : runs\n```\n")
    const svgs = [...html.matchAll(/<svg\b[\s\S]*?<\/svg>/g)].map((m) => m[0])
    expect(svgs).toHaveLength(4)
    expect(svgs.every((s) => refsOf(s).length > 0)).toBe(true)
    drawsAlone(svgs)
    // the entity ids a drawer link points at are the same in the light and the dark copy
    expect(idsOf(svgs[2]!).filter((x) => x.includes("entity-"))).toEqual(idsOf(svgs[3]!).filter((x) => x.includes("entity-")))
    expect(idsOf(svgs[2]!).some((x) => x.startsWith("my-svg-entity-"))).toBe(true)
  }, 60_000)
})
