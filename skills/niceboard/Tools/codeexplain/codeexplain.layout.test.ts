// The CodeMap reads on a dark theme and opens where it should: the file names in its tree keep their contrast on the dark
// panel (they were near-black), and opening it brings the CodeMap into view with the current step's lines centred, not
// under the introduction with its code at line 1.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const EDITOR = readFileSync(join(import.meta.dir, "../shared/editor.css"), "utf8")
const CSS = readFileSync(join(import.meta.dir, "codeexplain.css"), "utf8")
const JS = readFileSync(join(import.meta.dir, "codeexplain.js"), "utf8")

describe("the CodeMap's tree, pane and view switch", () => {
  test("a file in the shared tree is a button that takes the page's ink, not the browser's button text", () => {
    const rule = /\.tree \.dir, \.tree \.file \{([^}]*)\}/.exec(EDITOR)?.[1] ?? ""
    expect(rule).toContain("color: inherit")
  })
  test("the code pane is bounded by the grid, so it scrolls on its own instead of growing past the frame", () => {
    expect(/\.cm \.ed\{[^}]*min-height:0/.test(CSS)).toBe(true)
    expect(/\.cm \.view\{[^}]*min-height:0[^}]*overflow:auto/.test(CSS)).toBe(true)
  })
  test("switching to the CodeMap brings it into view and centres the current lines in the pane", () => {
    expect(JS).toMatch(/else \{ drawSide\(\); drawView\(\); drawSteps\(\); var c = \$\("#codemap"\);[^\n]*scrollIntoView[^\n]*centerHit\(\) \}/)
    expect(JS).toContain("function centerHit()")
    // when the pane cannot scroll (a short file, or the narrow layout), the page scrolls, and only for lines off screen
    expect(JS).toContain("v.scrollHeight <= v.clientHeight")
    expect(JS).toContain("(b.top < top || b.bottom > document.documentElement.clientHeight) && r.scrollIntoView")
    expect(JS).toContain('bar = $(".bar"), top = bar ? bar.getBoundingClientRect().bottom : 0')
    expect(JS).toContain('if (st.view !== "codemap") scrollTo(0, 0)')
  })
})
