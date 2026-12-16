import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildIssues } from "./Issues.ts"

// demo#1019: a table in a decision card's context had centred headers over left-aligned cells, no padding, no row lines
const SRC = `---
template: issues
repo: acme/widgets
board: 3
parent: 10
---
# T

\`\`\`board-epics
- id: E1
  title: First
\`\`\`

\`\`\`board-issues
- id: I1
  title: One
  epic: E1
  kind: feature
  size: S
  depends_on: []
  body: |
    Body.
\`\`\`

\`\`\`board-questions
- id: Q1
  q: Which tier?
  context: |
    | Dépôt | Palier | Pourquoi |
    |---|--:|---|
    | demo | 1 | le système vivant |
  options:
    - A
    - B
\`\`\`
`
const html = buildIssues(SRC, { out: join(tmpdir(), "issues-ctx.html"), source: "issues.md", noDiagrams: true })
const css = (f: string) => readFileSync(join(import.meta.dir, f), "utf8")

describe("a table in a card's context", () => {
  test("renders inside .q-ctx with the right column marked align=right", () => {
    expect(html).toMatch(/<div class="q-ctx">[\s\S]*<table>[\s\S]*<th align="right">Palier<\/th>[\s\S]*<td align="right">1<\/td>/)
  })

  for (const f of ["issues.css", "../requirements/requirements.css"]) {
    test(`${f.split("/").pop()} aligns headers with cells, lines rows, pads columns, keeps a numeric column narrow, at full contrast`, () => {
      const c = css(f)
      expect(c).toMatch(/\.q-ctx\{color:var\(--ink\)/)
      expect(c).toContain(".q-ctx :is(th,td){text-align:left;padding:.35rem 1rem .35rem 0;border-bottom:1px solid var(--line)")
      expect(c).toContain(".q-ctx :is(th,td)[align=right]{text-align:right;white-space:nowrap}")
      expect(c).toMatch(/\.q-ctx table\{[^}]*width:max-content/)
    })
  }

  test("the new rules are all scoped to .q-ctx, so no other table on a board changes", () => {
    for (const f of ["issues.css", "../requirements/requirements.css"]) {
      const mine = css(f).split("\n").filter((l) => /\[align=|max-content/.test(l))
      expect(mine.length).toBeGreaterThan(0)
      for (const l of mine) expect(l.startsWith(".q-ctx")).toBe(true)
    }
  })
})
