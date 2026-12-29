import { describe, expect, test } from "bun:test"
import { createRequire } from "node:module"

const E = createRequire(import.meta.url)("./editor.js")

describe("NB.editor without a page", () => {
  test("blockEnd follows braces to the one that closes the declaration", () => {
    expect(E.blockEnd(["fn a() {", "  if x { y }", "}", "z"], 1)).toBe(3)
  })
  test("blockEnd skips a brace inside a // comment", () => {
    expect(E.blockEnd(["fn a() { // }", "  x", "}", "y"], 1)).toBe(3)
  })
  test("blockEnd on an indented block with no brace ends at the last line indented deeper than its start", () => {
    expect(E.blockEnd(["def f():", "    a", "", "    b", "x"], 1)).toBe(4)
  })
  test("treeHtml folds a chain of folders that hold nothing but one folder into one row, below a folder that holds a file", () => {
    const html = E.treeHtml(E.tree(["a/b/c/d.ts", "a/e.ts"]), (p: string) => `<i>${p}</i>`)
    expect(html).toContain('data-dir="a"')
    expect(html).toContain('data-dir="a/b/c"')
    expect(html).not.toContain('data-dir="a/b"')
    expect(E.treeHtml(E.tree(["x/y/z.ts"]), (p: string) => p)).toContain('data-dir="x/y"')
  })
})

describe("page.js and the editor inlined in either order", () => {
  test("page.js keeps NB.editor when the editor was inlined first, and the editor keeps page's helpers the other way round", () => {
    const { readFileSync } = require("node:fs")
    const { join } = require("node:path")
    const page = readFileSync(join(import.meta.dir, "page.js"), "utf8"), editor = readFileSync(join(import.meta.dir, "editor.js"), "utf8")
    for (const order of [[editor, page], [page, editor]]) {
      const w: any = {}
      for (const code of order) new Function("window", "module", code)(w, undefined)
      expect([typeof w.NB.editor?.gutter, typeof w.NB.fold]).toEqual(["function", "function"])
    }
  })
})
