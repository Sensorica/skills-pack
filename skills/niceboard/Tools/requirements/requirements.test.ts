import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { execFileSync } from "node:child_process"
import { BoardError, buildBoard, parseBoard } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { zIndexes, zIndexOf } from "../shared/stacking.ts"
import { buildRequirements, buildRequirementsWith, codeSnippet, isRequirementsSource, parseRequirements, RequirementsError } from "./Requirements.ts"
// eslint-disable-next-line @typescript-eslint/no-require-imports
const X = require("./export.js") as {
  answers: (m: unknown, st: unknown) => string
  spec: (m: unknown, st: unknown) => string
}

const FIXTURE = readFileSync(join(import.meta.dir, "fixtures/sample.md"), "utf8")
const blank = () => ({ pri: {} as Record<string, string>, status: {} as Record<string, string>, notes: {} as Record<string, string>, pick: {} as Record<string, number>, other: "", threads: {} as Record<string, { entries: { id: string; text: string; intent: string; action: number }[]; cleared: string[] }> })
/** a rewording sent on a requirement's thread */
const reword = (st: ReturnType<typeof blank>, id: string, text: string) => { st.threads[`r:${id}`] = { entries: [{ id: "e1", text, intent: "reword", action: 1 }], cleared: [] } }
const req = (body: string) => `---\ntemplate: requirements\n---\n# T\n\n## G\n\n\`\`\`board-requirements\n${body}\n\`\`\`\n`

describe("parse", () => {
  test("reads groups, rows, questions and the lean from the fixture", () => {
    const d = parseRequirements(FIXTURE)
    expect(d.title).toBe("Requirements: a *sample* pack")
    expect(d.groups.map((g) => g.title)).toEqual(["The pattern", "Measured", "Open questions"])
    expect(d.requirements.map((r) => [r.id, r.priority, r.status, r.group])).toEqual([
      ["P1", "must", "proposed", "The pattern"],
      ["P2", "should", "accepted", "The pattern"],
      ["P3", "could", "proposed", "Measured"],
    ])
    expect(d.requirements[0]!.code).toEqual(["ui/src/routes/api/+server.ts:12"])
    expect(d.questions[0]).toMatchObject({ id: "Q1", options: ["in the app", "in the pack"], lean: 0 })
    expect(d.groups[1]!.parts.map((p) => p.kind)).toEqual(["tally", "requirements"])
  })

  test("the template is chosen by frontmatter only", () => {
    expect(isRequirementsSource(FIXTURE)).toBe(true)
    expect(isRequirementsSource("# no frontmatter\n\ntemplate: requirements\n")).toBe(false)
  })

  const refuses: [string, string, RegExp][] = [
    ["a missing falsifier", '- id: P1\n  statement: s\n  source: x\n  priority: must\n  kind: functional', /P1: falsifier is required/],
    ["an unknown field", '- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n  owner: me', /unknown field `owner`/],
    ["a priority outside the four", '- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: high', /priority must be one of/],
    ["a status outside the four", '- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n  status: done', /status must be one of/],
    ["a code ref without a line", '- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n  code: [ui/a.ts]', /must be path:line/],
    ["an id used twice", '- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional', /P1 is used twice/],
  ]
  for (const [what, body, why] of refuses) test(`refuses ${what}, naming the block and line`, () => {
    expect(() => parseRequirements(req(body))).toThrow(RequirementsError)
    expect(() => parseRequirements(req(body))).toThrow(/board-requirements at line \d+/)
    expect(() => parseRequirements(req(body))).toThrow(why)
  })

  test("refuses an unquoted ' #' through Board.ts's shared YAML guard", () => {
    expect(() => parseRequirements(req("- id: P1\n  statement: see PR #10\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional"))).toThrow(BoardError)
  })

  test("refuses the sticky and decision blocks: a requirement is its own block", () => {
    const src = "---\ntemplate: requirements\n---\n# T\n\n```board-decisions\n- q: x\n```\n"
    expect(() => parseRequirements(src)).toThrow(/not used on a requirements page/)
  })
})

describe("export", () => {
  const model = () => {
    const d = parseRequirements(FIXTURE)
    return { title: "Sample", requirements: d.requirements, questions: d.questions }
  }

  test("answers carry nothing when the reader changed nothing", () => {
    expect(X.answers(model(), blank())).toBe("")
  })

  test("answers carry only changes: a pick equal to the lean is not a change", () => {
    const st = blank()
    st.pri.P1 = "must"
    st.pri.P3 = "wont"
    st.pick.Q1 = 1
    const a = X.answers(model(), st)
    expect(a).not.toContain("**P1**")
    expect(a).toContain("- **P3** Field-level update rules\n  Won't now (my lean was Could)")
    expect(a).toContain("pick: in the pack (my lean was in the app)")
  })

  test("the spec groups by effective priority, drops rejected rows, and claims every Must and Should", () => {
    const st = blank()
    st.pri.P3 = "should"
    st.status.P2 = "rejected"
    const s = X.spec(model(), st)
    // pm#57: kind first (functional, then non-functional by quality), priority inside it
    expect(s).toContain("## Non-functional requirements: Security\n\n### Must\n\n#### P1. Every entry point declares who may call it")
    expect(s).toContain("## Functional requirements\n\n### Should\n\n#### P3. Field-level update rules")
    expect(s).toContain("## Rejected\n\n- **P2**")
    expect(s).toContain("- [ ] ISC-P1: Every entry point declares who may call it | Falsifier: An entry point with no declaration is refused at build")
    expect(s).toContain("- [ ] ISC-P3:")
    expect(s).not.toContain("ISC-P2")
    expect(s).toContain("- **Checks:** none yet (uncovered)")
    expect(s).toContain("*Open.*")
  })

  test("a reworded row carries the reader's words in the spec and its claim", () => {
    const st = blank()
    st.status.P1 = "reworded"
    reword(st, "P1", "Every route names its caller")
    const s = X.spec(model(), st)
    expect(s).toContain("### P1. Every route names its caller")
    expect(s).toContain("- [ ] ISC-P1: Every route names its caller |")
  })
})

