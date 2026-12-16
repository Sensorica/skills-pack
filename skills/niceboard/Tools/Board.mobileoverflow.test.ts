import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import { buildArchitecture } from "./architecture/Architecture.ts"
import { buildRequirements } from "./requirements/Requirements.ts"

// demo#762: at a phone width the page never scrolls sideways; wide content scrolls inside its own box.
// The layout itself needs a browser; these pin the three rules the fix rests on in the pages each template ships.
const dir = mkdtempSync(join(tmpdir(), "nb-overflow-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")

describe("a board keeps to a phone's width", () => {
  test("a markdown table sits in div.wrap inside .md, and that wrap scrolls sideways", () => {
    const src = "# T\n\n## Z\n\n| a | b |\n|---|---|\n| " + "x".repeat(200) + " | y |\n"
    const html = buildBoard(parseBoard(src), { out: join(dir, "b.html"), source: "b.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(html).toMatch(/<div class="md"[^>]*>[\s\S]*?<div class="wrap"><table>/)
    expect(html).toContain(".md .wrap{max-width:100%;overflow-x:auto}")
  })

  test("an architecture board breaks inline code and contract paths anywhere", () => {
    const fixture = readFileSync(join(import.meta.dir, "architecture/fixtures/sample.md"), "utf8")
    const html = buildArchitecture(fixture, { out: join(dir, "a.html"), source: "a.md", noDiagrams: true })
    expect(html).toContain(":not(pre)>code,.spec{overflow-wrap:anywhere}")
  })

  test("a requirements board's tables scroll inside their box under 48rem", () => {
    const fixture = readFileSync(join(import.meta.dir, "requirements/fixtures/sample.md"), "utf8")
    const html = buildRequirements(fixture, { out: join(dir, "r.html"), source: "r.md" })
    expect(html).toContain("@media(max-width:48rem){table.req,table.trace{display:block;overflow-x:auto}}")
  })
})
