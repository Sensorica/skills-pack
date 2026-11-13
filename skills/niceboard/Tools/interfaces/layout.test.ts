// The board is the viewport and its panes are padded on all four sides (pm#102, pm#103). happy-dom has no layout, so
// the real proof is Chrome at two window heights; this guards the rules that proof rests on. The trap it names: Live
// serves every board with `body { padding-bottom: 3.5rem }`, which lifted the interfaces footer 56px off the edge.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const css = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8")
const rule = (sheet: string, selector: string) => {
  const at = sheet.split("\n").find((l) => l.startsWith(selector + " {") && l.includes("}"))
  if (at) return at
  const m = new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([\\s\\S]*?)\\n\\}`).exec(sheet)
  return m ? m[2]! : ""
}
const padsAllSides = (r: string) => /padding: var\(--pane-y\) var\(--pane-x\)/.test(r)

describe("the interfaces board fills the viewport", () => {
  const sheet = css("interfaces/interfaces.css"), body = rule(sheet, "body.interfaces")
  test("a full-height grid that Live's body padding cannot shorten", () => {
    expect(body).toContain("height: 100dvh")
    // bar, coverage, panes, footer; the lifecycle bar adds its row only when the board has one, or the panes would
    // fall into an auto row and the footer take the 1fr (seen in Chrome on a board with no lifecycle)
    expect(body).toMatch(/grid-template-rows: auto auto minmax\(0, 1fr\) auto;/)
    expect(sheet).toMatch(/body\.interfaces:has\(> \.lcwrap\) \{ grid-template-rows: auto auto auto minmax\(0, 1fr\) auto \}/)
    expect(body).toMatch(/(^|;|\s)padding: 0;/)
  })
  test("the file header, the human view, the intro and the code pad from the pane tokens", () => {
    expect(body).toMatch(/--pane-y: [^;]+; --pane-x: [^;]+;/)
    for (const s of [".fh", ".human", ".ed .intro"]) expect(padsAllSides(rule(sheet, s))).toBe(true)
    expect(rule(sheet, ".codebox > table.nb-code")).toContain("margin: var(--pane-y) var(--pane-x) 0")
    expect(rule(sheet, ".side")).toContain("padding: 0 var(--pane-x) var(--pane-y)")
    expect(rule(sheet, ".ed")).toContain("padding-bottom: var(--pane-y)")
  })
})

describe("the PR board pads its panes from the same tokens", () => {
  const sheet = css("pr/pr.css")
  test("the tree and the editor view pad on all four sides; the board stays pinned to the viewport", () => {
    expect(rule(sheet, "body.prb")).toMatch(/--pane-y: [^;]+; --pane-x: [^;]+;/)
    expect(padsAllSides(rule(sheet, ".view"))).toBe(true)
    expect(rule(sheet, ".side")).toContain("padding: 0 var(--pane-x) var(--pane-y)")
    expect(rule(sheet, ".app")).toContain("position: fixed; inset: 0")
  })
})