describe("build", () => {
  const out = join(mkdtempSync(join(tmpdir(), "req-")), "sample.board.html")
  const html = buildRequirements(FIXTURE, { out, source: "sample.md", sourcePath: join(import.meta.dir, "fixtures/sample.md") })

  test("speaks the Live contract: the key, the bar, copy my answers, saved, the answers function", () => {
    expect(html).toContain('window.BRAINSTORM_KEY="brainstorm:sample.board.html"')
    expect(html).toMatch(/<nav class="bar">/)
    expect(html).toContain('id="copyAll"')
    expect(html).toContain('id="saved"')
    expect(html).toContain("window.brainstormAnswers = answers")
  })

  test("one table row per requirement, the lean starred, the uncovered flagged", () => {
    expect(html.match(/<tr id="P\d"/g)).toHaveLength(3)
    expect(html).toMatch(/<button type="button" data-p="must" class="p-must lean"[^>]*>★Must/)
    expect(html.match(/<span class="unc" title="no check proves it yet">/g)).toHaveLength(2)
    expect(html).toContain('<tr data-id="P2" class="uncovered">')
  })

  test("no sticky or decision card on the page", () => {
    expect(html).not.toContain('class="sticky')
    expect(html).not.toContain('class="decs"')
  })

  test("nothing from the source can close the inline script", () => {
    const evil = buildRequirements(req('- id: P1\n  statement: "</script><b>x"\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional'), { out, source: "x.md" })
    const model = /window\.REQ_MODEL=(.*?);<\/script>/s.exec(evil)![1]!
    expect(model).not.toContain("</script")
  })
})

describe("shared page helpers", () => {
  test("fold, isDark and the theme switch live once, in shared/page.js; no runtime defines its own", () => {
    for (const f of ["BoardRuntime.js", "BoardIndex.js", "requirements/requirements.js"]) {
      const js = readFileSync(join(import.meta.dir, "..", f), "utf8")
      expect(js).not.toMatch(/function (fold|isDark)\b/)
      expect(js).not.toContain('b.id = "themeSwitch"')
    }
    expect(readFileSync(join(import.meta.dir, "../shared/page.js"), "utf8")).toContain("function themeSwitch")
  })

  test("the requirements page inlines the shared helpers before its runtime", () => {
    const html = buildRequirements(FIXTURE, { out: join(tmpdir(), "s.board.html"), source: "s.md" })
    expect(html.indexOf("root.NB = api")).toBeGreaterThan(0)
    expect(html.indexOf("root.NB = api")).toBeLessThan(html.indexOf("window.NB.themeSwitch"))
  })
})

describe("code in the panel", () => {
  const opts = { out: join(tmpdir(), "c.board.html"), source: "c.md", sourcePath: join(import.meta.dir, "fixtures/sample.md") }

  test("a ref to a file in the repository comes out coloured, three lines around it, the named lines marked", () => {
    const root = execFileSync("git", ["-C", import.meta.dir, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim()
    const s = codeSnippet(`${relative(root, join(import.meta.dir, "parse.ts"))}:20-21`, opts) as { from: number; hit: number[]; lines: string[] }
    expect(s.from).toBe(17)
    expect(s.hit).toEqual([20, 21])
    expect(s.lines).toHaveLength(8)
    expect(s.lines.join("\n")).toContain('<span class="tk">export</span>')
  })

  test("a ref to a file that is not there says so instead of failing the build", () => {
    expect(codeSnippet("nowhere/x.ts:3", opts)).toMatchObject({ ref: "nowhere/x.ts:3", missing: true })
  })

  test("the page carries the snippets and the shared token colours", () => {
    const html = buildRequirements(FIXTURE, opts)
    expect(html).toContain('"snippets":[{"ref":"ui/src/routes/api/+server.ts:12"')
    expect(html).toContain(".tk { color:")
  })
})

describe("the filter keeps its own autocomplete", () => {
  test("the requirements filter is named for its purpose and its board, the board-index search for its purpose", () => {
    const html = buildRequirements(FIXTURE, { out: join(tmpdir(), "perm.html"), source: "perm.md" })
    expect(html).toContain('<input id="q" type="search" name="requirements-filter-perm"')
    const board = buildBoard(parseBoard("# T\n\n## Z\n\n```board-index\nitems:\n  - title: x\n```\n"), { out: join(tmpdir(), "i.html"), source: "i.md", noDiagrams: true, noSketch: true })
    expect(board).toContain('class="bidx-q" name="board-index-search"')
  })
})

describe("only the repository's own files reach the page", () => {
  const row = (code: string) => req(`- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n  code: ["${code}"]`)
  for (const bad of ["/etc/passwd:1", "~/.ssh/id_rsa:1", "../secrets.txt:1", "ui/../../x.ts:2"])
    test(`the parser refuses ${bad}`, () => {
      expect(() => parseRequirements(row(bad))).toThrow(/must be a path inside the repository, relative, with no \.\./)
    })

  test("codeSnippet refuses a path that resolves outside the git root, even when called directly", () => {
    const opts = { out: join(tmpdir(), "o.html"), source: "o.md", sourcePath: join(import.meta.dir, "fixtures/sample.md") }
    expect(codeSnippet("../../../../../../../../etc/hostname:1", opts)).toMatchObject({ missing: true })
  })

  test("a public build carries no snippet, no file content and no local link for a code ref", () => {
    const root = execFileSync("git", ["-C", import.meta.dir, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim()
    const ref = `${relative(root, join(import.meta.dir, "parse.ts"))}:20`
    const html = buildRequirements(row(ref), { out: join(tmpdir(), "pub.html"), source: "pub.md", sourcePath: join(import.meta.dir, "fixtures/sample.md"), public: true })
    expect(html).toContain('"snippets":[]')
    expect(html).not.toContain('<span class="tk">export</span>')
    expect(html).not.toContain(`href="${relative(tmpdir(), join(root, ref.split(":")[0]!))}`)
  })
})

describe("local links resolve as on every board", () => {
  test("a hero link to a .md outside the board's folder is rendered into <source>.files/ and linked there", () => {
    const tmp = mkdtempSync(join(tmpdir(), "reqlinks-"))
    mkdirSync(join(tmp, "a")); mkdirSync(join(tmp, "b"))
    writeFileSync(join(tmp, "b", "note.md"), "# Note\n\nhello\n")
    const src = "---\ntemplate: requirements\n---\n# T\n\nSee [the note](../b/note.md).\n\n## G\n\n```board-requirements\n- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n```\n"
    writeFileSync(join(tmp, "a", "board.md"), src)
    const html = buildRequirements(src, { out: join(tmp, "a", "board.html"), source: "board.md", sourcePath: join(tmp, "a", "board.md") })
    expect(html).not.toContain('href="../b/note.md"')
    expect(html).toMatch(/<a href="board\.files\/[^"]*note[^"]*\.html"/)
  })
})

/** The built page in happy-dom with its own scripts run in order, the way Live.test.ts runs a board's runtime. */
async function runPage(html: string, stored?: Record<string, unknown>) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url: stored ? "http://localhost/page.html" : "http://localhost/page.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  if (stored) { const key = /window\.BRAINSTORM_KEY=("[^"]*")/.exec(html)![1]!; w.localStorage.setItem(JSON.parse(key) + ":v1", JSON.stringify(stored)) }
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}

describe("the rail says what its colours mean", () => {
  test("each priority count carries a dot in its meter segment's colour, and the meter says what it measures", async () => {
    const w = await runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "legend.html"), source: "legend.md" }))
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
    expect(w.document.querySelectorAll("#stats .meter i")).toHaveLength(4)
    const rows = [...w.document.querySelectorAll("#stats .row")].slice(0, 4)
    const segs = [...w.document.querySelectorAll("#stats .meter i")]
    expect(rows.map((r: any) => r.querySelector("i.dot")?.style.background)).toEqual(segs.map((s: any) => s.style.background))
    expect(w.document.querySelector("#stats .meter").getAttribute("title")).toMatch(/share of the requirements not rejected, by priority/)
    await w.happyDOM.close()
  })
})

