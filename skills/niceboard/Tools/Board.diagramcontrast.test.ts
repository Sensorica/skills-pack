import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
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

// the user, 2026-11-15: diagrams in dark mode when the page is in dark mode, on this theme and on every theme.
// One project theme forced the light rendering on a #FFFFFF frame in every mode, so in dark
// the architecture board's Context map sat on a white slab, its boxes filled from the dark tokens. Each theme is loaded
// here with the board and map styles, put in dark the two ways a reader gets there (the OS, and the board's own switch
// where the theme answers to data-theme), and its figure frame, zoom viewer and shown rendering are read back.
const THEMES = join(import.meta.dir, "../themes")
const lum = (rgb: number[]) => { const [r, g, b] = rgb.map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05) }
const rgbOf = (c: string): number[] | null => {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())
  if (h) { const x = h[1]!.length === 3 ? h[1]!.split("").map((d) => d + d).join("") : h[1]!; return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) }
  const m = c.match(/\d+(\.\d+)?/g)
  return m && m.length >= 3 ? m.slice(0, 3).map(Number) : null
}
// what shared/page.js decides: the page is dark when its own background is
const pageDark = (rgb: number[]) => 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]! < 128
const mix = (a: number[], pa: number, b: number[]) => a.map((v, i) => v * pa + b[i]! * (1 - pa))

type Seen = { frame: number[]; viewer: number[]; shown: "light" | "dark"; tokens: Record<string, number[] | null> }
async function inDark(themeCss: string, how: "os" | "switch"): Promise<Seen | null> {
  const { Window } = await import("happy-dom")
  const { VIEWER_CSS } = await import("./render/DiagramViewer.ts")
  const w = new Window({ settings: { device: { prefersColorScheme: how === "os" ? "dark" : "light" } } })
  const d = w.document
  d.write(`<!doctype html><html><head><style>${themeCss}</style><style>${CSS}</style><style>${readFileSync(join(import.meta.dir, "architecture/maps.css"), "utf8")}</style><style>${VIEWER_CSS}</style></head><body><figure class="figwrap"><div class="fig"><div class="m-light">L</div><div class="m-dark">D</div></div></figure><div class="dv on"></div></body></html>`)
  const html = d.documentElement
  const bg = () => rgbOf(w.getComputedStyle(d.body).backgroundColor) ?? [255, 255, 255]
  if (how === "switch") {
    // the switch exists only on a theme whose background answers to data-theme, as shared/page.js probes it
    html.setAttribute("data-theme", "light"); const l = pageDark(bg())
    html.setAttribute("data-theme", "dark"); if (l === pageDark(bg())) return null
  }
  if (!pageDark(bg())) return null
  html.classList.add("dark")
  const cs = (s: string) => w.getComputedStyle(d.querySelector(s))
  const tok = (n: string) => rgbOf(w.getComputedStyle(html).getPropertyValue(n))
  return {
    frame: rgbOf(cs(".figwrap").backgroundColor)!,
    viewer: rgbOf(cs(".dv").backgroundColor)!,
    shown: cs(".m-dark").display !== "none" && cs(".m-light").display === "none" ? "dark" : "light",
    tokens: Object.fromEntries(["--bg", "--panel", "--ink", "--accent", "--dim"].map((n) => [n, tok(n)])),
  }
}

