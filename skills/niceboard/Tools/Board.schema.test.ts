// S10 (demo#829): the board.json contract is one Effect Schema value; the types and the exported JSON Schema come out of it (J2, J3, J5, B3).
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { Either } from "effect"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { buildBoardOutputs, parseBoard } from "./Board.ts"
import { boardDocRefusal, boardJsonSchema, decodeBoardDoc, SCHEMA_ID, type BoardDoc } from "./shared/board-json.ts"

// the CLI tests start a bun process per compile, which takes seconds under load
setDefaultTimeout(60_000)

const dir = mkdtempSync(join(tmpdir(), "board-schema-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff;--fg:#111}\n")

const SCHEMA_FILE = join(import.meta.dir, "shared", "board.schema.json")
const BOARD_JSON = join(import.meta.dir, "shared", "board-json.ts")

/** Every block kind Board.ts compiles, so each branch of the schema meets a real board. */
const RICH = `---
type: brainstorm
lang: fr
---

# A rich board

Intro line.

\`\`\`board-idea
headline: One idea.
\`\`\`

## Findings

The lede.

\`\`\`board-stickies
- title: Risk one
  kind: risk
\`\`\`

\`\`\`board-tally
- n: 3
  label: things
\`\`\`

\`\`\`mermaid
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
  context: Which way.
  options:
    - pick: "Yes"
      effect: Left.
    - pick: "No"
      effect: Stays.
  lean: 0
  lean_why: left is where the work is.
- q: Tick it
  context: One option.
  options:
    - pick: Done
      effect: Ticked.
  tick: true
\`\`\`

\`\`\`board-reply
to: Marc
hint: Your words.
\`\`\`

\`\`\`board-index
items:
  - title: One entry
\`\`\`

\`\`\`board-sketch
hint: draw
\`\`\`
`

const opts = (name: string) => ({ out: join(dir, `${name}.html`), source: `${name}.md`, sourcePath: join(dir, `${name}.md`), themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const compiled = () => JSON.parse(JSON.stringify(buildBoardOutputs(parseBoard(RICH), opts("rich")).json)) as BoardDoc

/** A copy of the compiled board with one change deep inside, as plain JSON (what a reader gets from disk). */
const changed = (edit: (d: any) => void) => {
  const d = compiled() as any
  edit(d)
  return d
}

describe("the exported JSON Schema is the schema value, serialised", () => {
  test("regenerating it gives exactly the committed board.schema.json", () => {
    expect(JSON.stringify(boardJsonSchema, null, 2) + "\n").toBe(readFileSync(SCHEMA_FILE, "utf8"))
  })

  test("the CLI prints the same schema, so the file is never written by hand", () => {
    const r = Bun.spawnSync(["bun", BOARD_JSON, "schema"])
    expect(r.exitCode).toBe(0)
    expect(r.stdout.toString()).toBe(readFileSync(SCHEMA_FILE, "utf8"))
  })

  test("the committed schema names the contract: its id, the four block types, and no extra properties", () => {
    const text = readFileSync(SCHEMA_FILE, "utf8")
    for (const t of ["decision", "reply", "markdown", "placeholder", SCHEMA_ID]) expect(text).toContain(`"${t}"`)
    expect(text).toContain('"additionalProperties": false')
  })

  test("the types come out of the schema: the module declares no block type by hand", () => {
    const src = readFileSync(BOARD_JSON, "utf8")
    expect(src).toContain("export type BoardDoc = typeof BoardDoc.Type")
    expect(src).not.toMatch(/export type (Decision|Reply|Markdown|Placeholder)Block = \{/)
  })
})

describe("every compiled board.json validates", () => {
  test("the board of every block kind", () => {
    const r = decodeBoardDoc(compiled())
    expect(Either.isRight(r)).toBe(true)
  })

  test("a small board, and a board with no zone at all", () => {
    for (const src of ["# Small\n\n## Z\n\nJust text.\n", "# Only a title\n\nAnd an intro.\n"]) {
      const json = JSON.parse(JSON.stringify(buildBoardOutputs(parseBoard(src), opts("small")).json))
      expect(Either.isRight(decodeBoardDoc(json))).toBe(true)
    }
  })

  test("the file the CLI writes beside the page", () => {
    writeFileSync(join(dir, "cli.md"), RICH)
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "Board.ts"), join(dir, "cli.md"), "--out", join(dir, "cli.html"), "--no-diagrams", "--no-sketch", "--no-gh", "--no-sync", "--theme", join(dir, "t.css")], { cwd: dir })
    expect(r.exitCode).toBe(0)
    const decoded = decodeBoardDoc(JSON.parse(readFileSync(join(dir, "cli.board.json"), "utf8")))
    expect(Either.isRight(decoded)).toBe(true)
  })

  test("the decoded board is the board that was written", () => {
    const json = compiled()
    const r = decodeBoardDoc(json)
    expect(Either.isRight(r) && r.right).toEqual(json)
  })
})

describe("what the schema refuses, with a message (J3)", () => {
  const refusal = (d: unknown) => {
    const r = decodeBoardDoc(d)
    return Either.isLeft(r) ? boardDocRefusal(r.left) : null
  }

  test("a block with an unknown type", () => {
    const why = refusal(changed((d) => { d.zones[0].blocks[1].type = "html" }))
    expect(why).not.toBeNull()
    expect(why).toContain("html")
    for (const known of ["decision", "reply", "markdown", "placeholder"]) expect(why).toContain(known)
  })

  test("an unknown type in the hero is refused as well", () => {
    expect(refusal(changed((d) => { d.intro[0].type = "script" }))).toContain("script")
  })

  test("a block that lost a field", () => {
    const why = refusal(changed((d) => { delete d.zones[1].blocks.find((b: any) => b.type === "decision").q }))
    expect(why).toContain("q")
  })

  test("a schema id that is not niceboard/board@1", () => {
    expect(refusal(changed((d) => { d.schema = "niceboard/board@2" }))).toContain("niceboard/board@1")
  })

  test("a decision with no option, an anchor that is no fragment, an empty id", () => {
    expect(refusal(changed((d) => { d.zones[1].blocks.find((b: any) => b.type === "decision").options = [] }))).not.toBeNull()
    expect(refusal(changed((d) => { d.zones[1].anchor = "not a fragment" }))).not.toBeNull()
    expect(refusal(changed((d) => { d.zones[0].blocks[0].id = "" }))).not.toBeNull()
  })

  test("a placeholder kind the contract does not know", () => {
    expect(refusal(changed((d) => { d.zones[0].blocks.find((b: any) => b.type === "placeholder").kind = "iframe" }))).toContain("iframe")
  })

  test("text that is no board at all", () => {
    for (const bad of [null, "x", 3, [], {}]) expect(refusal(bad)).not.toBeNull()
  })

  test("a refusal never throws", () => {
    expect(() => decodeBoardDoc({ schema: SCHEMA_ID, zones: "nope" })).not.toThrow()
  })
})

// The schema costs effect, and effect is not paid on every build: Board.ts builds through shared/board-doc.ts, which
// takes only types from board-json.ts (erased at build). Measured with effect on the path: a tiny build went from
// 0.12 s to 0.33 s, and three tests elsewhere ran out of their 5 s.
describe("the build pays nothing for the schema", () => {
  /** The bare packages Board.ts's runtime imports reach; a type-only import is erased, so it does not count. */
  const runtimePackages = (entry: string): Map<string, string> => {
    const t = new Bun.Transpiler({ loader: "tsx" })
    const seen = new Set<string>(), found = new Map<string, string>()
    const walk = (f: string) => {
      if (seen.has(f)) return
      seen.add(f)
      for (const i of t.scanImports(readFileSync(f, "utf8").replace(/^#!.*/, ""))) {
        if (i.path.startsWith(".")) {
          let p = resolve(dirname(f), i.path)
          if (!existsSync(p)) for (const x of [".ts", ".tsx", ".js"]) if (existsSync(p + x)) { p += x; break }
          if (existsSync(p) && /\.(ts|tsx|js)$/.test(p)) walk(p)
        } else if (!/^(node:|bun)/.test(i.path)) found.set(i.path.split("/")[0]!, f)
      }
    }
    walk(entry)
    return found
  }

  test("no module Board.ts imports at run time imports effect", () => {
    const pkgs = runtimePackages(join(import.meta.dir, "Board.ts"))
    expect(pkgs.get("effect") ?? null).toBeNull()
    // the walk sees bare packages at all (yaml comes in through dogfood/Session.ts), so an empty map proves nothing
    expect(pkgs.has("yaml")).toBe(true)
  })
})