describe("the side panel stays under the bar and closes plainly", () => {
  test("the panel sits below the bar's real height, scrolls on its own, and its header pins a labelled close button", () => {
    const css = (readFileSync(join(import.meta.dir, "../shared/spec.css"), "utf8") + readFileSync(join(import.meta.dir, "requirements.css"), "utf8"))
    expect(css).toMatch(/\.panel\{position:sticky;top:calc\(var\(--bar-h[^)]*\) \+ [^)]+\)/)
    expect(css).toMatch(/max-height:calc\(100vh - var\(--bar-h/)
    // a long group name must never push the close button out of the panel
    expect(css).toMatch(/\.phead \.rid\{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis/)
    const js = readFileSync(join(import.meta.dir, "requirements.js"), "utf8")
    // the bar's real height is measured by the shared panel, which the requirements runtime now uses
    expect(readFileSync(join(import.meta.dir, "../shared/panel.js"), "utf8")).toContain('setProperty("--bar-h"')
    expect(js).toContain("window.NB.panel(")
    expect(js).toMatch(/<div class="phead">[^]*?<button class="x" type="button" aria-label="[^]*?panel.closeAria/)
  })
})

describe("status is a segmented control, settled like priority", () => {
  const page = () => runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "status.html"), source: "status.md" }))
  const row = (w: any, id: string) => w.document.getElementById(id)
  const btn = (w: any, id: string, s: string) => row(w, id).querySelector(`.stat button[data-s="${s}"]`)
  const on = (w: any, id: string) => row(w, id).querySelector(".stat button.on")?.dataset.s

  test("four marked, labelled choices replace the select, and the header names them", async () => {
    const w = await page()
    expect(!!w.document.querySelector("select.status")).toBe(false)
    expect([...row(w, "P1").querySelectorAll(".stat button")].map((b: any) => b.textContent.trim())).toEqual(["○ proposed", "✓ accepted", "✎ reworded", "✕ rejected"])
    expect(w.document.querySelector(".stlegend").textContent).toContain("○ proposed")
    expect(on(w, "P2")).toBe("accepted")
  })

  test("a click sets the status, a click on the current one goes back to proposed, rejected dims the row", async () => {
    const w = await page()
    btn(w, "P1", "accepted").click()
    expect(on(w, "P1")).toBe("accepted")
    btn(w, "P1", "accepted").click()
    expect(on(w, "P1")).toBe("proposed")
    btn(w, "P2", "accepted").click()
    expect(on(w, "P2")).toBe("proposed")
    btn(w, "P3", "rejected").click()
    expect(row(w, "P3").classList.contains("rejected")).toBe(true)
  })

  test("reworded opens the row's thread focused, its box prefilled with the statement", async () => {
    const w = await page()
    btn(w, "P1", "reworded").click()
    const t = row(w, "P1").querySelector("textarea.thr-in")
    expect(t.closest(".thr-mount").hidden).toBe(false)
    expect(t.value).toBe("Every entry point declares who may call it")
    expect(w.document.activeElement).toBe(t)
  })

  test("Ctrl+Shift+Enter and Cmd+Shift+Enter in a thread box copy my answers and press no thread action (#282)", async () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      const w = await page()
      const copied: string[] = []
      Object.defineProperty(w.navigator, "clipboard", { value: { writeText: (t: string) => { copied.push(t); return Promise.resolve() } }, configurable: true })
      btn(w, "P1", "accepted").click()
      btn(w, "P2", "reworded").click()
      const t = row(w, "P2").querySelector("textarea.thr-in")
      t.value = "a rewording kept in the box"; t.dispatchEvent(new w.Event("input", { bubbles: true }))
      t.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true, ...mod }))
      expect(copied).toHaveLength(1)
      expect(copied[0]).not.toContain("a rewording kept in the box")
      expect(t.value).toBe("a rewording kept in the box")
    }
  })

  test("keys p, a, w and x set the status of the selected row", async () => {
    const w = await page()
    row(w, "P3").click()
    const key = (k: string) => w.dispatchEvent(new w.KeyboardEvent("keydown", { key: k }))
    key("a"); expect(on(w, "P3")).toBe("accepted")
    key("x"); expect(on(w, "P3")).toBe("rejected")
    key("p"); expect(on(w, "P3")).toBe("proposed")
    w.document.activeElement?.blur?.()
    key("w"); expect(on(w, "P3")).toBe("reworded")
  })
})

