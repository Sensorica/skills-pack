// S9 (demo#828): a build writes board.json beside board.html, from the same tree, and board.html does not change (J1, J3, J4).
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { boardJsonPath, buildBoardOutputs, buildBoardWith, parseBoard } from "./Board.ts"
import type { BoardDoc, Block } from "./shared/board-json.ts"

// the CLI tests start a bun process per compile, which takes seconds under load
setDefaultTimeout(60_000)

const dir = mkdtempSync(join(tmpdir(), "board-json-"))
// the fixture is its own repo root: the json's source is repo-relative, so without this marker the expected "x.md" would depend on
// whether TMPDIR sits inside a git checkout (the merge gate runs it that way) and the source would carry that checkout's path
mkdirSync(join(dir, ".git"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff;--fg:#111}\n")

/** One board that holds every block kind Board.ts compiles, so each branch of the mapping is exercised. */
const RICH = `---
type: brainstorm
lang: fr
---

# A rich *board*

Intro line, before any zone.

\`\`\`board-idea
headline: |
  One idea.
detail: The detail.
\`\`\`

\`\`\`board-decisions
- q: Hero call?
  context: A card in the hero.
  options:
    - pick: "Yes"
      effect: Goes.
    - pick: "No"
      effect: Stays.
\`\`\`

## Findings {wide}

The lede of findings.

Some **markdown** after the lede.

\`\`\`board-stickies
- title: Risk one
  kind: risk
- title: Habit two
  kind: habit
\`\`\`

\`\`\`board-tally
- n: 3
  label: things
\`\`\`

## Flow

\`\`\`mermaid
%% caption: The flow
flowchart TD
  A --> B
\`\`\`

\`\`\`board-compare
left:
  title: Left
  items: [a]
right:
  title: Right
  items: [b]
\`\`\`

## Calls

\`\`\`board-decisions
- q: Pick one?
  context: Which way the thing goes.
  options:
    - pick: "Yes"
      effect: The thing goes left.
    - pick: "No"
      effect: The thing stays.
  lean: 1
  lean_why: stays is the cheaper road.
- q: Pick one?
  context: The same question twice.
  options:
    - pick: A
      effect: a
  tick: true
\`\`\`

\`\`\`board-reply
to: Marc
hint: Say it your way.
\`\`\`

\`\`\`board-index
items:
  - title: One entry
\`\`\`

\`\`\`board-sketch
hint: draw here
\`\`\`
`

const SMALL = "# Small\n\n## Z\n\nJust text.\n\n```board-decisions\n- q: Go?\n  context: c\n  options:\n    - pick: a\n      effect: e\n    - pick: b\n      effect: f\n```\n"

const optsFor = (name: string) => ({ out: join(dir, `${name}.html`), source: `${name}.md`, sourcePath: join(dir, `${name}.md`), themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

const blocksOf = (d: BoardDoc): Block[] => [...d.intro, ...d.zones.flatMap((z) => z.blocks)]
const decisions = (d: BoardDoc) => blocksOf(d).filter((b): b is Extract<Block, { type: "decision" }> => b.type === "decision")

describe("boardJsonPath", () => {
  test.each([
    ["/x/a.html", "/x/a.board.json"],
    ["/x/a.board.html", "/x/a.board.json"],
    ["/x/a.b.board.html", "/x/a.b.board.json"],
    ["/x/a.htm", "/x/a.board.json"],
  ])("%s keeps %s", (out, json) => expect(boardJsonPath(out)).toBe(json))
})

describe("buildBoardOutputs: one parse, two targets (J1, J4)", () => {
  const board = () => parseBoard(RICH)

  test("board.html is exactly what buildBoardWith returns, and so is the manifest", () => {
    const a = buildBoardWith(board(), optsFor("rich"))
    const b = buildBoardOutputs(board(), optsFor("rich"))
    expect(b.html).toBe(a.html)
    expect(b.manifest).toEqual(a.manifest)
  })

  test("a build's keys never leak into the next build's html", () => {
    const first = buildBoardWith(board(), optsFor("rich")).html
    buildBoardOutputs(parseBoard(SMALL), optsFor("small"))
    expect(buildBoardWith(board(), optsFor("rich")).html).toBe(first)
  })

  test("the json is drawn from the board that was built: its title, source, html name and language", () => {
    const { json } = buildBoardOutputs(board(), optsFor("rich"))
    expect(json.schema).toBe("niceboard/board@1")
    expect(json.title).toBe("A rich *board*")
    expect(json.html).toBe("rich.html")
    expect(json.lang).toBe("fr")
    expect(json.template).toBe("brainstorm")
    expect(json.zones.map((z) => z.title)).toEqual(["Findings", "Flow", "Calls"])
  })

  test("a board without a lang is english", () => {
    expect(buildBoardOutputs(parseBoard(SMALL), optsFor("small")).json.lang).toBe("en")
  })
})

describe("every block is a typed node", () => {
  const { json, html } = buildBoardOutputs(parseBoard(RICH), optsFor("rich"))

  test("the hero holds a markdown block, a placeholder for the idea and the decision card", () => {
    expect(json.intro.map((b) => b.type)).toEqual(["markdown", "placeholder", "decision"])
    const idea = json.intro[1]!
    expect(idea.type === "placeholder" && idea.kind).toBe("idea")
  })

  test("a zone's lede is kept as its first markdown block, not dropped", () => {
    const findings = json.zones[0]!
    const lede = findings.blocks[0]!
    expect(lede.type === "markdown" && lede.text).toBe("The lede of findings.")
    expect(findings.blocks.map((b) => b.type)).toEqual(["markdown", "markdown", "placeholder", "placeholder"])
  })

  test("what Board.ts draws without a native shape becomes a placeholder naming its kind", () => {
    const kinds = blocksOf(json).flatMap((b) => (b.type === "placeholder" ? [b.kind] : []))
    expect(kinds).toEqual(["idea", "stickies", "tally", "mermaid", "compare", "index", "sketch"])
  })

  test("a decision card carries its question, context, options, lean and tick", () => {
    const [hero, one, two] = decisions(json)
    expect(hero!.q).toBe("Hero call?")
    expect(one).toMatchObject({ q: "Pick one?", context: "Which way the thing goes.", lean: 1, options: [{ pick: "Yes", effect: "The thing goes left." }, { pick: "No", effect: "The thing stays." }] })
    expect(one!.tick).toBeUndefined()
    expect(two!.tick).toBe(true)
    expect(two!.lean).toBeUndefined()
  })

  test("a reply keeps who it answers and its hint", () => {
    const r = blocksOf(json).find((b) => b.type === "reply")
    expect(r).toMatchObject({ type: "reply", to: "Marc", hint: "Say it your way." })
  })

  test("a placeholder gets a title a reader can show", () => {
    const titles = Object.fromEntries(blocksOf(json).flatMap((b) => (b.type === "placeholder" ? [[b.kind, b.title]] : [])))
    expect(titles.mermaid).toBe("The flow")
    expect(titles.stickies).toBe("2 stickies")
    expect(titles.idea).toBe("One idea.")
  })

  test("no block holds HTML or script (J3)", () => {
    const text = JSON.stringify(json)
    expect(text).not.toMatch(/<\/?(script|div|span|style|section|button|svg|figure)\b/i)
    expect(text).not.toContain("BRAINSTORM_KEY")
    expect(text.length).toBeLessThan(html.length / 10)
  })
})

describe("ids and anchors tie a block to board.html", () => {
  const { json, html } = buildBoardOutputs(parseBoard(RICH), optsFor("rich"))

  test("a decision's id is the data-nk key its card carries in board.html", () => {
    for (const d of decisions(json)) expect(html).toContain(`data-nk="${d.id}"`)
  })

  test("two cards with the same question get different ids, as they get different keys in the html", () => {
    const [, one, two] = decisions(json)
    expect(one!.id).not.toBe(two!.id)
  })

  test("every anchor names an element id of board.html, or the top of the page", () => {
    const anchors = [...json.zones.map((z) => z.anchor), ...blocksOf(json).flatMap((b) => ("anchor" in b ? [b.anchor] : []))]
    for (const a of anchors) expect(a === "top" || html.includes(`id="${a}"`)).toBe(true)
  })

  test("block ids are unique inside the board", () => {
    const ids = blocksOf(json).map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test("the ids of a board do not move between two compilations", () => {
    const again = buildBoardOutputs(parseBoard(RICH), optsFor("rich")).json
    expect(JSON.stringify(again)).toBe(JSON.stringify(json))
  })
})

describe("the CLI writes board.json beside board.html", () => {
  const run = (src: string, extra: string[] = []) => {
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "Board.ts"), src, "--no-diagrams", "--no-sketch", "--no-gh", "--no-sync", ...extra], { cwd: dir })
    return { code: r.exitCode, err: r.stderr.toString() }
  }

  test("x.md --out x.html gives x.board.json with the same html as the build function", () => {
    writeFileSync(join(dir, "cli.md"), SMALL)
    const out = join(dir, "cli.html")
    expect(run(join(dir, "cli.md"), ["--out", out]).code).toBe(0)
    const json = JSON.parse(readFileSync(join(dir, "cli.board.json"), "utf8")) as BoardDoc
    expect(json.html).toBe("cli.html")
    expect(decisions(json).map((d) => d.q)).toEqual(["Go?"])
    expect(json.source).toBe("cli.md")
    expect(readFileSync(out, "utf8")).toContain(`data-nk="${decisions(json)[0]!.id}"`)
  })

  test("compiling twice leaves board.html byte-identical, and board.json too (J4)", () => {
    writeFileSync(join(dir, "same.md"), SMALL)
    const out = join(dir, "same.html")
    expect(run(join(dir, "same.md"), ["--out", out]).code).toBe(0)
    const [html, json] = [readFileSync(out, "utf8"), readFileSync(join(dir, "same.board.json"), "utf8")]
    expect(run(join(dir, "same.md"), ["--out", out]).code).toBe(0)
    expect(readFileSync(out, "utf8")).toBe(html)
    expect(readFileSync(join(dir, "same.board.json"), "utf8")).toBe(json)
  })

  test("a --public build writes it too, and --plain and --embed write none", () => {
    writeFileSync(join(dir, "pub.md"), SMALL)
    expect(run(join(dir, "pub.md"), ["--out", join(dir, "pub.html"), "--public"]).code).toBe(0)
    expect(JSON.parse(readFileSync(join(dir, "pub.board.json"), "utf8")).source).toBe("pub.md")
    expect(run(join(dir, "pub.md"), ["--out", join(dir, "pl.html"), "--plain"]).code).toBe(0)
    expect(run(join(dir, "pub.md"), ["--out", join(dir, "em.html"), "--embed"]).code).toBe(0)
    for (const n of ["pl", "em"]) expect(Bun.file(join(dir, `${n}.board.json`)).size).toBe(0)
  })

  test("x.board.html as the output name gives x.board.json", () => {
    writeFileSync(join(dir, "nm.md"), SMALL)
    expect(run(join(dir, "nm.md"), ["--out", join(dir, "nm.board.html")]).code).toBe(0)
    expect(JSON.parse(readFileSync(join(dir, "nm.board.json"), "utf8")).html).toBe("nm.board.html")
  })
})
