import { describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, MOTION_CSS, parseBoard } from "../Board.ts"
import { buildArchitecture } from "../architecture/Architecture.ts"
import { buildInterfaces } from "../interfaces/Interfaces.ts"
import { buildIssues } from "../issues/Issues.ts"
import { buildMeeting } from "../meeting/Meeting.ts"
import { buildPR } from "../pr/PR.ts"
import { buildRequirements } from "../requirements/Requirements.ts"

const tmp = mkdtempSync(join(tmpdir(), "motion-"))
const FIXTURE = readFileSync(join(import.meta.dir, "../requirements/fixtures/sample.md"), "utf8")
// the interfaces fixtures name each other by repo-relative paths, so they read from a git repo of their own
const IFACE_REPO = mkdtempSync(join(tmpdir(), "motion-iface-"))
Bun.spawnSync(["git", "init", "-q", IFACE_REPO])
cpSync(join(import.meta.dir, "../interfaces/fixtures"), join(IFACE_REPO, "fixtures"), { recursive: true })
const IFACE = join(IFACE_REPO, "fixtures/sample.md")
const MEETING = `---
template: meeting
topic: "Dev sync"
---

# Dev sync

## TL;DR

Short.

## Notes

Something said.
`
const BOARD = `# Motion board

## Zone

- a note
`
const PR_DATA = {
  forge: "github", repo: "o/r", number: 1, title: "t", url: "https://example.com/1", author: "a", draft: false, base: "main", head: "h",
  baseSha: "aaaaaaaaaa", headSha: "bbbbbbbbbb", body: "", createdAt: "2026-01-01T00:00:00Z", commits: [], checks: [], files: [], tree: [], gatheredAt: "2026-01-01T00:00:00Z",
}

function pages(): Record<string, string> {
  writeFileSync(join(tmp, "t.css"), ":root{--bg:#fff}")
  writeFileSync(join(tmp, "pr.json"), JSON.stringify(PR_DATA))
  const theme = { themeFile: join(tmp, "t.css") }
  return {
    brainstorm: buildBoard(parseBoard(BOARD), { out: join(tmp, "b.html"), source: "b.md", ...theme, noDiagrams: true, noSketch: true }),
    meeting: buildMeeting(MEETING, { out: join(tmp, "m.html"), source: "m.md", ...theme }),
    requirements: buildRequirements(FIXTURE, { out: join(tmp, "r.html"), source: "sample.md", sourcePath: join(import.meta.dir, "../requirements/fixtures/sample.md"), ...theme }),
    architecture: buildArchitecture(readFileSync(join(import.meta.dir, "../architecture/fixtures/sample.md"), "utf8"), { out: join(tmp, "a.html"), source: "a.md", noDiagrams: true, ...theme }),
    interfaces: buildInterfaces(readFileSync(IFACE, "utf8"), { out: join(tmp, "i.html"), source: "sample.md", sourcePath: IFACE, drawer: false, ...theme }),
    issues: buildIssues(readFileSync(join(import.meta.dir, "../issues/fixtures/widgets.md"), "utf8"), { out: join(tmp, "s.html"), source: "s.md", noDiagrams: true, ...theme }),
    pr: buildPR("---\ntemplate: pr\ndata: pr.json\n---\n# PR\n", { out: join(tmp, "p.html"), source: "p.md", sourcePath: join(tmp, "p.md"), ...theme }),
  }
}

describe("shared motion layer", () => {
  const built = pages()
  for (const [name, html] of Object.entries(built)) {
    test(`${name} carries the tokens and the reduced-motion rule`, () => {
      expect(html).toContain("--m-ease")
      expect(html).toContain("--m-fast")
      expect(html).toContain("prefers-reduced-motion")
      expect(html).toContain(MOTION_CSS.trim())
    })
  }

  test("motion.css animates no layout property", () => {
    const css = readFileSync(join(import.meta.dir, "motion.css"), "utf8")
    const values = [...css.matchAll(/transition(?:-property)?\s*:([^;}]*)/g)].map((m) => m[1]!)
    expect(values.length).toBeGreaterThan(0)
    for (const v of values) expect(v).not.toMatch(/\b(width|height|top|left|right|bottom|margin|padding|inset|all)\b/)
  })
})
