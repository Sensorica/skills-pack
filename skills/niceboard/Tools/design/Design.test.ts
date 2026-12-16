/**
 * The design template (`template: design`, the user 2026-11-29 19:27): the board a design is worked out on with the user,
 * the board of the V's prototype stage. Five required sections in order, stable card numbers, and the settled section
 * derived from the board's answers file.
 */
import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "../Board.ts"
import { DesignError, designBoard, isDesignSource, parseAnswers, readAnswers, sectionRole } from "./Design.ts"

const BOARD = join(import.meta.dir, "..", "Board.ts")

const card = (n: number, q: string) => `- n: ${n}\n  q: "${q}"\n  context: "c"\n  options:\n    - pick: "Oui"\n      effect: "e1"\n    - pick: "Non"\n      effect: "e2"\n`

/** The smallest French design source: the five sections, a figure, a Mermaid, an idea, cards. */
const SOURCE = (opts: { cards?: string; settled?: string; extra?: string; fm?: string } = {}) => `---
template: design
lang: fr
${opts.fm ?? ""}---
# Un design

L’intro.

\`\`\`board-idea
headline: "Une idée"
\`\`\`

## Aujourd’hui: ce que l’écran montre {wide}

Le point de départ.

![Capture](shot.png "Cliquer pour agrandir")

## Ce que tu as dit {wide}

> « Des mots. »

## Le design: la fenêtre {wide}

\`\`\`mermaid
flowchart LR
  a --> b
\`\`\`

## Les tranches {wide}

| Tranche | Quoi |
|---|---|
| T1 | x |

## Ce qui t’attend {wide}

\`\`\`board-decisions
${opts.cards ?? card(1, "Première question?") + card(2, "Deuxième question?")}\`\`\`
${opts.extra ?? ""}
## Déjà tranché {wide}

${opts.settled ?? "- **Le nom**: `template: design` (le 29 à 19:27)"}
`

const dir = mkdtempSync(join(tmpdir(), "design-"))
const OUT = join(dir, "d.html")
const build = (src: string, answers = [] as ReturnType<typeof parseAnswers>) =>
  buildBoard(designBoard(parseBoard(src), { out: OUT, answers }), { out: OUT, source: "d.md", sourcePath: join(dir, "d.md"), noDiagrams: true, noSketch: true })