// the accent shares of a C4 box and of a person's box in dark, as maps.ts writes them into each map's own style
const MAPS_RULES = readFileSync(join(import.meta.dir, "architecture/maps.ts"), "utf8")
const C4_MIX = {
  box: Number(/\.k_store\) :is\([^)]*\)\{fill:color-mix\(in srgb,var\(--accent\) (\d+)%/.exec(MAPS_RULES)![1]) / 100,
  personDark: Number((/html\.dark #\$\{id\} \.k_person [^{]*\{fill:color-mix\(in srgb,var\(--accent\) (\d+)%/.exec(MAPS_RULES) ?? /\.k_person [^{]*\{fill:color-mix\(in srgb,var\(--accent\) (\d+)%/.exec(MAPS_RULES)!)[1]) / 100,
}

/** Every way a theme's diagrams fail dark mode, empty when they follow it. */
async function darkDiagramIssues(name: string, css: string): Promise<string[]> {
  const out: string[] = []
  for (const how of ["os", "switch"] as const) {
    const s = await inDark(css, how)
    if (!s) continue
    const at = `${name} (dark via ${how})`
    if (!pageDark(s.frame)) out.push(`${at}: the figure frame is light, rgb(${s.frame})`)
    if (!pageDark(s.viewer)) out.push(`${at}: the full-page viewer is light, rgb(${s.viewer})`)
    if (s.shown !== "dark") out.push(`${at}: the light rendering is shown`)
    // Mermaid's dark rendering writes its labels in #ccc and its edges in lightgrey; a board's labels take --ink
    for (const [what, c] of [["Mermaid's #ccc labels", [204, 204, 204]], ["--ink", s.tokens["--ink"]]] as const) {
      if (c && ratio(c as number[], s.frame) < 4.5) out.push(`${at}: ${what} on the frame read ${ratio(c as number[], s.frame).toFixed(2)}:1`)
    }
    // a C4 box (maps.ts C4_RULES): its label in --ink on the accent mixed into --panel
    const { "--ink": ink, "--accent": acc, "--panel": panel } = s.tokens
    if (ink && acc && panel) for (const p of [C4_MIX.box, C4_MIX.personDark]) {
      const r = ratio(ink, mix(acc, p, panel))
      if (r < 4.5) out.push(`${at}: --ink on a ${p * 100}% accent box read ${r.toFixed(2)}:1`)
    }
  }
  return out
}

describe("every theme's diagrams follow dark mode", () => {
  const themes = readdirSync(THEMES).filter((f) => f.endsWith(".css"))
  test("each theme is checked in dark at least once", async () => {
    expect(themes.length).toBeGreaterThan(5)
    for (const f of themes) expect(await inDark(readFileSync(join(THEMES, f), "utf8"), "os") ?? await inDark(readFileSync(join(THEMES, f), "utf8"), "switch")).not.toBeNull()
  }, 60_000)
  for (const f of themes) {
    test(`${f}: in dark, a dark frame and viewer, the dark rendering, labels at AA`, async () => {
      expect(await darkDiagramIssues(f, readFileSync(join(THEMES, f), "utf8"))).toEqual([])
    }, 60_000)
  }
  test("the rule that drew the white map is caught", async () => {
    // the rules one theme carried before 2026-11-15, the light rendering on a white frame and viewer in every mode, laid
    // on a theme that has the board's switch and no frame rule of its own,
    // so both ways into dark are read and the white frame is the forced rule's
    const forced = `html .fig .m-dark{display:none!important} html .fig .m-light{display:block!important}
html .figwrap{background:#FFFFFF!important} html .dv{background:#FFFFFF;color:#111111}`
    let base = ""
    for (const f of themes) {
      const css = readFileSync(join(THEMES, f), "utf8")
      if (!base && !css.includes(".figwrap") && await inDark(css, "switch")) base = f
    }
    expect(base).not.toBe("")
    const issues = await darkDiagramIssues("forced", readFileSync(join(THEMES, base), "utf8") + forced)
    expect(issues).toContain("forced (dark via os): the figure frame is light, rgb(255,255,255)")
    expect(issues).toContain("forced (dark via switch): the light rendering is shown")
    expect(issues.some((i) => /viewer is light/.test(i))).toBe(true)
  }, 60_000)
})

// the user, 2026-11-15 22:38, on the nixos-holochain project board: the graph was unreadable in dark mode on this theme;
// every diagram on every theme must be dark in dark mode and light in light mode, always legible, with the right contrast. The hand-drawn look
// filled every box and every epic group with diagonal hatch strokes that ran through the labels, and the graph's own
// colours (issues.css) were only checked by eye.
import { solidFills } from "./render/RenderMarkdown.ts"
import { graphSource } from "./issues/Issues.ts"
import { implementationGraph, parseImplementation } from "./implementation/Implementation.ts"

const HATCH = /stroke-width="(?:[2-9]|\d{2,})(?:\.\d+)?" fill="none"[^>]*\/><path d="[^"]*" stroke="[^"]+" stroke-width="[\d.]+" fill="none"/

describe("a hand-drawn shape is filled solid, never hatched under its label", () => {
  test("rough.js's hatch and outline become a solid fill in the hatch's colour under the outline", () => {
    const raw = `<g class="basic label-container"><path d="M0 0 C1 1, 2 2, 3 3 M4 4 C5 5, 6 6, 7 7" stroke="#e4eefa" stroke-width="4" fill="none" stroke-dasharray="0 0"/><path d="M0 0 C10 0, 20 0, 30 0 M30 0 C30 10, 30 20, 30 30" stroke="#1F5FAD" stroke-width="1.3" fill="none" stroke-dasharray="0 0"/></g>`
    const out = solidFills(raw)
    expect(out).not.toMatch(HATCH)
    expect(out).toContain(`<path d="M0 0 C10 0, 20 0, 30 0 L30 0 C30 10, 30 20, 30 30" stroke="none" fill="#e4eefa"/>`)
    expect(out).toContain(`stroke="#1F5FAD" stroke-width="1.3" fill="none"`)
    // two thin strokes (an edge drawn twice, a marker) are not a hatch and stay as they were
    const thin = `<path d="M0 0" stroke="#000" stroke-width="1" fill="none"/><path d="M1 1" stroke="#000" stroke-width="1" fill="none"/>`
    expect(solidFills(thin)).toBe(thin)
  })
  test("no figure of a board keeps a hatch, in the light or the dark SVG, and a classDef keeps its fill", () => {
    const html = diagram(`flowchart LR\n  subgraph S["Server"]\n    A[Adopter] --> B[Node]\n  end\n  B --> C[(Store)]\n  classDef me fill:#e4eefa,stroke:#1F5FAD,color:#111\n  class A me`, false)
    expect(html).toContain('class="m-dark"')
    expect(html).not.toMatch(HATCH)
    expect(html.match(/stroke="none" fill="#e4eefa"/g)?.length).toBe(2)
  }, 60_000)
  test("the issues graph and the implementation graph keep no hatch either", () => {
    const issues = diagram(graphSource([{ id: "E1", title: "First epic" }], [
      { id: "U1", title: "One", epic: "E1", depends_on: [] }, { id: "U2", title: "Two", epic: "E1", depends_on: ["U1"] },
    ] as never), false, false)
    expect(issues).toContain('class="cluster')
    expect(issues).not.toMatch(HATCH)
    const impl = diagram(implementationGraph(parseImplementation(IMPL_SRC)), false, false)
    expect(impl).toContain('class="m-dark"')
    expect(impl).not.toMatch(HATCH)
  }, 60_000)
})

const IMPL_SRC = "---\ntemplate: implementation\nrepo: acme/widgets\nboard: 3\ngh: off\n---\n# Build\n\n```board-epics\n- id: E1\n  title: First epic\n```\n\n```board-steps\n" +
  ["done", "doing", "waiting", "todo", "blocked"].map((s, k) => `- id: A${k}\n  title: Step ${k}\n  epic: E1\n  kind: feature\n  size: S\n  depends_on: []\n  status: ${s}\n  body: |\n    Body.\n`).join("") + "```\n"

/** The page in one mode, as the runtime sets it (html.dark from the page's own background), with a template's CSS. */
async function pageIn(themeCss: string, scheme: "light" | "dark", templateCss: string) {
  const { Window } = await import("happy-dom")
  const w = new Window({ settings: { device: { prefersColorScheme: scheme } } })
  const d = w.document
  d.write(`<!doctype html><html><head><style>${themeCss}</style><style>${templateCss}</style></head><body><figure class="figwrap"><div class="fig"></div></figure></body></html>`)
  const bg = rgbOf(w.getComputedStyle(d.body).backgroundColor) ?? [255, 255, 255]
  const dark = pageDark(bg)
  if (dark) d.documentElement.classList.add("dark")
  const tok = (n: string) => rgbOf(w.getComputedStyle(d.documentElement).getPropertyValue(n))
  return { dark, frame: rgbOf(w.getComputedStyle(d.querySelector(".figwrap")).backgroundColor)!, tok }
}

const ISSUES_CSS = readFileSync(join(import.meta.dir, "issues/issues.css"), "utf8")
// the accent shares issues.css mixes into --panel: an undecided node, then the three verdicts
const share = (sel: string, token: string) => Number(new RegExp(`${sel} :is\\([^)]*\\)\\)?\\{fill:color-mix\\(in srgb,var\\(${token}\\) (\\d+)%`).exec(ISSUES_CSS)![1]) / 100

describe("the issues and implementation graphs read at AA on every theme, light and dark", () => {
  const themes = readdirSync(THEMES).filter((f) => f.endsWith(".css"))
  const fills = { node: ["--dim", share(":is\\(\\.node,\\.rough-node\\)", "--dim")], create: ["--ok", share("g\\.v-create", "--ok")], later: ["--warn", share("g\\.v-later", "--warn")], skip: ["--dim", share("g\\.v-skip", "--dim")] } as const
  test("the shares are read from issues.css", () => {
    expect(Object.values(fills).every(([, p]) => p > 0 && p < 1)).toBe(true)
  })
  for (const f of themes) for (const scheme of ["light", "dark"] as const) {
    test(`${f} in ${scheme}: node labels, group titles, edges and outlines`, async () => {
      const p = await pageIn(readFileSync(join(THEMES, f), "utf8"), scheme, ISSUES_CSS)
      const ink = p.tok("--ink")!, dim = p.tok("--dim")!, panel = p.tok("--panel")!
      const out: string[] = []
      for (const [name, [token, share]] of Object.entries(fills)) {
        const r = ratio(ink, mix(p.tok(token)!, share, panel))
        if (r < 4.5) out.push(`${name} label ${r.toFixed(2)}:1`)
      }
      // an epic group's title is text, in the colour issues.css gives it; every edge and outline is --dim, a 3:1 part
      const title = /\.cluster \.nodeLabel\{color:var\((--[a-z]+)\)/.exec(ISSUES_CSS)![1]!
      const t = ratio(p.tok(title)!, p.frame)
      if (t < 4.5) out.push(`group title in ${title} ${t.toFixed(2)}:1 on the frame`)
      const e = ratio(dim, p.frame)
      if (e < 3) out.push(`edges and outlines ${e.toFixed(2)}:1 on the frame`)
      // the implementation graph's status boxes keep their own fills: each box stands off the frame at 3:1, by its fill
      // (a pastel on a dark frame) or by its outline (a dark hue on a light one)
      for (const def of implementationGraph(parseImplementation(IMPL_SRC)).match(/classDef \S+ [^\n]+/g) ?? []) {
        const fill = rgbOf(/fill:(#[0-9a-f]{6})/i.exec(def)![1]!)!, stroke = rgbOf(/stroke:(#[0-9a-f]{6})/i.exec(def)![1]!)!
        const r = Math.max(ratio(fill, p.frame), ratio(stroke, p.frame))
        if (r < 3) out.push(`${def.split(" ")[1]} box ${r.toFixed(2)}:1 on the frame`)
      }
      expect(out.map((o) => `${f} ${scheme}: ${o}`)).toEqual([])
    }, 60_000)
  }
})
