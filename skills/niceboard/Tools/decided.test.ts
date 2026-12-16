// A decided decision card folds into a one-line archive, as a settled `board-questions` item does.
// Covered here: `board-decisions` (base template, new `picked` and `answer`), `board-adrs` (architecture, `picked`) and the
// requirements template's settled questions; the issues and implementation questions are in issues.answered.test.ts.
import { PLACE_JS } from "./shared/place.ts"
import { Window } from "happy-dom"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BoardError, buildBoard, parseBoard, toMarkdown } from "./Board.ts"
import { buildArchitecture } from "./architecture/Architecture.ts"
import { buildRequirements } from "./requirements/Requirements.ts"
import { cards, exportState } from "./Live.ts"

const card = (q: string, extra = "") => `- q: ${q}\n  context: About ${q}.\n  options:\n    - { pick: Alpha, effect: does a }\n    - { pick: Beta, effect: does b }\n    - { pick: Gamma, effect: does c }\n  lean: 0\n  lean_why: "because a."\n${extra}`
const src = (cs: string) => `# T\n\nIntro.\n\n## Calls\n\n\`\`\`board-decisions\n${cs}\`\`\`\n`
// the first card open, the second picked with the reader's words, the third picked alone, the fourth answered with no option fitting
const MIXED = src(card("D1") + card("D2", "  picked: 2\n  answer: |\n    Ada: **dev stays** the branch.\n") + card("D3", "  picked: 0\n") + card("D4", "  answer: Neither; ask Lynn first.\n"))