describe("the rail stays under the bar too", () => {
  test("the rail sits below the bar's real height and scrolls on its own", () => {
    const css = (readFileSync(join(import.meta.dir, "../shared/spec.css"), "utf8") + readFileSync(join(import.meta.dir, "requirements.css"), "utf8"))
    expect(css).toMatch(/\.rail\{position:sticky;top:calc\(var\(--bar-h[^)]*\) \+ [^)]+\);align-self:start;[^}]*max-height:calc\(100vh - var\(--bar-h[^}]*overflow:auto/)
  })
})

describe("a note box is never shorter than its placeholder", () => {
  // happy-dom has no layout, so the box is a stand-in whose scrollHeight is its text's length
  const box = (value: string, placeholder: string) => ({ value, placeholder, style: {} as Record<string, string>, get scrollHeight() { return this.value.length } })
  const NB = (() => { const w: any = {}; new Function("window", readFileSync(join(import.meta.dir, "../shared/page.js"), "utf8"))(w); return w.NB })()

  test("an empty box takes the height of its placeholder, and its value stays empty", () => {
    const b = box("", "a placeholder long enough to wrap")
    NB.fit(b)
    expect(b.style.height).toBe(`${"a placeholder long enough to wrap".length + 2}px`)
    expect(b.value).toBe("")
  })

  test("a box with text longer than its placeholder takes the text's height", () => {
    const b = box("x".repeat(80), "short")
    NB.fit(b)
    expect(b.style.height).toBe("82px")
  })

  test("the requirements runtime sizes its note boxes through it, on load, on resize and when a note opens", () => {
    const js = readFileSync(join(import.meta.dir, "requirements.js"), "utf8")
    expect(js).toMatch(/function grow\(t\) \{ window\.NB\.fit\(t\) \}/)
    expect(js).toMatch(/addEventListener\("resize", function \(\) \{[^}]*textarea\.thr-in/)
  })
})

describe("the side panel settles a row as the row does", () => {
  const page = () => runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "panel.html"), source: "panel.md" }))
  const on = (root: any, sel: string) => root.querySelector(`${sel} button.on`)?.dataset

  test("a status or priority picked in the panel shows on the row, and one picked on the row shows in the panel", async () => {
    const w = await page()
    const tr = w.document.getElementById("P1"), panel = w.document.getElementById("panel")
    tr.click()
    panel.querySelector('.stat button[data-s="accepted"]').click()
    expect(on(tr, ".stat")?.s).toBe("accepted")
    panel.querySelector('.prio button[data-p="could"]').click()
    expect(on(tr, ".prio")?.p).toBe("could")
    tr.querySelector('.prio button[data-p="should"]').click()
    expect(on(panel, ".prio")?.p).toBe("should")
    tr.querySelector('.stat button[data-s="rejected"]').click()
    expect(on(panel, ".stat")?.s).toBe("rejected")
  })

  test("reworded from the panel opens the panel's thread, focused and prefilled; a rewording sent there shows on the row", async () => {
    const w = await page()
    const tr = w.document.getElementById("P1"), panel = w.document.getElementById("panel")
    tr.click()
    panel.querySelector('.stat button[data-s="reworded"]').click()
    const pn = panel.querySelector("textarea.thr-in")
    expect(w.document.activeElement === pn).toBe(true)
    expect(pn.value).toBe("Every entry point declares who may call it")
    pn.value = "Every route names its caller"
    pn.dispatchEvent(new w.Event("input", { bubbles: true }))
    panel.querySelector('[data-act="reword"]').click()
    expect(tr.querySelector(".reword").textContent).toBe("Every route names its caller")
    expect(tr.querySelector(".thr-you").textContent).toBe("Every route names its caller")
  })
})

describe("the row and the panel both fit when the panel is open", () => {
  test("the row's status words fold to their marks while the panel is open, the panel keeps them", () => {
    const html = buildRequirements(FIXTURE, { out: join(tmpdir(), "fold.html"), source: "fold.md" })
    expect(html).toContain('<button type="button" data-s="accepted" class="s-accepted" title="accepted (key a); click again for proposed">✓ <span class="w">accepted</span></button>')
    const css = (readFileSync(join(import.meta.dir, "../shared/spec.css"), "utf8") + readFileSync(join(import.meta.dir, "requirements.css"), "utf8"))
    expect(css).toContain(".rwrap.open table.req .stat .w{display:none}")
  })

  test("the panel's thread box is sized the moment the panel draws", async () => {
    const w = await runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "pfit.html"), source: "pfit.md" }))
    w.document.getElementById("P1").click()
    expect(w.document.querySelector("#panel textarea.thr-in").style.height).not.toBe("")
  })

  test("the panel is shown before its thread box is sized, or a real browser measures a hidden box as 0", async () => {
    const w = await runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "pfit2.html"), source: "pfit2.md" }))
    const fit = w.NB.fit, seen: boolean[] = []
    w.NB.fit = (t: any) => { if (t.closest && t.closest("#panel")) seen.push(!!t.closest("#panel").hidden); return fit(t) }
    w.document.getElementById("P1").click()
    expect(seen.length > 0).toBe(true)
    expect(seen.every((h) => h === false)).toBe(true)
  })
})

