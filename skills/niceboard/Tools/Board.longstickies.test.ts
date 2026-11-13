import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as board from "./Board.ts"

const LONG = "word ".repeat(150).trim()
const SRC = `# T

## Z

\`\`\`board-stickies
- title: Short one
  body: fits easily
- title: Too long one
  kind: risk
  body: ${LONG}
- title: Long through its so line
  so: ${LONG}
\`\`\`
`

describe("long stickies are named by the compiler", () => {
  test("the limit is just above the measured 95th percentile, 500 characters", () => {
    expect((board as any).STICKY_LIMIT).toBe(500)
  })

  test("each sticky over the limit is found with its source line, title and length", () => {
    const found = (board as any).longStickies(SRC)
    expect(found.map((x: any) => [x.line, x.title, x.length])).toEqual([
      [8, "Too long one", LONG.length],
      [11, "Long through its so line", LONG.length],
    ])
  })

  test("a board whose stickies all fit has nothing to report", () => {
    expect((board as any).longStickies("```board-stickies\n- title: a\n  body: b\n```\n")).toEqual([])
  })

  test("the warning names the line, the title, the length and the limit, and suggests a split", () => {
    const [w] = (board as any).longStickyWarnings(SRC)
    expect(w).toContain("line 8")
    expect(w).toContain("Too long one")
    expect(w).toContain(`${LONG.length} characters`)
    expect(w).toContain("limit 500")
    expect(w).toContain("split it into several stickies")
  })
})

describe("Board.ts prints the warning and still builds", () => {
  function run(flag: string[]) {
    const dir = mkdtempSync(join(tmpdir(), "longsticky-"))
    const src = join(dir, "b.md")
    writeFileSync(src, SRC)
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "Board.ts"), src, "--no-diagrams", "--no-sketch", ...flag], { stdout: "pipe", stderr: "pipe" })
    return { code: r.exitCode, err: r.stderr.toString() }
  }

  test("a long sticky warns on stderr and the build succeeds", () => {
    const r = run([])
    expect(r.code).toBe(0)
    expect(r.err).toContain("Too long one")
    expect(r.err).toContain("Long through its so line")
  })

  test("--allow-long-stickies silences it", () => {
    const r = run(["--allow-long-stickies"])
    expect(r.code).toBe(0)
    expect(r.err).not.toContain("Too long one")
  })
})
