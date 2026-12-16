/**
 * The footer's theme label follows the board's language (demo#540).
 * A board built outside any repository, or in one with no theme source, falls back on the skill's default theme and says so
 * in its footer: that sentence was French on an English board.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "../Board.ts"
import { resolveTheme } from "./projectTheme.ts"

const dir = mkdtempSync(join(tmpdir(), "theme-footer-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const BODY = "# A board\n\nSome words.\n"
const board = (lang: string) => buildBoard(parseBoard(`---\nlang: ${lang}\n---\n${BODY}`), { out: join(dir, "b.html"), source: "b.md", noDiagrams: true, noSketch: true })
const footer = (html: string) => /<p class="src">[\s\S]*?<\/p>/.exec(html)![0]

describe("the theme label of the footer", () => {
  test("an English board's footer carries no French", () => {
    const f = footer(board("en"))
    expect(f).toContain("theme: skill default")
    expect(f).not.toMatch(/défaut|dépôt|hors|aucune/i)
  })

  test("a lang: fr board keeps its French label", () => {
    expect(footer(board("fr"))).toContain("défaut du skill (hors dépôt)")
  })

  test("resolveTheme names the fallback in the language it is given, English when none", () => {
    const at = join(dir, "n.html")
    expect(resolveTheme(at).source).toBe("skill default (outside a repository)")
    expect(resolveTheme(at, { lang: "en" }).source).toBe("skill default (outside a repository)")
    expect(resolveTheme(at, { lang: "fr" }).source).toBe("défaut du skill (hors dépôt)")
  })

  test("every template passes its language to resolveTheme, so none falls back on the wrong one", () => {
    const tools = join(import.meta.dir, "..")
    const files: string[] = []
    const walk = (d: string) => readdirSync(d).forEach((n) => {
      const p = join(d, n)
      if (n === "node_modules" || n === "fixtures") return
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.ts$/.test(n) && !/\.test\.ts$/.test(n)) files.push(p)
    })
    walk(tools)
    const bare = files.flatMap((f) => readFileSync(f, "utf8").split("\n").map((l, i) => ({ f, i: i + 1, l })))
      .filter(({ l }) => /\bresolveTheme\(/.test(l) && !/export function resolveTheme|^\s*(\*|\/\/)/.test(l) && !/\blang\b/.test(l))
    expect(bare.map((b) => `${b.f.replace(tools, "")}:${b.i}`)).toEqual([])
  })
})
