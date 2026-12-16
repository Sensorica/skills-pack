// --no-sync on a lifecycle board warns, because it leaves the siblings not naming it back.
import { afterAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const BOARD = join(import.meta.dir, "Board.ts")
const dir = mkdtempSync(join(tmpdir(), "nosyncwarn-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const STICKIES = "# B\n\n## Z\n\n```board-stickies\n- title: one\n  kind: fact\n```\n"
const run = (file: string, ...flags: string[]) => spawnSync("bun", [BOARD, file, "--no-diagrams", "--no-sketch", ...flags], { cwd: dir, encoding: "utf8" })

describe("--no-sync on a lifecycle board", () => {
  const stage = join(dir, "stage.md")
  const plain = join(dir, "plain.md")
  writeFileSync(stage, `---\nlifecycle: brainstorm\n---\n${STICKIES}`)
  writeFileSync(plain, `---\n---\n${STICKIES}`)

  test("warns, and still builds", () => {
    const r = run(stage, "--no-sync")
    expect(r.status, r.stderr).toBe(0)
    expect(r.stderr).toContain("warning: --no-sync on a lifecycle board")
  })
  test("a synced build prints no such warning, though its own child runs with --no-sync", () => {
    const r = run(stage)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stderr).not.toContain("warning: --no-sync")
  })
  test("a board with no lifecycle: gets no warning", () => {
    const r = run(plain, "--no-sync")
    expect(r.stderr).not.toContain("warning: --no-sync")
  })
})