const dir = mkdtempSync(join(tmpdir(), "decided-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const build = (s: string) => buildBoard(parseBoard(s), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

describe("board-decisions: picked and answer in the source", () => {
  test("a card takes picked (an option index) and answer (markdown); a card with neither is open", () => {
    const items = (parseBoard(MIXED).zones[0]!.segments.find((s) => s.kind === "decisions") as any).items
    expect(items.map((d: any) => [d.q, d.picked, d.answer])).toEqual([["D1", undefined, undefined], ["D2", 2, "Ada: **dev stays** the branch."], ["D3", 0, undefined], ["D4", undefined, "Neither; ask Lynn first."]])
  })
  test("a picked out of range fails the build naming the block, the line of the picked and the valid range", () => {
    const bad = src(card("D1") + card("D2", "  picked: 3\n"))
    const line = bad.split("\n").findIndex((l) => l.includes("picked: 3")) + 1
    expect(() => parseBoard(bad)).toThrow(BoardError)
    expect(() => parseBoard(bad)).toThrow(`board-decisions at line ${line}: item 2: picked must be an option index, 0 to 2`)
  })
  test.each(["-1", "1.5", "second", "true"])("picked: %s is not an option index and fails the build", (v) => {
    expect(() => parseBoard(src(card("D1", `  picked: ${v}\n`)))).toThrow(/item 1: picked must be an option index, 0 to 2/)
  })
})

describe("a decided card on the page", () => {
  const html = build(MIXED)
  const decs = /<div class="decs">([\s\S]*?)<\/div><\/details><\/div>/.exec(html)![1]!
  test("the open card keeps its radios, its note and its place; the decided ones carry no input, textarea or button", () => {
    expect([...html.matchAll(/<div class="dec" data-d="(\d+)"/g)].map((m) => m[1])).toEqual(["1"])
    for (const n of [2, 3, 4]) {
      const c = new RegExp(`<details class="dec dec-done" data-d="${n}"[^>]*>([\\s\\S]*?)</details>`).exec(html)![1]!
      expect(c).not.toMatch(/<(input|textarea|button)/)
    }
    expect(decs).toContain('<input type="radio" name="d1"')
  })
  test("the archive holds the three decided ones, open as a list, each card folded, each with a decided stamp", () => {
    const arch = /<details class="dec-archive" open><summary>Decided <b>3<\/b><\/summary>([\s\S]*)<\/details>/.exec(html)![1]!
    for (const n of [2, 3, 4]) expect(arch).toMatch(new RegExp(`<details class="dec dec-done" data-d="${n}"(?![^>]* open)[^>]*><summary>[\\s\\S]*?class="chip decided">✓ decided`))
    expect(arch).not.toContain('<details class="dec dec-done" data-d="1"')
  })
  test("the summary is one line: the question, the option chosen, the stamp; an answer alone names no option", () => {
    const sum = (n: number) => new RegExp(`<details class="dec dec-done" data-d="${n}"[^>]*><summary>([\\s\\S]*?)</summary>`).exec(html)![1]!
    expect(sum(2)).toMatch(/D2 → <b>Gamma<\/b>/)
    expect(sum(3)).toMatch(/D3 → <b>Alpha<\/b>/)
    expect(sum(4)).not.toContain("→")
  })
  test("unfolded, the picked option is marked among the options and the answer is shown as markdown", () => {
    const c = /<details class="dec dec-done" data-d="2"[^>]*>([\s\S]*?)<\/details>/.exec(html)![1]!
    expect(c).toMatch(/<li data-pick="Gamma" class="picked">✓ <b>Gamma<\/b>/)
    expect(c).toMatch(/<li data-pick="Alpha"><b>Alpha<\/b>/)
    expect(c).toContain("<strong>dev stays</strong>")
    const d3 = /<details class="dec dec-done" data-d="3"[^>]*>([\s\S]*?)<\/details>/.exec(html)![1]!
    expect(d3).not.toContain("q-answer")
    expect(/<details class="dec dec-done" data-d="4"[^>]*>([\s\S]*?)<\/details>/.exec(html)![1]!).not.toContain('class="picked"')
  })
  test("a board with every card decided is the archive alone, and the French board speaks French", () => {
    const all = build(src(card("D1", "  picked: 1\n")))
    expect(all).not.toMatch(/<div class="dec"/)
    expect(all).toContain('<details class="dec-archive" open>')
    expect(build("---\nlang: fr\n---\n" + src(card("D1", "  picked: 1\n")))).toMatch(/Tranchées <b>1<\/b>[\s\S]*✓ tranché/)
  })
  test("the plain reference page says a card is decided", () => {
    expect(toMarkdown(parseBoard(MIXED))).toMatch(/\*Decided: Gamma\.\* Ada: \*\*dev stays\*\* the branch\./)
  })
  test("the live layer still lists a decided card with its options, so its pins and picks follow a rebuild", () => {
    expect(cards(html).map((c) => [c.id, c.q, c.o])).toEqual([["1", "D1", ["Alpha", "Beta", "Gamma"]], ["2", "D2", ["Alpha", "Beta", "Gamma"]], ["3", "D3", ["Alpha", "Beta", "Gamma"]], ["4", "D4", ["Alpha", "Beta", "Gamma"]]])
  })
})

describe("a decided card in the runtime", () => {
  const html = build(MIXED)
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const KEY = "brainstorm:x.html:v1"
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  function open(stored: unknown) {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (stored) w.localStorage.setItem(KEY, JSON.stringify(stored))
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }
  test("a decided card never leaves in copy my answers or Send, even with a pick the browser kept from before", () => {
    const w = open({ dec: { 1: { pick: "Beta" }, 2: { pick: "Alpha", note: "kept" }, 3: { pick: "Beta" } } })
    const out = w.brainstormAnswers()
    expect(out).toContain("**1. D1**")
    expect(out).not.toContain("D2")
    expect(out).not.toContain("D3")
    expect(out).not.toContain("kept")
    expect(w.brainstormItems().map((i: any) => i.key)).not.toContain("d:D2")
    expect(w.brainstormAnswers(true)).not.toContain("D2")
  })
  test("the server copy of copy my answers leaves a decided card out too, and never lists it as left open", () => {
    const state = { dec: { 2: { pick: "Alpha", note: "kept" }, 3: { pick: "Beta" } } }
    const out = exportState(html, { at: "now", state } as any)
    expect(out).toContain("Left open: 1")
    expect(out).not.toMatch(/Left open: .*[234]/)
    expect(out).not.toContain("D2")
    expect(out).not.toContain("kept")
    expect(cards(html).map((c) => [c.id, c.decided ?? false])).toEqual([["1", false], ["2", true], ["3", true], ["4", true]])
  })
  test("only the decided cards are left out of 'left open', and the open one still answers", () => {
    const w = open(null)
    expect(w.brainstormAnswers()).toContain("Left open: 1")
    expect(w.brainstormAnswers()).not.toMatch(/Left open: .*[234]/)
  })
})

describe("board-adrs: a decided decision folds", () => {
  const FIXTURE = readFileSync(join(import.meta.dir, "architecture/fixtures/sample.md"), "utf8")
  const ADRS = (picked: string) => FIXTURE.replace("touches: [db]", `touches: [db]${picked}`)
  const arch = (s: string) => buildArchitecture(s, { out: join(dir, "arch.html"), source: "a.md", noDiagrams: true })
  test("an open decision is the full card with pick buttons, and nothing is archived", () => {
    const html = arch(FIXTURE)
    expect(html).toMatch(/<div class="adr proposed" id="AD1"/)
    expect(html).not.toContain('<details class="adr-archive"')
  })
  test("a decided one is a collapsed one-line card in an archive at the foot of Decisions, with no pick button or note", () => {
    const html = arch(ADRS("\n  picked: 0"))
    expect(html).toContain('<details class="adr-archive" open><summary>Decided <b>1</b></summary>')
    const c = /<details class="adr decided adr-done" id="AD1"(?![^>]* open)[^>]*>([\s\S]*?)<\/details>/.exec(html)![1]!
    expect(c).toMatch(/<summary class="adr-head">[\s\S]*?→ <b>[^<]+<\/b> <span class="chip decided">✓ decided<\/span><\/summary>/)
    expect(c).toMatch(/<li class="picked">✓ /)
    expect(c).not.toMatch(/<textarea|data-opt=/)
    expect(c).toContain('class="thr-mount"')
    expect(html).toContain('<span id="decN">1</span>/1 decided')
  })
  test("the Decisions intro says every decision is settled once none is open, and keeps the pick instructions while one is", () => {
    expect(arch(ADRS("\n  picked: 0"))).toContain("Every decision is settled: open one to read the option chosen.")
    expect(arch(ADRS("\n  picked: 0"))).not.toContain("Pick one option per decision")
    expect(arch(FIXTURE)).toContain("Pick one option per decision")
    expect(arch("---\nlang: fr\n---\n".length ? ADRS("\n  picked: 0").replace("template: architecture", "template: architecture\nlang: fr") : "")).toContain("Toutes les décisions sont tranchées")
  })
  test("the folded line keeps its disclosure marker (a list-item summary, never display:block)", () => {
    const css = readFileSync(join(import.meta.dir, "architecture/architecture.css"), "utf8")
    expect(/\.adr-done>summary\.adr-head\{[^}]*display:list-item/.test(css)).toBe(true)
  })
  test("an invalid picked still fails the build naming the block, the line and the range", () => {
    expect(() => arch(ADRS("\n  picked: 9"))).toThrow(/board-adrs at line \d+: AD1: picked must be an option index, 0 to 1/)
  })
  test("the open decisions come first and the decided ones after, whatever the source order", () => {
    const two = FIXTURE.replace(/```board-adrs\n([\s\S]*?)```/, (_m, body: string) => {
      const second = body.replace("id: AD1", "id: AD2").replace(/title: .*/, "title: Second")
      return "```board-adrs\n" + body.replace("touches: [db]", "touches: [db]\n  picked: 0") + second + "```"
    })
    const html = arch(two)
    expect(html.indexOf('id="AD2"')).toBeLessThan(html.indexOf('id="AD1"'))
  })
})

describe("requirements: a settled question folds in its group", () => {
  const FIX = readFileSync(join(import.meta.dir, "requirements/fixtures/sample.md"), "utf8")
  const Q = (id: string, extra = "") => `- id: ${id}\n  q: Question ${id}?\n  options: [one, two, three]\n  lean: 0\n${extra}`
  const page = buildRequirements(FIX.replace(/```board-questions\n[\s\S]*?\n```/, `\`\`\`board-questions\n${Q("Q1") + Q("Q2", "  picked: 2\n  answer: Agreed in the call.\n")}\`\`\``), { out: join(dir, "req.board.html"), source: "r.md" })
  test("the open question is a card with buttons; the settled one is a collapsed line with the pick and a decided stamp", () => {
    expect(page).toMatch(/<div class="q" id="Q1"/)
    const c = /<details class="q q-decided settled" id="Q2"(?![^>]* open)[^>]*>([\s\S]*?)<\/details>/.exec(page)![1]!
    expect(c).toMatch(/<summary class="q-head">[\s\S]*?Question Q2\?[\s\S]*?→ <b>three<\/b> <span class="chip decided">✓ decided<\/span><\/summary>/)
    expect(c).not.toContain("<button")
    expect(c).toContain("Agreed in the call.")
  })
})

// #1083: a decided card folds with its rows; an editable row there would be a text box nothing saves, so it shows its value
describe("a decided card's editable rows read as values", () => {
  const FIELD = "  fields:\n    - label: Job\n      value: J-1\n      editable: true\n      copy: true\n"
  const ROWS = src(card("Open one", FIELD) + card("Settled one", FIELD + "  picked: 1\n"))
  const html = build(ROWS)
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  function open() {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }
  test("in the archive the row is its value with its Copy button, and no text box; the open card keeps its box", () => {
    const w = open(), d = w.document
    const done = d.querySelector("details.dec-done")
    expect(done).not.toBeNull()
    // read on the built page itself: the archive carries no text box at all
    expect(html.match(/<details class="dec dec-done"[\s\S]*?<\/details>/)![0]).not.toContain("<textarea")
    const row = done.querySelector(".frow")
    expect(row.querySelector(".fv").textContent).toBe("J-1")
    expect(row.querySelector("button.copy")).not.toBeNull()
    expect(row.classList.contains("editable")).toBe(false)
    expect(d.querySelector(".dec:not(.dec-done) textarea.fedit[data-fe=\"Job\"]")).not.toBeNull()
  })
  test("an edit on the open card leaves with the answers, and the settled card sends nothing", () => {
    const w = open(), d = w.document
    const ta = d.querySelector(".dec:not(.dec-done) textarea.fedit[data-fe=\"Job\"]")
    ta.value = "J-2"
    ta.dispatchEvent(new w.Event("input", { bubbles: true }))
    const out = w.brainstormAnswers()
    expect(out).toContain("Edit Job: \"J-2\"")
    expect(out).not.toContain("Settled one")
  })
})
