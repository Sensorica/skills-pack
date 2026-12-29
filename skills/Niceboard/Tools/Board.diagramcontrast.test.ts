import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import * as board from "./Board.ts"
import { diagram } from "./Board.ts"
import { survivingMermaidColours } from "./shared/mermaidColours.ts"

const src = (defs: string) => `# T

## Z

\`\`\`mermaid
flowchart TD
  A --> B
${defs}
\`\`\`
`

describe("unreadable diagram classes are named by the compiler", () => {
  test("a dark fill with white text warns, even at high contrast, because hatching buries it", () => {
    const found = board.diagramContrastIssues(src("  classDef ok fill:#1f5130,stroke:#3fb950,color:#fff"))
    expect(found.map((x) => [x.line, x.cls])).toEqual([[8, "ok"]])
    expect(found[0]!.why).toContain("is dark")
  })

  test("low contrast text on a light fill warns", () => {
    const found = board.diagramContrastIssues(src("  classDef pale fill:#ffffff,color:#bbbbbb"))
    expect(found).toHaveLength(1)
    expect(found[0]!.why).toContain(":1")
  })

  test("a light fill with dark text passes", () => {
    expect(board.diagramContrastIssues(src("  classDef me fill:#e4eefa,stroke:#1F5FAD,color:#111,stroke-width:2px"))).toEqual([])
  })

  test("a classDef outside a mermaid block is ignored, and a named colour is skipped", () => {
    expect(board.diagramContrastIssues("classDef x fill:#000,color:#fff\n")).toEqual([])
    expect(board.diagramContrastIssues(src("  classDef n fill:navy,color:white"))).toEqual([])
  })

  test("the warning names the line, the class and a fix", () => {
    const [w] = board.diagramContrastWarnings(src("  classDef gap fill:#5a3d10,stroke:#d29922,color:#fff"))
    expect(w).toContain("line 8: classDef gap")
    expect(w).toContain("light fill with dark text")
  })
})

// Mermaid paints a subgraph #ffffde on #aaaa33 in its light theme and #474949 grey in its dark one, and sets an
// edge label on a #585858 plate in dark: measured on a board page, the border fell to 2.28:1 in light and 1.99:1
// in dark, the label text to 4.43:1. A board's subgraphs and edge labels take the board's tokens instead.
const SRC = `flowchart LR
  subgraph S["Server"]
    A[One] -->|calls| B[Two]
  end
  B --> C[Three]`

const CSS = readFileSync(join(import.meta.dir, "Board.css"), "utf8")
const ours = (s: string) => /cluster|edgeLabel|labelBkg/.test(s)

describe("a board's subgraphs and edge labels never keep Mermaid's colours", () => {
  test("every Mermaid colour on a subgraph or an edge label is overridden, in the light and the dark SVG", async () => {
    const html = diagram(SRC, false)
    expect(html).toContain('class="m-light"')
    expect(html).toContain('class="m-dark"')
    expect(html).toContain('class="cluster')
    const { Window } = await import("happy-dom")
    expect(survivingMermaidColours(html, [CSS], Window).filter(ours)).toEqual([])
    // the same check without the board's subgraph and edge-label rules finds Mermaid's colours, so it can fail
    const bare = CSS.split("\n").filter((l) => !/svg (\.cluster|\.edgeLabel)/.test(l)).join("\n")
    expect(bare).not.toBe(CSS)
    expect(survivingMermaidColours(html, [bare], Window).filter(ours).length).toBeGreaterThan(0)
  }, 60_000)
})

// On the architecture maps, Mermaid's `#bsvg-N .node circle` outranked the drill badge's own colours, which left its
// arrow in --bg on #ececff (1.13:1); a box description in --dim read 2.4:1 on its tinted fill, and a change chip in
// --warn under --bg text 4.05:1.
describe("the architecture maps keep their badges, descriptions and chips readable", () => {
  const MAPS_CSS = readFileSync(join(import.meta.dir, "architecture/maps.css"), "utf8")
  const MAPS_TS = readFileSync(join(import.meta.dir, "architecture/maps.ts"), "utf8")
  test("the drill badge's circle and arrow colours win over Mermaid's node rule", () => {
    expect(MAPS_CSS).toMatch(/\.drillb circle\{fill:var\(--accent\)!important;stroke:var\(--bg\)!important/)
    expect(MAPS_CSS).toMatch(/\.drillb text\{fill:var\(--bg\)!important/)
  })
  test("a box description is drawn in --ink, never --dim, and a change chip's ground leans toward --ink", () => {
    expect(MAPS_TS).toContain(":is(.c4t,.labelBkg,.c4d){color:var(--ink)!important}")
    expect(MAPS_TS).not.toMatch(/\.c4d\{color:var\(--dim\)/)
    expect(MAPS_TS).toContain("background:color-mix(in srgb,${ink} 80%,var(--ink))!important;color:var(--bg)!important")
  })
})
