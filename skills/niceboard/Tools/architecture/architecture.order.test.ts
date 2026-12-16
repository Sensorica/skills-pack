import { describe, expect, test } from "bun:test"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ArchitectureError, buildArchitecture, sectionOrder } from "./Architecture.ts"

// one decision, so the Decisions part exists: a board with no board-adrs block drops it (#614)
const ADRS = "```board-adrs\n- id: AD1\n  title: Pick a store\n  options:\n    - pick: Postgres\n      effect: A server to run.\n    - pick: SQLite\n      effect: A file next to the app.\n  lean: 1\n  touches: [app]\n```\n"
const build = (fm: string, prose = "Some words.\n", adrs = ADRS) =>
  buildArchitecture(
    `---\ntemplate: architecture\n${fm}---\n# T\n\n## Doc\n\n${prose}\n\`\`\`board-components\n- id: app\n  name: App\n  level: system\n  kind: service\n\`\`\`\n${adrs ? `\n${adrs}` : ""}`,
    { out: join(tmpdir(), "arch-order.html"), source: "arch.md", noDiagrams: true },
  )

const at = (html: string, id: string) => html.search(new RegExp(`<section (?:class="sect" )?id="${id}"`))
// the stamp registry and the figure counter are module state, so a second build of the same source numbers its figures anew
const norm = (html: string) => html.replace(/~\d+/g, "").replace(/nb-[a-z]+\d+/g, "nb-X").replace(/data-fig="\d+"/g, "data-fig")
const tocAt = (html: string, id: string) => html.indexOf(`<a href="#${id}"`)

describe("a Mermaid figure in a prose section shows once per theme", () => {
  const MERMAID = "```mermaid\nflowchart LR\n  a --> b\n```\n"
  const html = build("", MERMAID)
  const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"))
  const has = Bun.spawnSync(["bash", "-lc", "command -v mmdc"]).exitCode === 0

  test("the page's own CSS hides the dark variant by default and swaps the pair under html.dark, the marker shared/page.js sets", () => {
    expect(style).toMatch(/\.mermaid-dark\{display:none\}/)
    expect(style).toMatch(/html\.dark \.mermaid-dark\{display:block\}/)
    expect(style).toMatch(/html\.dark \.mermaid-light\{display:none\}/)
  })

  test.if(has)("the figure carries a light and a dark SVG, so the CSS above is what keeps one of them hidden", () => {
    expect(html).toContain('class="mermaid-light"')
    expect(html).toContain('class="mermaid-dark"')
  })
})

describe("section order (frontmatter `order:`)", () => {
  test("without the key the order is context, decisions, specification, prose, as before", () => {
    const html = build("")
    expect(sectionOrder(undefined)).toEqual(["context", "decisions", "specification", "prose"])
    const ids = ["context", "decisions", "specification", "doc"]
    expect(ids.every((i) => at(html, i) > 0 && tocAt(html, i) > 0)).toBe(true)
    expect(ids.map((i) => at(html, i))).toEqual(ids.map((i) => at(html, i)).sort((x, y) => x - y))
    expect(at(html, "context")).toBeGreaterThan(0)
    expect(ids.map((i) => tocAt(html, i))).toEqual(ids.map((i) => tocAt(html, i)).sort((x, y) => x - y))
    expect(tocAt(html, "context")).toBeGreaterThan(0)
  })

  test("naming the fixed order, or an empty `order:`, builds the same page as no key", () => {
    expect(norm(build("order: context, decisions, specification, prose\n"))).toBe(norm(build("")))
    expect(norm(build("order:\n"))).toBe(norm(build("")))
  })

  test("`order: context, prose, decisions, specification` puts the documents before the decisions, in the page and in the rail", () => {
    const html = build("order: context, prose, decisions, specification\n")
    expect(at(html, "context")).toBeGreaterThan(0)
    expect(at(html, "context")).toBeLessThan(at(html, "doc"))
    expect(at(html, "doc")).toBeLessThan(at(html, "decisions"))
    expect(at(html, "decisions")).toBeLessThan(at(html, "specification"))
    expect(tocAt(html, "context")).toBeLessThan(tocAt(html, "doc"))
    expect(tocAt(html, "doc")).toBeLessThan(tocAt(html, "decisions"))
    expect(tocAt(html, "decisions")).toBeLessThan(tocAt(html, "specification"))
  })

  test("with no board-adrs block the Decisions part is absent from the page and the rail, and the other parts keep their order", () => {
    for (const fm of ["", "order: context, prose, decisions, specification\n"]) {
      const html = build(fm, "Some words.\n", "")
      expect(at(html, "decisions")).toBe(-1)
      expect(tocAt(html, "decisions")).toBe(-1)
      const ids = fm ? ["context", "doc", "specification"] : ["context", "specification", "doc"]
      expect(ids.every((i) => at(html, i) > 0 && tocAt(html, i) > 0)).toBe(true)
      expect(ids.map((i) => at(html, i))).toEqual(ids.map((i) => at(html, i)).sort((x, y) => x - y))
      expect(ids.map((i) => tocAt(html, i))).toEqual(ids.map((i) => tocAt(html, i)).sort((x, y) => x - y))
    }
  })

  test("a part the key leaves out follows in the fixed order; an unknown or repeated part fails the build", () => {
    expect(sectionOrder("prose")).toEqual(["prose", "context", "decisions", "specification"])
    expect(sectionOrder("Specification, context")).toEqual(["specification", "context", "decisions", "prose"])
    expect(() => sectionOrder("context, intro")).toThrow(ArchitectureError)
    expect(() => sectionOrder("context, context")).toThrow(/named twice/)
  })
})
