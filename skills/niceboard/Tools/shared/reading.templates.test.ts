// The reading surface (demo#668): the brainstorm's look, handwritten fonts, dotted paper, wobbly borders and tilted notes,
// belongs to the brainstorm. Swept over every template: none but the brainstorm board draws that look, and the design board,
// which is compiled through the brainstorm's own drawBoard, is made a reading surface. A board without it is unchanged.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, handDrawn, parseBoard } from "../Board.ts"
import { designBoard } from "../design/Design.ts"

const TOOLS = join(import.meta.dir, "..")
const dir = mkdtempSync(join(tmpdir(), "nb-reading-"))
const OUT = join(dir, "d.html")
const build = (b: ReturnType<typeof parseBoard>) =>
  buildBoard(b, { out: OUT, source: "d.md", sourcePath: join(dir, "d.md"), noDiagrams: true, noSketch: true })

const DESIGN = `---
template: design
lang: fr
---

# Un design

Intro.

## Aujourd'hui

Ce que l'écran montre.

## Le design

Le dessin.

## Les tranches

| Tranche | Contenu |
|---|---|
| T1 | une |

## Ce qui t'attend

\`\`\`board-decisions
- n: 1
  q: "Laquelle ?"
  context: "Le contexte."
  options:
    - pick: "A"
      effect: "Ce que A change."
    - pick: "B"
      effect: "Ce que B change."
  lean: 0
  lean_why: "Pourquoi A."
\`\`\`

## Déjà tranché

- D1 · rien.
`
const BRAINSTORM = "# Un brainstorm\n\n## Idées\n\n```board-stickies\n- title: Une idée\n  body: son corps\n```\n"

const body = (html: string) => /<body[^>]*>/.exec(html)![0]

describe("the design board is a reading surface", () => {
  const html = build(designBoard(parseBoard(DESIGN), { out: OUT, answers: [] }))
  test("its body carries the reading surface and the reading styles ride with it", () => {
    expect(body(html)).toContain('data-surface="reading"')
    expect(html).toContain(readFileSync(join(TOOLS, "shared/reading.css"), "utf8"))
  })
  test("the reading styles take the handwritten fonts and the dotted paper away", () => {
    const css = readFileSync(join(TOOLS, "shared/reading.css"), "utf8")
    const root = /body\[data-surface="reading"\]\{([^}]*)\}/.exec(css)![1]!
    expect(root).toMatch(/--hand:[^;]*sans-serif/)
    expect(root).toContain("--title:var(--hand)")
    expect(root).toContain("background-image:none")
    expect(root).not.toMatch(/Kalam|Caveat|cursive/)
  })
  test("every reading rule hangs under the attribute, so no other board is touched", () => {
    const css = readFileSync(join(TOOLS, "shared/reading.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")
    for (const rule of css.split("}").map((r) => r.trim()).filter(Boolean)) {
      for (const sel of rule.split("{")[0]!.split(",")) expect(sel.trim().startsWith('body[data-surface="reading"]')).toBe(true)
    }
  })
})

describe("a brainstorm keeps its look", () => {
  const html = build(parseBoard(BRAINSTORM))
  test("no reading surface, no reading styles", () => {
    expect(body(html)).not.toContain("data-surface")
    expect(html).not.toContain('body[data-surface="reading"]')
  })
})

describe("diagrams", () => {
  test("hand-drawn by default, classic when asked, and a source's own look wins", () => {
    expect(handDrawn("flowchart LR\n  a-->b")).toContain("look: handDrawn")
    expect(handDrawn("flowchart LR\n  a-->b", "classic")).toContain("look: classic")
    expect(handDrawn("---\nconfig:\n  look: neo\n---\nflowchart LR\n  a-->b", "classic")).not.toContain("look: classic")
  })
})

// The sweep: the brainstorm look lives in the brainstorm board's files only (Board.css and the blocks only a brainstorm board
// draws). A template folder whose styles or scripts name the handwritten fonts would put the look back on a board that is not a
// brainstorm; the design template reaches it only through drawBoard, and the tests above cover that path.
const BRAINSTORM_FILES = new Set(["Board.css", "Board.ts", "BoardCurriculum.css", "BoardIndex.css", "cork.css", "shared/tally.css", "shared/reading.css"])
const LOOK = /var\(--hand\)|var\(--title\)|Kalam|Caveat/
const files = (d: string, rel = ""): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f), r = rel ? `${rel}/${f}` : f
    if (statSync(p).isDirectory()) return f === "node_modules" ? [] : files(p, r)
    return /\.(css|ts|js)$/.test(f) && !/\.test\.ts$/.test(f) ? [r] : []
  })

describe("sweep: no template but the brainstorm draws the brainstorm look", () => {
  const templates = readdirSync(TOOLS).filter((f) => statSync(join(TOOLS, f)).isDirectory() && !["node_modules", "shared", "render"].includes(f))
  test("the sweep sees the template folders", () => {
    for (const t of ["design", "meeting", "pr", "requirements", "implementation", "issues", "prototype"]) expect(templates).toContain(t)
  })
  for (const t of templates) {
    test(t, () => {
      const offenders = files(join(TOOLS, t), t).filter((f) => !BRAINSTORM_FILES.has(f) && LOOK.test(readFileSync(join(TOOLS, f), "utf8")))
      expect(offenders).toEqual([])
    })
  }
})

describe("`surface: reading` in a plain board's frontmatter", () => {
  const SRC = "---\nsurface: reading\n---\n\n# Talk notes\n\nIntro.\n\n## Argued {wide}\n\nA thesis.\n"
  test("asks for the reading page: the attribute and reading.css on a board with no template", () => {
    const b = parseBoard(SRC)
    expect(b.surface).toBe("reading")
    const html = build(b)
    expect(html).toContain('data-surface="reading"')
  })
  test("a board without it keeps the brainstorm surface", () => {
    const b = parseBoard(SRC.replace("surface: reading\n", "lang: en\n"))
    expect(b.surface).toBeUndefined()
    expect(build(b)).not.toContain('data-surface="reading"')
  })
})
