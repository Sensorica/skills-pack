import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildCodeExplain, MAX_SNIPPET_LINES, snippetsOf } from "./CodeExplain.ts"

const FIX = join(import.meta.dir, "fixtures")
const SAMPLE = readFileSync(join(FIX, "sample.md"), "utf8")
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()

/** The fixture repository plus a long file, committed in a fresh directory; build takes an edit of the sample source. */
function repo(): { build: (edit: (s: string) => string, opts?: { public?: boolean }) => string } {
  const dir = mkdtempSync(join(tmpdir(), "cx-snip-"))
  cpSync(join(FIX, "repo"), dir, { recursive: true })
  writeFileSync(join(dir, "src", "long.ts"), Array.from({ length: 60 }, (_, i) => `export const v${i + 1} = ${i + 1}`).join("\n") + "\n")
  git(dir, "init", "-q"); git(dir, "add", "."); git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "fixture")
  const sha = git(dir, "rev-parse", "HEAD")
  mkdirSync(join(dir, ".local"))
  const src = SAMPLE.replace("sha: SHA", `sha: ${sha}`)
  const build = (edit: (s: string) => string, opts: { public?: boolean } = {}) => {
    const text = edit(src)
    writeFileSync(join(dir, ".local", "cx.md"), text)
    return buildCodeExplain(text, { out: join(dir, ".local", "cx.html"), source: "cx.md", sourcePath: join(dir, ".local", "cx.md"), noDiagrams: true, lookup: { roots: [], knowledgeDir: join(dir, "no-archive") }, warn: () => {}, ...opts })
  }
  return { build }
}

// the saving page gains a standalone citation, on its own line between two paragraphs
const STANDALONE = (s: string) => s.replace("then hands the text to the store (`src/server.ts:6`).", "then hands the text to the store (`src/server.ts:6`).\n\n    `src/store.ts:3-6`\n\n    That is the whole store.")
const pageOf = (html: string, id: string) => new RegExp(`<article class="wiki[^"]*" id="p-${id}"[\\s\\S]*?</article>`).exec(html)![0]

