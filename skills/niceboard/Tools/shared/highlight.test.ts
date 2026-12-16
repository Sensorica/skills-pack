import { describe, expect, test } from "bun:test"
import { highlightBlock, highlightLines, lexerFor, tokenClass, tryHighlightLines } from "./highlight.ts"

// A board's code is coloured at build time by Pygments. These tests need the pygmentize binary, which every
// machine that builds boards has; without it they are skipped, and the fallback tests still run.
const hasPygments = Bun.spawnSync(["pygmentize", "-V"], { stdout: "pipe", stderr: "pipe" }).exitCode === 0
const withPygments = hasPygments ? test : test.skip

describe("highlightBlock: a fenced block's code, coloured", () => {
  withPygments("a TypeScript block carries keyword, operator and punctuation classes", () => {
    const html = highlightBlock("export interface A { id: string }\nconst n = 1", "ts")!
    expect(html).toContain('<span class="tk">export</span>')
    expect(html).toContain('<span class="tk">interface</span>')
    expect(html).toContain('<span class="tn">1</span>')
    expect(html.split("\n")).toHaveLength(2)
  })

  withPygments("the long names of a language read as its extension", () => {
    for (const tag of ["typescript", "javascript", "python", "rust", "shell", "markdown"]) expect(highlightBlock("x", tag), tag).not.toBeNull()
  })

  withPygments("a PHP snippet with no opening tag is coloured: it starts inline", () => {
    const html = highlightBlock("$db = Db::get();\nif (! $db->getLock($name, 2)) { throw new Exception('busy'); }", "php")!
    expect(html).toContain('<span class="tk">if</span>')
    expect(html).toContain('<span class="ts">')
  })

  withPygments("a PHP file with its own opening tag is not forced inline", () => {
    const lines = highlightLines("<?php\n$x = 1;\n", "a.php")
    expect(lines[0]).toContain("php")
    expect(lines[1]).toContain('<span class="tn">1</span>')
  })

  withPygments("a markdown block has a lexer", () => {
    expect(highlightBlock("# Title\n\n**bold** and [a link](u)\n", "markdown")).not.toBeNull()
  })

  withPygments("stray backticks and spaces around the tag are dropped", () => {
    expect(highlightBlock("const a = 1", "`ts ")).toContain('class="tk"')
  })

  withPygments("markup inside the code stays escaped, whatever the language", () => {
    const html = highlightBlock("<script>alert(1)</script>\n<a href=\"x\">y</a>", "html")!
    expect(html).not.toContain("<script>")
    expect(html).not.toContain('<a href')
    expect(html).toContain("&lt;")
  })

  test("a tag that names no language, or is not a plain name, gives null so the caller falls back", () => {
    expect(highlightBlock("x", "")).toBeNull()
    expect(highlightBlock("x", "text")).toBeNull()
    expect(highlightBlock("x", "nosuchlanguage")).toBeNull()
    expect(highlightBlock("x", 'ts"onload="alert(1)')).toBeNull()
    expect(highlightBlock("x", "a;rm -rf")).toBeNull()
  })

  test("a block over 400 000 characters is left to the fallback", () => {
    expect(highlightBlock("a".repeat(400_001), "ts")).toBeNull()
  })

  test("tryHighlightLines says null where highlightLines gives plain lines", () => {
    expect(tryHighlightLines("a < b", "notes.unknownext")).toBeNull()
    expect(highlightLines("a < b", "notes.unknownext")).toEqual(["a &lt; b"])
  })
})

describe("lexerFor: the languages a board's code is written in", () => {
  test("json, yaml, toml, sql, css and php have a lexer", () => {
    expect(lexerFor("a.json")).toBe("json")
    expect(lexerFor("a.yaml")).toBe("yaml")
    expect(lexerFor("a.yml")).toBe("yaml")
    expect(lexerFor("a.toml")).toBe("toml")
    expect(lexerFor("a.sql")).toBe("sql")
    expect(lexerFor("a.css")).toBe("css")
    expect(lexerFor("a.php")).toBe("php")
    expect(lexerFor("templates/comment/vue_mount.tpl")).toBe("html+smarty")
  })
})

describe("tokenClass: markdown tokens are coloured only in a markdown block", () => {
  test("a heading, bold and emphasis have a class in markdown, and none in a diff, whose headers the PR editor colours itself", () => {
    expect(tokenClass("Token.Generic.Heading", "markdown")).toBe("tk")
    expect(tokenClass("Token.Generic.Strong", "markdown")).toBe("tb")
    expect(tokenClass("Token.Generic.Emph", "markdown")).toBe("tf")
    expect(tokenClass("Token.Generic.Heading", "diff")).toBe("")
    expect(tokenClass("Token.Generic.Heading")).toBe("")
  })
})

describe("lexerFor reads own keys only", () => {
  test("an inherited key of the table is not a lexer", () => {
    expect(lexerFor("x.constructor")).toBeNull()
    expect(lexerFor("x.__proto__")).toBeNull()
    expect(lexerFor("x.toString")).toBeNull()
  })
})

describe("highlightBlock runs Pygments once for a block it has seen", () => {
  withPygments("the same code and tag give the same string again, and a different tag its own", () => {
    const a = highlightBlock("const a = 1", "ts")
    expect(highlightBlock("const a = 1", "ts")).toBe(a)
    expect(highlightBlock("const a = 1", "json")).not.toBeNull()
  })
})