describe("an untouched reword leaves nothing behind", () => {
  test("leaving reworded drops the statement copied into the box when it was left unchanged", async () => {
    const w = await runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "rw.html"), source: "rw.md" }))
    const tr = w.document.getElementById("P1")
    tr.querySelector('.stat button[data-s="reworded"]').click()
    tr.querySelector('.stat button[data-s="accepted"]').click()
    expect(tr.querySelector("textarea.thr-in").value).toBe("")
    expect(w.__reqState().threads["r:P1"].draft).toBe("")
    expect(w.brainstormAnswers()).not.toContain("reworded")
  })

  test("a reword equal to the statement is no reword: nothing to send, the spec keeps the statement", () => {
    const d = parseRequirements(FIXTURE)
    const model = { title: "S", requirements: d.requirements, questions: d.questions }
    const st = blank()
    st.status.P1 = "reworded"
    reword(st, "P1", "Every entry point declares who may call it")
    expect(X.answers(model, st)).toBe("")
    expect(X.spec(model, st)).toContain("- **Status:** proposed")
  })
})

describe("the page shows a reword only once the words change", () => {
  test("an untouched reword strikes nothing and repeats nothing; an edited one does both", async () => {
    const w = await runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "rwshow.html"), source: "rwshow.md" }))
    const tr = w.document.getElementById("P1")
    tr.click()
    tr.querySelector('.stat button[data-s="reworded"]').click()
    expect(tr.classList.contains("rewritten")).toBe(false)
    expect(tr.querySelector(".reword").hidden).toBe(true)
    expect(w.document.querySelector("#panel").textContent).not.toContain("Was")
    const t = tr.querySelector("textarea.thr-in")
    t.value = "Every route names its caller"
    t.dispatchEvent(new w.Event("input", { bubbles: true }))
    tr.querySelector('[data-act="reword"]').click()
    expect(tr.classList.contains("rewritten")).toBe(true)
    expect(tr.querySelector(".reword").hidden).toBe(false)
  })
})

describe("the panel heading follows a rewording sent in the panel", () => {
  test("the heading shows the new words once a rewording is sent, and the statement while none differs", async () => {
    const w = await runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "ph.html"), source: "ph.md" }))
    w.document.getElementById("P1").click()
    const panel = w.document.getElementById("panel")
    panel.querySelector('.stat button[data-s="reworded"]').click()
    expect(panel.querySelector("h3").textContent).toBe("Every entry point declares who may call it")
    const pn = panel.querySelector("textarea.thr-in")
    pn.value = "Every route names its caller"
    pn.dispatchEvent(new w.Event("input", { bubbles: true }))
    panel.querySelector('[data-act="reword"]').click()
    expect(panel.querySelector("h3").textContent).toBe("Every route names its caller")
  })
})

describe("the requirements page uses the shared error banner", () => {
  test("its banner and script are ErrorBanner's, so an extension's error never shows as a board error", () => {
    const html = buildRequirements(FIXTURE, { out: join(tmpdir(), "eb.html"), source: "eb.md" })
    expect(html).toContain(ERRS_HTML)
    expect(html).toContain(ERRS_SCRIPT)
  })
})

const THREAD_SRC = FIXTURE.replace("## Open questions", `\`\`\`board-threads
- on: r:P2
  to: Keep it for hApps
  text: Agreed, narrowed to hApps.
  revised: Only the author changes an object in a hApp
- on: r:P1
  to: Does this cover
  text: Yes, zome calls too.
\`\`\`

## Open questions`)

describe("threads on the requirements page (pm#35)", () => {
  const page = (stored?: Record<string, unknown>) => runPage(buildRequirements(THREAD_SRC, { out: join(tmpdir(), "thr.html"), source: "thr.md" }), stored)

  test("every row and every question has a thread, and the note boxes are gone", async () => {
    const w = await page()
    expect(w.document.querySelectorAll("textarea.note")).toHaveLength(0)
    expect([...w.document.querySelectorAll(".thr-mount")].map((m: any) => m.dataset.anchor)).toEqual(["r:P2", "r:P1", "r:P3", "q:Q1"]) // Functional before Non-functional in each group (pm#57)
  })

  test("a discussion sent on a row is answered under it, and goes out under its heading", async () => {
    const w = await page()
    const tr = w.document.getElementById("P1")
    tr.querySelector("[data-cm]").click()
    const box = tr.querySelector("textarea.thr-in")
    box.value = "Does this cover zome calls?"
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    tr.querySelector('[data-act="discuss"]').click()
    expect(tr.querySelector(".thr-ans").textContent).toContain("Yes, zome calls too.")
    expect(w.brainstormAnswers()).toContain("## Discuss with me\n\n- **P1 Every entry point declares who may call it**: Does this cover zome calls?")
  })

  test("reworded opens the row's thread with the statement in the box; a sent rewording becomes the row's new words", async () => {
    const w = await page()
    const tr = w.document.getElementById("P1")
    tr.querySelector('.stat button[data-s="reworded"]').click()
    const box = tr.querySelector("textarea.thr-in")
    expect(box.value).toBe("Every entry point declares who may call it")
    expect(w.document.activeElement === box).toBe(true)
    box.value = "Every route names its caller"
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    tr.querySelector('[data-act="reword"]').click()
    expect(tr.classList.contains("rewritten")).toBe(true)
    expect(tr.querySelector(".reword").textContent).toBe("Every route names its caller")
    expect(w.ReqExport.spec(w.REQ_MODEL, w.__reqState()).includes("### P1. Every route names its caller")).toBe(true)
  })

  test("an agreed rewording in board-threads becomes the row's statement, marked revised, and the spec carries it", async () => {
    const w = await page()
    const tr = w.document.getElementById("P2")
    expect(tr.querySelector(".stmt").textContent).toContain("Only the author changes an object in a hApp")
    expect(tr.querySelector(".rev")?.textContent).toBe("revised")
    expect(w.ReqExport.spec(w.REQ_MODEL, w.__reqState())).toContain("### P2. Only the author changes an object in a hApp (revised)")
  })

  test("a thread written in the panel shows on the row, and the other way round", async () => {
    const w = await page()
    const tr = w.document.getElementById("P3")
    tr.click()
    const panel = w.document.getElementById("panel")
    const pbox = panel.querySelector("textarea.thr-in")
    pbox.value = "Is this needed now?"
    pbox.dispatchEvent(new w.Event("input", { bubbles: true }))
    panel.querySelector('[data-act="discuss"]').click()
    expect(tr.querySelector(".thr-you").textContent).toBe("Is this needed now?")
  })

  test("notes stored before threads load as the first entry of their thread, so nothing is orphaned", async () => {
    const w = await page({ pri: {}, status: { P2: "reworded" }, notes: { P1: "an old note", P2: "an old wording", Q1: "an old view" }, pick: {}, other: "" })
    expect(w.document.getElementById("P1").querySelector(".thr-you").textContent).toBe("an old note")
    // the reword gesture says it replaces the whole statement
    expect(w.document.getElementById("P2").querySelector(".thr-act").textContent).toContain("Replace the whole statement")
    expect(w.document.getElementById("Q1").querySelector(".thr-you").textContent).toBe("an old view")
    expect(w.__reqState().notes).toEqual({})
  })

  test("migrated notes count as already sent: the first Send after the upgrade does not carry them again (pm#51)", async () => {
    const w = await page({ pri: {}, status: {}, notes: { P1: "an old note", Q1: "an old view" }, pick: {}, other: "" })
    expect(w.brainstormItems()).toEqual([])
    expect(w.brainstormAnswers().includes("an old note") || w.brainstormAnswers().includes("an old view")).toBe(false)
  })
})

