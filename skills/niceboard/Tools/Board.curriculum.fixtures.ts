// Two boards with no `board-curriculum` block, and the two ways they are built. The curriculum block's own CSS, script
// and runtime seam ride only on a board that has one, so each must build to the very bytes it builds to when the feature
// is not there at all: Board.curriculum.test.ts compares buildFixture with buildWithoutCurriculum, no golden value.
import { copyFileSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"

/** Stickies, a string between them, a decision card, a tally, a compare and a closing comment. */
export const PLAIN_BOARD = `---
type: brainstorm
---

# A plain board

Intro line.

\`\`\`board-idea
headline: |
  One idea.
  Two lines.
detail: The detail.
\`\`\`

## Findings {wide}

The lede of findings.

\`\`\`board-stickies
- title: Risk one
  body: "a \`code\` body"
  so: "So: act."
  kind: risk
  links:
    - to: Habit two
      rel: appuie
- title: Habit two
  kind: habit
\`\`\`

\`\`\`board-tally
- n: 3
  label: things counted
  pct: 40
\`\`\`

## Calls {wide}

\`\`\`board-decisions
- q: Pick one?
  context: Which way the thing goes.
  options:
    - pick: "Yes"
      effect: The thing goes left.
    - pick: "No"
      effect: The thing stays.
  lean: 0
  lean_why: left is where the work already is.
\`\`\`

\`\`\`board-compare
left:
  title: Before
  items: [a, b]
right:
  title: After
  items: [c]
\`\`\`
`

/** A searchable list and a facts page's reply box, the two blocks that bring their own CSS or drawer. */
export const LISTED_BOARD = `# A listed board

## Everything {wide}

\`\`\`board-index
facets: [kind]
items:
  - title: First
    meta: one
    tags: { kind: a }
  - title: Second
    meta: two
    tags: { kind: b }
\`\`\`

\`\`\`board-reply
to: Someone
lang: English
\`\`\`
`

const made = new Set<string>()
/** A temporary directory the suite removes at its end (`removeFixtureDirs`): every build here and in the test goes through it. */
export function fixtureDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix))
  made.add(d)
  return d
}
/** The directories `fixtureDir` has made and `removeFixtureDirs` has not yet removed. */
export const fixtureDirs = (): string[] => [...made]
/** Removes every directory `fixtureDir` made. */
export function removeFixtureDirs(): void {
  for (const d of made) rmSync(d, { recursive: true, force: true })
  made.clear()
}

/** The page this source builds to, with nothing machine-specific in it: no diagrams, no sketch bundle, a path-free theme name. */
export function buildFixture(src: string): string {
  const out = join(fixtureDir("nb-fixture-"), "fixture.board.html")
  return buildBoard(parseBoard(src), { out, source: "fixture.md", noDiagrams: true, noSketch: true, public: true })
}

/** The three files that are the curriculum feature: its module, its CSS and its script. */
export const CURRICULUM_FILES = ["BoardCurriculum.ts", "BoardCurriculum.css", "BoardCurriculum.js"]

// The feature removed: nothing to parse or render, the runtime left as it is, no CSS, no script.
const ABSENT = `// the curriculum feature, absent: a board with the block cannot build here, and the runtime is left as it is
export type Curriculum = never
export function parseCurriculum(): never { throw new Error("the curriculum feature is absent from this build") }
export function curriculumHtml(): never { throw new Error("the curriculum feature is absent from this build") }
export function curriculumRuntime(runtime: string): string { return runtime }
`

/**
 * The page this source builds to on a copy of Board.ts that has no curriculum feature. The copy sits in a temporary
 * directory where every other entry is a link to the real one, so the runtime, the CSS, the theme and every module are
 * the very files the real build reads, and only the three curriculum files are replaced by the feature's absence. A
 * board without the block that builds differently here than through buildFixture carries something of the feature.
 */
export function buildWithoutCurriculum(src: string): string {
  const here = import.meta.dir
  const tools = fixtureDir("nb-nocurriculum-")
  for (const e of readdirSync(here)) {
    if (CURRICULUM_FILES.includes(e)) continue
    // Board.ts is copied, not linked: a linked module runs from its real path and would import the real feature
    if (e === "Board.ts") copyFileSync(join(here, e), join(tools, e))
    else symlinkSync(join(here, e), join(tools, e))
  }
  writeFileSync(join(tools, "BoardCurriculum.ts"), ABSENT)
  writeFileSync(join(tools, "BoardCurriculum.css"), "")
  writeFileSync(join(tools, "BoardCurriculum.js"), "")
  const bare = require(join(tools, "Board.ts")) as typeof import("./Board.ts")
  const out = join(fixtureDir("nb-fixture-"), "fixture.board.html")
  return bare.buildBoard(bare.parseBoard(src), { out, source: "fixture.md", noDiagrams: true, noSketch: true, public: true })
}