describe("a design source", () => {
  test("is recognised by its frontmatter only", () => {
    expect(isDesignSource(SOURCE())).toBe(true)
    expect(isDesignSource("# T\n\ntemplate: design\n")).toBe(false)
  })

  test("compiles to the default board's composition, in French, with the lifecycle bar on the Design stage", () => {
    const html = build(SOURCE())
    expect(html).toContain('<html lang="fr"')
    expect(html).toContain('class="idea"')
    expect((html.match(/<section class="zone wide/g) ?? []).length).toBeGreaterThanOrEqual(6)
    expect(html).toContain('data-zoom')
    expect(html).toContain('id="nb-d1"')
    expect(html).toContain('<nav class="lifecycle"')
    expect(html).toContain('<span class="stage current" aria-current="step" data-stage="prototype">Design</span>')
  })
})

describe("the five required sections", () => {
  test("are recognised by their heading's opening words, in French or English, apostrophes and case aside", () => {
    expect(sectionRole("Aujourd’hui: ce que l’écran montre")).toBe("today")
    expect(sectionRole("Le design: la fenêtre assemblée")).toBe("design")
    expect(sectionRole("Les tranches")).toBe("slices")
    expect(sectionRole("Ce qui t'attend")).toBe("waiting")
    expect(sectionRole("Déjà tranché")).toBe("settled")
    expect(sectionRole("Already settled")).toBe("settled")
    expect(sectionRole("The design")).toBe("design")
    expect(sectionRole("Le designer")).toBe(null)
    expect(sectionRole("Ce que tu as dit")).toBe(null)
  })

  test("a missing one fails the build, naming it", () => {
    const src = SOURCE().replace("## Les tranches {wide}", "## Autre chose {wide}")
    expect(() => build(src)).toThrow(DesignError)
    expect(() => build(src)).toThrow(/« Les tranches »/)
  })

  test("a misordered one fails the build, naming it", () => {
    const src = SOURCE().replace("## Le design: la fenêtre {wide}", "## Tmp {wide}").replace("## Les tranches {wide}", "## Le design {wide}").replace("## Tmp {wide}", "## Les tranches {wide}")
    expect(() => build(src)).toThrow(/« Le design ».*avant.*« Les tranches »|« Les tranches ».*after.*« Le design »|order/)
  })

  test("a section given twice fails the build", () => {
    expect(() => build(SOURCE({ extra: "\n## Les tranches, encore {wide}\n\nx\n" }))).toThrow(/twice|deux fois/)
  })

  test("free sections sit anywhere", () => {
    expect(() => build(SOURCE({ extra: "\n## Après {wide}\n\nx\n" }))).not.toThrow()
  })
})

describe("stable card numbers", () => {
  test("a card shows the number its n: gives, not its place on the page", () => {
    const html = build(SOURCE({ cards: card(7, "Septième?") + card(3, "Troisième?") }))
    expect(html).toContain('data-d="7" id="nb-d7"')
    expect(html).toContain("<h3>7. Septième?</h3>")
    expect(html).toContain('data-d="3" id="nb-d3"')
  })

  test("the answer key stays the question (data-nk)", () => {
    const html = build(SOURCE({ cards: card(7, "Septième?") + card(3, "Troisième?") }))
    expect(html).toMatch(/data-nk="[^"]*card\/Septième\?"/)
  })

  test("a design card without n: fails the build", () => {
    expect(() => build(SOURCE({ cards: card(1, "A?").replace("- n: 1\n  q", "- q") }))).toThrow(/n:/)
  })

  test("two cards with one number fail the build", () => {
    expect(() => build(SOURCE({ cards: card(2, "A?") + card(2, "B?") }))).toThrow(/2/)
  })

  test("a number « Déjà tranché » already lists fails the build when an open card takes it again", () => {
    expect(() => build(SOURCE({ settled: "- **4. Une ancienne question** Oui (le 29 à 19:00)", cards: card(4, "Nouvelle?") + card(5, "Autre?") }))).toThrow(/4/)
  })

  test("answering a card never renumbers the others", () => {
    const answers = parseAnswers("## My answers: x\n\n- **1. Première question?** Oui\n", "2026-11-30T00:27:00.000Z")
    const html = build(SOURCE({ cards: card(1, "Première question?") + card(2, "Deuxième question?") + card(3, "Troisième?") }), answers)
    expect(html).not.toContain('id="nb-d1"')
    expect(html).toContain('data-d="2" id="nb-d2"')
    expect(html).toContain('data-d="3" id="nb-d3"')
  })

  test("on a board that is not a design board, a card's n: is honoured and a duplicate refused", () => {
    expect(buildBoard(parseBoard(`# T\n\n## Z\n\n\`\`\`board-decisions\n${card(9, "A?")}\`\`\`\n`), { out: OUT, source: "g.md", sourcePath: join(dir, "g.md"), noDiagrams: true, noSketch: true })).toContain('id="nb-d9"')
    expect(() => parseBoard(`# T\n\n## Z\n\n\`\`\`board-decisions\n${card(9, "A?")}${card(9, "B?")}\`\`\`\n`)).toThrow(/9/)
  })
})

describe("the settled section derived from the answers", () => {
  test("the answers file's lines are read with their number, question, pick, note and time", () => {
    const a = parseAnswers("## My answers: (1) x\n\n- **2. 2. Les projets?** Dans l’arbre\n  - Note (refines or overrides the pick): Un projet a un chantier.\n- Left open: 1, 3\n\n### Comments I pinned on the board\n- **5. Pas une réponse** non\n", "2026-11-30T00:27:00.000Z")
    expect(a).toEqual([{ q: "Les projets?", pick: "Dans l’arbre", note: "Un projet a un chantier.", at: "2026-11-30T00:27:00.000Z" }])
  })

  test("the answers log is read send by send, the last answer to a card winning, and never a replies file", () => {
    const d = mkdtempSync(join(tmpdir(), "design-log-"))
    writeFileSync(join(d, "b.answers-log.md"), "\n\n<!-- sent 2026-11-30T00:10:00.000Z -->\n## My answers: x\n\n- **1. Q?** Non\n\n\n<!-- sent 2026-11-30T00:27:00.000Z -->\n## My answers: x\n\n- **1. Q?** Oui\n")
    writeFileSync(join(d, "b.replies.jsonl"), '{"text":"- **9. Secret?** never"}\n')
    const a = readAnswers(join(d, "b.html"))
    expect(a.map((x) => [x.q, x.pick, x.at])).toEqual([["Q?", "Non", "2026-11-30T00:10:00.000Z"], ["Q?", "Oui", "2026-11-30T00:27:00.000Z"]])
  })

  test("without a log, the answers file is read, its time the file's", () => {
    const d = mkdtempSync(join(tmpdir(), "design-ans-"))
    writeFileSync(join(d, "b.answers.md"), "## My answers: x\n\n- **1. Q?** Oui\n")
    expect(readAnswers(join(d, "b.html")).map((x) => x.pick)).toEqual(["Oui"])
  })

  test("an answered card leaves the open set and is listed with the user's words, the local time and its stable number", () => {
    const answers = parseAnswers("## My answers: x\n\n- **2. Deuxième question?** Non\n  - Note (refines or overrides the pick): Pas encore.\n", "2026-11-30T00:27:00.000Z")
    const html = build(SOURCE(), answers)
    expect(html).not.toContain('id="nb-d2"')
    expect(html).toContain('id="nb-d1"')
    const settled = html.slice(html.lastIndexOf("Déjà tranché"))
    expect(settled).toContain("<strong>2. Deuxième question?</strong>")
    expect(settled).toContain("« Non »")
    expect(settled).toContain("« Pas encore. »")
    // 00:27 UTC on the 30th is 19:27 on the 29th in Toronto
    expect(settled).toContain("le 29 novembre à 19:27")
  })

  test("a question holding code, emphasis and a link settles on the text the page shows, as the export names it", () => {
    const md = 'Le `Board.ts` lit-il *vraiment* [#227](https://github.com/owner/repo/issues/227) & co?'
    const answers = parseAnswers("- **3. Le Board.ts lit-il vraiment #227 & co?** Oui\n", "2026-11-30T00:27:00.000Z")
    const html = build(SOURCE({ cards: card(1, "Première question?") + card(3, md) }), answers)
    expect(html).not.toContain('id="nb-d3"')
    expect(html.slice(html.lastIndexOf("Déjà tranché"))).toContain("« Oui »")
  })

  test("a card with a title settles on its q as written, the key its export carries", () => {
    const titled = card(4, "Le `q` brut?").replace('  context: "c"', '  title: "Un titre"\n  context: "c"')
    const answers = parseAnswers("- **Le `q` brut?** Non\n", "2026-11-30T00:27:00.000Z")
    expect(build(SOURCE({ cards: card(1, "Première question?") + titled }), answers)).not.toContain('id="nb-d4"')
  })

  test("hand-written entries stay, and the derived ones are added under them", () => {
    const answers = parseAnswers("- **1. Première question?** Oui\n", "2026-11-30T00:27:00.000Z")
    const html = build(SOURCE(), answers)
    const settled = html.slice(html.lastIndexOf("Déjà tranché"))
    expect(settled).toContain("<strong>Le nom</strong>")
    expect(settled.indexOf("Le nom")).toBeLessThan(settled.indexOf("1. Première question?"))
  })

  test("a hand-written entry for the same number is kept and the derived one not repeated", () => {
    const answers = parseAnswers("- **1. Première question?** Oui\n", "2026-11-30T00:27:00.000Z")
    const html = build(SOURCE({ settled: "- **1. Première question?** Oui, à la main" }), answers)
    expect(html.match(/1\. Première question\?/g)!.length).toBe(1)
  })

  test("an answer to a question the source no longer holds adds nothing, and a note alone settles nothing", () => {
    const answers = parseAnswers("- **8. Partie?** Oui\n- **1. Première question?** (no pick)\n  - Note (refines or overrides the pick): à voir\n", "2026-11-30T00:27:00.000Z")
    const html = build(SOURCE(), answers)
    expect(html).not.toContain("Partie?")
    expect(html).toContain('id="nb-d1"')
  })

  test("an English board writes the time in English", () => {
    const answers = parseAnswers("- **1. First?** Yes\n", "2026-11-30T00:27:00.000Z")
    const src = `---\ntemplate: design\n---\n# D\n\n## Today\n\nx\n\n## The design\n\nx\n\n## The slices\n\nx\n\n## What awaits you\n\n\`\`\`board-decisions\n${card(1, "First?")}\`\`\`\n\n## Already settled\n\n`
    const html = build(src, answers)
    expect(html).toContain("29 November at 19:27")
  })
})

describe("the lifecycle of a design board", () => {
  test("a design board is on the prototype stage, the bar defaulting to it", () => {
    expect(designBoard(parseBoard(SOURCE()), { out: OUT, answers: [] }).frontmatter!.lifecycle).toBe("prototype")
  })

  test("another stage fails the build", () => {
    expect(() => build(SOURCE({ fm: "lifecycle: architecture\n" }))).toThrow(/prototype/)
  })
})

describe("Board.ts", () => {
  test("builds a design source to <name>.html, and a missing section fails with its name", () => {
    const d = mkdtempSync(join(tmpdir(), "design-cli-"))
    writeFileSync(join(d, "x.md"), SOURCE())
    const ok = spawnSync("bun", [BOARD, join(d, "x.md"), "--no-sync", "--no-gh", "--no-diagrams", "--no-sketch"], { encoding: "utf8" })
    expect(ok.status, ok.stderr).toBe(0)
    expect(readFileSync(join(d, "x.html"), "utf8")).toContain('data-stage="prototype">Design</span>')
    writeFileSync(join(d, "y.md"), SOURCE().replace("## Déjà tranché {wide}", "## Fin {wide}"))
    const bad = spawnSync("bun", [BOARD, join(d, "y.md"), "--no-sync", "--no-gh", "--no-diagrams", "--no-sketch"], { encoding: "utf8" })
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain("« Déjà tranché »")
  })

  test("refuses --plain on a design source, leaving its page as it was", () => {
    const d = mkdtempSync(join(tmpdir(), "design-plain-"))
    writeFileSync(join(d, "x.md"), SOURCE())
    writeFileSync(join(d, "x.html"), "the board")
    const r = spawnSync("bun", [BOARD, join(d, "x.md"), "--plain", "--no-gh"], { encoding: "utf8" })
    expect(r.status).toBe(64)
    expect(r.stderr).toContain("no plain page")
    expect(readFileSync(join(d, "x.html"), "utf8")).toBe("the board")
  })
})