// pm#41: rows ordered by priority inside each group, and functional set apart from non-functional
const ORDER_SRC = req([["R1", "could"], ["R2", "must"], ["R3", "should"], ["R4", "must"]].map(([id, p]) => `- id: ${id}\n  statement: s ${id}\n  falsifier: f\n  source: x\n  priority: ${p}\n  kind: functional`).join("\n"))

describe("rows follow priority inside each group (pm#41 A)", () => {
  const page = (stored?: Record<string, unknown>) => runPage(buildRequirements(ORDER_SRC, { out: join(tmpdir(), "order.html"), source: "order.md" }), stored)
  const order = (w: any) => [...w.document.querySelectorAll("table.req tr[data-id]")].map((tr: any) => tr.dataset.id).join(",")

  test("on load: Must, Should, Could, Won't now, ties in source order; the reader's pick counts over the lean", async () => {
    expect(order(await page())).toBe("R2,R4,R3,R1")
    expect(order(await page({ pri: { R1: "must" } }))).toBe("R1,R2,R4,R3")
  })

  test("a priority changed in place moves nothing, marks the row ↕, and re-sorting clears the mark", async () => {
    const w = await page()
    w.document.querySelector('#R1 .prio button[data-p="must"]').click()
    expect(order(w)).toBe("R2,R4,R3,R1")
    const hint = w.document.querySelector("#R1 .resort")
    expect(!!hint && !hint.hidden).toBe(true)
    hint.click()
    expect(order(w)).toBe("R1,R2,R4,R3")
    expect(w.document.querySelector("#R1 .resort").hidden).toBe(true)
  })

  test("the rail toggles to source order and back, and the choice is kept", async () => {
    const w = await page()
    w.document.querySelector('[data-order="source"]').click()
    expect(order(w)).toBe("R1,R2,R3,R4")
    expect(w.__reqState().order).toBe("source")
    expect(order(await page({ order: "source" }))).toBe("R1,R2,R3,R4")
    w.document.querySelector('[data-order="priority"]').click()
    expect(order(w)).toBe("R2,R4,R3,R1")
  })
})

describe("functional and non-functional requirements (pm#41 B)", () => {
  const body = (extra: string) => req(`- id: P1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must${extra}`)

  test("kind is required, one of two; quality is an ISO/IEC 25010 characteristic and only on a non-functional row", () => {
    expect(() => parseRequirements(body(""))).toThrow(/P1: kind is required \(functional or non-functional\)/)
    expect(() => parseRequirements(body("\n  kind: technical"))).toThrow(/P1: kind must be functional or non-functional/)
    expect(() => parseRequirements(body("\n  kind: non-functional\n  quality: speed"))).toThrow(/P1: quality must be one of security, performance/)
    expect(() => parseRequirements(body("\n  kind: functional\n  quality: security"))).toThrow(/P1: quality is for a non-functional requirement/)
    expect(parseRequirements(body("\n  kind: Non-Functional\n  quality: Performance")).requirements[0]).toMatchObject({ kind: "non-functional", quality: "performance" })
  })

  test("the row and the panel carry a badge, the rail filters and counts by kind", async () => {
    const w = await runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "kind.html"), source: "kind.md" }))
    expect(w.document.querySelector("#P1 .kind").textContent).toBe("non-functional · security")
    expect(w.document.querySelector("#P2 .kind").textContent).toBe("functional")
    w.document.getElementById("P1").click()
    expect(w.document.querySelector("#panel .kind").textContent).toBe("non-functional · security")
    expect(w.document.getElementById("stats").textContent).toContain("functional2")
    expect(w.document.getElementById("stats").textContent).toContain("non-functional1")
    w.document.querySelector('[data-fk="non-functional"]').click()
    const shown = [...w.document.querySelectorAll("table.req tr[data-id]")].filter((tr: any) => !tr.hidden).map((tr: any) => tr.id)
    expect(shown).toEqual(["P1"])
  })

  test("the spec carries each row's kind", () => {
    const d = parseRequirements(FIXTURE)
    const spec = X.spec({ title: "S", requirements: d.requirements, questions: d.questions }, blank())
    expect(spec).toContain("- **Kind:** non-functional (security)")
    expect(spec).toContain("- **Kind:** functional")
  })
})

