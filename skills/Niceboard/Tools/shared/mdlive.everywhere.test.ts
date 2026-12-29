// One markdown box on every board: each textarea a reader writes markdown in is marked data-md, and shared/mdlive.js
// attaches its live box to it, on the page and whenever a panel, a popover or a thread draws one later. The textarea
// stays the value store, so what a board exports is exactly what was typed.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildBoard, parseBoard, SHARED_JS } from "../Board.ts"
import { buildIssues } from "../issues/Issues.ts"
import { buildImplementation } from "../implementation/Implementation.ts"
import { buildProofs } from "../proofs/Proofs.ts"
import { buildArchitecture } from "../architecture/Architecture.ts"

const dir = mkdtempSync(join(tmpdir(), "mdlive-all-"))
const ISSUES = "---\ntemplate: issues\nrepo: acme/widgets\nboard: 3\n---\n# Plan\n\n```board-epics\n- id: E1\n  title: First\n```\n\n```board-issues\n- id: A1\n  title: One\n  epic: E1\n  kind: feature\n  size: S\n  body: |\n    Body.\n```\n"
const IMPL = ISSUES.replace("template: issues", "template: implementation\ngh: off").replace("board-issues", "board-steps")
writeFileSync(join(dir, "g.json"), JSON.stringify({ release: "r", measuredAt: "2026-11-09T22:00:00-05:00", gates: [{ id: "g1", title: "Gate", state: "pass" }] }))
const PROOFS = "---\ntemplate: proofs\ngates: g.json\n---\n\n# Proofs\n"
const BRAIN = "# Brain\n\n## Ideas\n\n```board-stickies\n- title: An idea\n```\n\n## Decide\n\n```board-decisions\n- q: Which?\n  context: Why it matters.\n  options:\n    - pick: a\n      effect: does a\n    - pick: b\n      effect: does b\n```\n"

function run(html: string) {
  const w = new Window({ url: "http://localhost/p.html?ephemeral", width: 1300, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "globalThis", "setTimeout", "clearTimeout", "setInterval", "queueMicrotask"])
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  w.BRAINSTORM_KEY = w.BRAINSTORM_KEY || "brainstorm:p.html"
  for (const m of html.matchAll(/<script(?: type="module")?>\n?([\s\S]*?)<\/script>/g)) new Function("window", "scope", "with (scope) {\n" + m[1] + "\n}")(w, scope)
  return w
}
const settle = () => new Promise((r) => setTimeout(r, 0))
/** type into the live box the way a reader does: its text changes, then `input` */
function type(w: any, ta: any, text: string) {
  const box = ta.__mdlive.box
  box.textContent = text
  box.dispatchEvent(new w.Event("input", { bubbles: true }))
}

describe("the shared runtime", () => {
  test("carries mdLive's auto mode and its styles, and no second markdown renderer", () => {
    expect(SHARED_JS).toContain("NB.mdLive")
    expect(SHARED_JS).toContain('textarea[data-md]')
    expect(SHARED_JS).not.toContain("root.NB.markdown")
  })
})

const cases: [string, () => string, string][] = [
  ["issues", () => buildIssues(ISSUES, { out: join(dir, "i.html"), source: "i.md", noDiagrams: true }), "#comment"],
  ["implementation", () => buildImplementation(IMPL, { out: join(dir, "m.html"), source: "m.md", noDiagrams: true }), "#comment"],
  ["proofs", () => buildProofs(PROOFS, { out: join(dir, "p.html"), source: "p.md", sourcePath: join(dir, "p.md"), drawer: false }), "#comment"],
  ["brainstorm", () => buildBoard(parseBoard(BRAIN), { out: join(dir, "b.html"), source: "b.md", noDiagrams: true, noSketch: true }), "textarea[data-md]"],
]
for (const [name, build, sel] of cases) describe(`the ${name} board`, () => {
  test("its markdown textareas get the live box, and what was typed is the textarea's value", async () => {
    const html = build()
    expect(html).toMatch(/<textarea[^>]*\bdata-md\b/)
    const w = run(html)
    await settle()
    const ta = w.document.querySelector(sel)
    expect(ta).not.toBeNull()
    expect(ta.__mdlive).toBeTruthy()
    expect(ta.previousElementSibling.classList.contains("mdlive")).toBe(true)
    type(w, ta, "A **bold** note\n- with a point")
    expect(ta.value).toBe("A **bold** note\n- with a point")
    expect(w.document.getElementById("mdlive-css")).not.toBeNull()
  })
})

describe("drawn later", () => {
  test("the issues and implementation panel's Text box gets it when the panel opens, with no Write/Preview of its own", async () => {
    for (const html of [cases[0]![1](), cases[1]![1]()]) {
      const w = run(html), d = w.document
      d.getElementById("iss-A1").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
      d.querySelector("#panel [data-edit]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
      await settle()
      const ta = d.querySelector("#panel .ed-body")
      expect(ta.__mdlive).toBeTruthy()
      expect(d.querySelector("#panel [data-ed]")).toBeNull()
      type(w, ta, "Rewritten **body**")
      expect(ta.value).toBe("Rewritten **body**")
    }
  })
  test("a thread's input gets it too", async () => {
    const w = run(cases[1]![1]()), d = w.document
    d.querySelector('.views [data-view="threads"]').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    await settle()
    const ta = d.querySelector("#threads textarea.thr-in")
    expect(ta.__mdlive).toBeTruthy()
  })
})

describe("the other templates mark their markdown textareas", () => {
  test("architecture: its notes and its comment box", () => {
    const html = buildArchitecture(readFileSync(join(import.meta.dir, "../architecture/fixtures/sample.md"), "utf8"), { out: join(dir, "a.html"), source: "a.md", noDiagrams: true })
    expect(html).toMatch(/<textarea class="note"[^>]*\bdata-md\b/)
    expect(html).toMatch(/<textarea id="comment"[^>]*\bdata-md\b/)
  })
  test("the shared pins popover and thread input are marked at the source", () => {
    expect(readFileSync(join(import.meta.dir, "pins.ts"), "utf8")).toMatch(/<textarea[^>]*\bdata-md\b/)
    expect(readFileSync(join(import.meta.dir, "threads.js"), "utf8")).toMatch(/<textarea class="thr-in"[^>]*\bdata-md\b/)
  })
})

describe("the brainstorm board's Anything else panel", () => {
  test("opening it carries the live box with its textarea, focus in the box; closing brings both back in order", async () => {
    const w = run(cases[3]![1]()), d = w.document
    await settle()
    const c = d.getElementById("comment"), box = c.__mdlive.box
    d.getElementById("anyBtn").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    const pop = d.getElementById("anypop")
    expect(box.parentNode === pop && c.parentNode === pop).toBe(true)
    expect(box.nextElementSibling === c).toBe(true)
    expect(d.activeElement === box).toBe(true)
    type(w, c, "a general **comment**")
    expect(c.value).toBe("a general **comment**")
    d.getElementById("anyBtn").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(box.parentNode === pop).toBe(false)
    expect(box.nextElementSibling === c).toBe(true)
    expect(d.querySelector("#zc .any-stub").nextElementSibling === box).toBe(true)
  })
})