describe("a citation alone on its line is a snippet", () => {
  const r = repo()

  test("snippetsOf finds only the paragraphs whose whole content is one citation", () => {
    expect(snippetsOf("Text `src/a.ts:1` inline.\n\n`src/a.ts:2-3`\n\n`not a cite`\n\n`src/b.ts:4` and more").map((x) => x.text)).toEqual(["src/a.ts:2-3"])
  })

  test("it renders as a highlighted block of exactly the cited lines, under a header that opens the CodeMap there", () => {
    const page = pageOf(r.build(STANDALONE), "saving")
    const fig = /<figure class="snip"[\s\S]*?<\/figure>/.exec(page)![0]
    expect(fig).toContain('data-cite="src/store.ts:3-6"')
    expect(fig).toContain("lines 3 to 6")
    const nums = [...fig.matchAll(/<span class="ln"><i>(\d+)<\/i>/g)].map((m) => Number(m[1]))
    expect(nums).toEqual([3, 4, 5, 6])
    // the file's own language, through the shared highlighter: a keyword is coloured (when Pygments is there, plain otherwise)
    const hasPygments = (() => { try { execFileSync("pygmentize", ["-V"], { stdio: "ignore" }); return true } catch { return false } })()
    if (hasPygments) expect(fig).toMatch(/<span class="t[kfsnbo]"/)
    // the header link is a single citation link, never a link wrapped in a link
    expect(fig.match(/class="cite"/g)).toHaveLength(1)
  })

  test("a citation inside a sentence stays a link, with no code block", () => {
    const page = pageOf(r.build(STANDALONE), "saving")
    expect(page).toContain('<a class="cite" href="#" data-cite="src/server.ts:4-5"')
    expect(page).toContain('<a class="cite" href="#" data-cite="src/server.ts:6"')
    expect(page.match(/<figure class="snip"/g)).toHaveLength(1)
    // the unchanged sample has no snippet at all
    expect(r.build((s) => s)).not.toContain('<figure class="snip"')
  })

  test("a snippet is checked like any citation: a line past the end fails with the same message", () => {
    expect(() => r.build((s) => STANDALONE(s).replace("    `src/store.ts:3-6`", "    `src/store.ts:3-99`"))).toThrow(/board-pages saving: src\/store\.ts:3-99 goes past the end of src\/store\.ts/)
    expect(() => r.build((s) => STANDALONE(s).replace("    `src/store.ts:3-6`", "    `src/gone.ts:1-2`"))).toThrow(/board-pages saving: src\/gone\.ts:1-2 names src\/gone\.ts, which is not in/)
  })

  test(`a snippet over ${MAX_SNIPPET_LINES} lines is refused, naming the page and the citation`, () => {
    expect(MAX_SNIPPET_LINES).toBe(40)
    expect(() => r.build((s) => STANDALONE(s).replace("    `src/store.ts:3-6`", "    `src/long.ts:1-41`"))).toThrow(/board-pages saving: the snippet src\/long\.ts:1-41 shows 41 lines/)
    // exactly the limit builds, and the same range inside a sentence is a link, never refused
    expect(r.build((s) => STANDALONE(s).replace("    `src/store.ts:3-6`", "    `src/long.ts:1-40`"))).toContain('data-cite="src/long.ts:1-40"')
    expect(() => r.build((s) => STANDALONE(s).replace("    `src/store.ts:3-6`", "    See `src/long.ts:1-41`."))).not.toThrow()
  })

  test("the introduction's prose shows a snippet the same way", () => {
    const html = r.build((s) => s.replace("A note goes from the form to the store in three hops.", "A note goes from the form to the store in three hops.\n\n`src/server.ts:4-5`"))
    const header = /<header>[\s\S]*?<\/header>/.exec(html)![0]
    expect(header).toMatch(/<figure class="snip"[^>]*>[\s\S]*data-cite="src\/server\.ts:4-5"/)
  })

  test("a public build shows the snippet too: the CodeMap already carries the cited files at the sha", () => {
    const html = r.build(STANDALONE, { public: true })
    expect(pageOf(html, "saving")).toContain('<figure class="snip"')
  })

  test("the snippet header follows the board's lang: French on a lang: fr board, English otherwise", () => {
    const fr = (s: string) => STANDALONE(s).replace("template: codeexplain", "template: codeexplain\nlang: fr")
    const frFig = /<figure class="snip"[\s\S]*?<\/figure>/.exec(pageOf(r.build(fr), "saving"))![0]
    expect(frFig).toContain("lignes 3 à 6")
    expect(frFig).not.toContain("lines 3 to 6")
    const one = (s: string) => fr(s).replace("    `src/store.ts:3-6`", "    `src/store.ts:4`")
    expect(pageOf(r.build(one), "saving")).toContain("ligne 4")
    const enOne = (s: string) => STANDALONE(s).replace("    `src/store.ts:3-6`", "    `src/store.ts:4`")
    expect(pageOf(r.build(enOne), "saving")).toContain("line 4<")
  })
})

describe("a fenced block's Copy button on a CodeExplain page", () => {
  const r = repo()
  const FENCED = (s: string) => s.replace("then hands the text to the store (`src/server.ts:6`).", "then hands the text to the store (`src/server.ts:6`).\n\n    ```ts\n    const x = 1\n    ```")

  test("is styled with the board's theme tokens and copies: the page carries its rule and the copy script", () => {
    const html = r.build(FENCED)
    expect(pageOf(html, "saving")).toContain('<button class="copy" type="button">Copy</button>')
    const style = /<style>[\s\S]*?<\/style>/.exec(html)![0]
    const rule = /\.codeexplain \.copy\{([^}]*)\}/.exec(style)
    expect(rule).not.toBeNull()
    for (const token of ["var(--line)", "var(--panel)", "var(--dim)"]) expect(rule![1]).toContain(token)
    expect(style).toMatch(/\.codeexplain \.copy:hover[^{]*\{[^}]*var\(--accent\)/)
    expect(html).toContain('closest("button.copy")')
  })

  test("a snippet is framed: a 1px border in the line token and a background a step off the page, padded and rounded", () => {
    const style = /<style>[\s\S]*?<\/style>/.exec(r.build(STANDALONE))![0]
    const rule = /\.prose figure\.snip\{([^}]*)\}/.exec(style)![1]!
    expect(rule).toContain("border:1px solid var(--line)")
    expect(rule).toMatch(/background:[^;]*var\(--panel\)/)
    expect(rule).toMatch(/padding:/)
    expect(rule).toMatch(/border-radius:/)
  })

  test("a page with no fenced block carries no copy script", () => {
    expect(r.build((s) => s)).not.toContain('closest("button.copy")')
  })
})