describe("the requirements board keeps a server copy through the threads module (pm#46)", () => {
  const SPY = "<script>window.__saved=[];window.brainstormOnSave=function(j){window.__saved.push(j)};window.brainstormOnReset=function(){window.__reset=(window.__reset||0)+1}</script>\n<script>"
  const page = () => runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "backup.html"), source: "backup.md" }).replace("<script>", SPY), {})

  test("every save reaches brainstormOnSave with the state the browser keeps, reset empties the server copy", async () => {
    const w = await page()
    const before = w.__saved.length
    w.document.querySelector('#P3 .prio button[data-p="must"]').click()
    expect(w.__saved.length).toBe(before + 1)
    expect(JSON.parse(w.__saved.at(-1)).pri).toEqual({ P3: "must" })
    expect(w.__saved.at(-1)).toBe(w.localStorage.getItem("brainstorm:backup.html:v1"))
    w.document.getElementById("reset").click()
    expect(w.__reset).toBe(1)
  })
})

// pm#57: a clearer separation between functional and non-functional requirements
describe("functional and non-functional are separate sub-tables in each group (pm#57)", () => {
  const page = (stored?: Record<string, unknown>) => runPage(buildRequirements(FIXTURE, { out: join(tmpdir(), "split.html"), source: "split.md" }), stored)
  const ids = (w: any, sel: string) => [...w.document.querySelectorAll(`${sel} tr[data-id]`)].map((tr: any) => tr.dataset.id)

  test("each group holds a Functional sub-table, then Non-functional divided by quality; an empty one is not drawn", async () => {
    const w = await page()
    expect(ids(w, "#the-pattern-functional table.req")).toEqual(["P2"])
    expect(ids(w, "#the-pattern-nf-security table.req")).toEqual(["P1"])
    expect(w.document.querySelector("#the-pattern-non-functional h3").textContent).toContain("Non-functional")
    expect(w.document.querySelector("#the-pattern-nf-security h4").textContent).toContain("Security")
    // Measured holds only functional rows: no non-functional block at all
    expect(ids(w, "#measured-functional table.req")).toEqual(["P3"])
    expect(w.document.getElementById("measured-non-functional")).toBeNull()
    // Functional comes first in its group
    const sec = w.document.getElementById("the-pattern")
    expect(sec.innerHTML.indexOf('id="the-pattern-functional"') < sec.innerHTML.indexOf('id="the-pattern-non-functional"')).toBe(true)
  })

  test("the rail carries the same split with counts, each a link to its sub-table", async () => {
    const w = await page()
    const a = (h: string) => w.document.querySelector(`.rail nav a[href="#${h}"]`)
    expect(a("the-pattern-functional").textContent).toMatch(/Functional\s*1/)
    expect(a("the-pattern-non-functional").textContent).toMatch(/Non-functional\s*1/)
    expect(a("the-pattern-nf-security").textContent).toMatch(/Security\s*1/)
    expect(a("measured-non-functional")).toBeNull()
  })

  test("source order keeps the split: a row never leaves its sub-table", async () => {
    const w = await page({ order: "source" })
    expect(ids(w, "#the-pattern-functional table.req")).toEqual(["P2"])
    expect(ids(w, "#the-pattern-nf-security table.req")).toEqual(["P1"])
  })

  test("a filter that empties a sub-table hides it with its heading, and a filter that empties a part hides the part", async () => {
    const w = await page()
    w.document.querySelector('[data-fk="functional"]').click()
    expect(w.document.getElementById("the-pattern-nf-security").hidden).toBe(true)
    expect(w.document.getElementById("the-pattern-non-functional").hidden).toBe(true)
    expect(w.document.getElementById("the-pattern-functional").hidden).toBe(false)
    w.document.querySelector('[data-fk="functional"]').click()
    expect(w.document.getElementById("the-pattern-non-functional").hidden).toBe(false)
  })

  test("the traceability view follows the same split, Functional before each quality", async () => {
    const w = await page()
    const heads = [...w.document.querySelectorAll("table.trace tr.ksplit")].map((tr: any) => tr.textContent.trim())
    expect(heads).toEqual(["Functional", "Non-functional: Security"])
    const order = [...w.document.querySelectorAll("table.trace tr[data-id]")].map((tr: any) => tr.dataset.id)
    expect(order).toEqual(["P2", "P3", "P1"])
  })
})

describe("new badges after a rebuild (#225)", () => {
  const opts = { out: join(tmpdir(), "new.html"), source: "new.md" }
  const stamped = (html: string) => [...html.matchAll(/data-nk="([^"]+)" data-new="/g)].map((m) => m[1]!).sort()
  const CHANGED = THREAD_SRC.replace('"Field-level update rules"', '"Field-level update rules, enforced"').replace("lean: 0", "lean: 1").replace("text: Yes, zome calls too.", "text: Yes, zome calls and signals.")
  // an answer's id comes from its words, so the reworded answer is a new key in the second build
  const P1 = parseRequirements(CHANGED).threads["r:P1"]!.map((a) => `thread/r:P1/${a.id}`)

  test("a first build stamps nothing", () => {
    const { html, manifest } = buildRequirementsWith(THREAD_SRC, opts)
    expect(stamped(html)).toEqual([])
    expect(manifest.stamped).toEqual([])
  })

  test("exactly the changed row, the changed question and the changed thread answer are stamped", async () => {
    const first = buildRequirementsWith(THREAD_SRC, opts).manifest
    const second = buildRequirementsWith(CHANGED, { ...opts, since: first })
    expect(stamped(second.html)).toEqual(["q/Q1", "req/P3"])
    expect(second.manifest.stamped.sort()).toEqual([...P1, "q/Q1", "req/P3"].sort())
    // the answer is drawn from the model, so its stamp rides there; the untouched answers carry none
    const w = await runPage(second.html)
    const answers = Object.values(w.REQ_MODEL.answers).flat() as { nk: string; nv?: string }[]
    expect(answers.filter((a) => a.nv).map((a) => a.nk)).toEqual(P1)
    expect(answers.find((a) => a.nv)!.nv).toBe(second.manifest.elements[P1[0]!])
  })

  // the user, 2026-11-10 06:05: a row whose only change is the status the user picked must not be badged as new
  test("folding the user's own status pick into a row stamps nothing", () => {
    const first = buildRequirementsWith(THREAD_SRC, opts).manifest
    const picked = THREAD_SRC.replace("```board-requirements\n- id: P3\n", "```board-requirements\n- id: P3\n  status: accepted\n")
    expect(picked).not.toBe(THREAD_SRC)
    expect(stamped(buildRequirementsWith(picked, { ...opts, since: first }).html)).toEqual([])
  })

  // the user, 2026-11-23 16:49: the #716 requirements board, `lang: en` to `lang: fr`, badged all 29 elements (#722)
  test("a lang-only rebuild with every row reworded stamps nothing, and a later change is stamped again", () => {
    const en = (s: string) => s.replace("template: requirements", "template: requirements\nlang: en")
    const fr = (s: string) => s.replace("template: requirements", "template: requirements\nlang: fr")
    const first = buildRequirementsWith(en(THREAD_SRC), opts).manifest
    expect(first.lang).toBe("en")
    const translated = buildRequirementsWith(fr(CHANGED), { ...opts, since: first })
    expect(Object.keys(translated.manifest.elements).filter((k) => translated.manifest.elements[k] !== first.elements[k]).length).toBeGreaterThan(0)
    expect(stamped(translated.html)).toEqual([])
    expect(translated.manifest.stamped).toEqual([])
    expect(translated.manifest.lang).toBe("fr")
    const later = buildRequirementsWith(fr(CHANGED).replace('"Field-level update rules, enforced"', '"Field-level update rules, enforced twice"'), { ...opts, since: translated.manifest })
    expect(stamped(later.html)).toEqual(["req/P3"])
  })

  test("a new row is stamped, and a stamp stands until its version changes", () => {
    const first = buildRequirementsWith(THREAD_SRC, opts).manifest
    const added = THREAD_SRC.replace("```board-requirements\n- id: P3", "```board-requirements\n- id: P4\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n- id: P3")
    const second = buildRequirementsWith(added, { ...opts, since: first })
    expect(stamped(second.html)).toEqual(["req/P4"])
    const third = buildRequirementsWith(added, { ...opts, since: second.manifest })
    expect(stamped(third.html)).toEqual(["req/P4"])
  })

  test("a stamped answer is drawn with its stamp under the reader's own words", async () => {
    const first = buildRequirementsWith(THREAD_SRC, opts).manifest
    const html = buildRequirementsWith(CHANGED, { ...opts, since: first }).html
    const st = blank(); st.threads["r:P1"] = { entries: [{ id: "e1", text: "Does this cover zome calls?", intent: "discuss", action: 0 }], cleared: [] }
    const w = await runPage(html, st)
    const ans = w.document.querySelector('#P1 .thr-ans[data-nk]')
    expect(ans.getAttribute("data-nk")).toBe(P1[0])
    expect(ans.getAttribute("data-new")).toBeTruthy()
  })

  // the user, 2026-10-30: a badge drew over the sticky bar's buttons once the board scrolled. The badge layer sits
  // under the bar and above every other layer of the page (it is appended last, so a tie with the pins goes to it).
  test("the badge layer passes under the sticky bar and stays above every other layer of the page", () => {
    const page = buildRequirementsWith(CHANGED, opts).html, bar = zIndexOf(page, ".bar"), marks = zIndexOf(page, ".newmarks")
    expect(marks).toBeLessThan(bar)
    for (const z of zIndexes(page).filter((z) => z < bar && z !== marks)) expect(z).toBeLessThanOrEqual(marks)
  })

  // found beside the badges (#330): the numbered comment pins sat at 60, over the spec boards' bar (5) once scrolled
  test("the comment pins pass under the sticky bar too and stay level with the top in-page layer", () => {
    const page = buildRequirementsWith(CHANGED, opts).html, bar = zIndexOf(page, ".bar"), pins = zIndexOf(page, ".pins")
    expect(pins).toBeLessThan(bar)
    for (const z of zIndexes(page).filter((z) => z < bar)) expect(z).toBeLessThanOrEqual(pins)
  })

  test("the page badges each stamped element in its own layer, in its language, with a count in the bar", async () => {
    const fr = (s: string) => s.replace("template: requirements", "template: requirements\nlang: fr")
    const first = buildRequirementsWith(fr(THREAD_SRC), opts).manifest
    const w = await runPage(buildRequirementsWith(fr(CHANGED), { ...opts, since: first }).html)
    const marks = [...w.document.querySelectorAll(".newmarks .newmark")] as any[]
    expect(marks.map((m) => m.newFor.getAttribute("data-nk")).sort()).toEqual(["q/Q1", "req/P3"])
    expect(marks[0].firstChild.textContent).toBe("nouveau")
    expect(w.document.querySelector("main .newmark")).toBeNull()
    expect(w.document.getElementById("newAll").textContent).toBe("2 nouveautés")
    marks[0].querySelector("button").click()
    expect(w.document.querySelectorAll(".newmarks .newmark")).toHaveLength(1)
    expect(w.document.getElementById("newAll").textContent).toBe("1 nouveauté")
  })

  test("the CLI keeps the manifest beside the board, so a second build badges what moved", () => {
    const d = mkdtempSync(join(tmpdir(), "req-new-"))
    const src = join(d, "r.md"), out = join(d, "r.board.html")
    writeFileSync(src, THREAD_SRC)
    const build = () => execFileSync("bun", [join(import.meta.dir, "../Board.ts"), src, out], { encoding: "utf8" })
    build()
    expect(JSON.parse(readFileSync(join(d, "r.board.manifest.json"), "utf8")).stamped).toEqual([])
    writeFileSync(src, CHANGED)
    build()
    expect(stamped(readFileSync(out, "utf8"))).toEqual(["q/Q1", "req/P3"])
  })
})
