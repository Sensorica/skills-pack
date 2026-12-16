/**
 * One bar across the chain (pm#84, pm#98, pm#100) and one look on every page (pm#89): each lifecycle
 * template is built from a fixture naming its own stage, and the breadcrumbs must be the same markup but for
 * which stage is current. No template spells a stage's label itself, and every template carries the
 * themed scrollbars from the theme layer.
 */
import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { FLOWS, STAGE_LABELS, STAGES } from "./lifecycle.ts"
import { buildPrototype } from "../prototype/Prototype.ts"
import { SCROLLBAR_CSS } from "../render/projectTheme.ts"
import { buildArchitecture } from "../architecture/Architecture.ts"
import { buildRequirements } from "../requirements/Requirements.ts"
import { buildInterfaces } from "../interfaces/Interfaces.ts"
import { buildPR } from "../pr/PR.ts"
import { buildIssues } from "../issues/Issues.ts"
import { buildMeeting } from "../meeting/Meeting.ts"
import { buildBoard, parseBoard } from "../Board.ts"
import { designBoard } from "../design/Design.ts"

const HERE = import.meta.dir
const repo = mkdtempSync(join(tmpdir(), "lc-all-"))
execFileSync("git", ["init", "-q", repo])
mkdirSync(join(repo, ".local"), { recursive: true })
const at = (name: string) => ({ sourcePath: join(repo, ".local", `${name}.md`), out: join(repo, ".local", `${name}.html`), source: `${name}.md` })

const prData = {
  forge: "github", repo: "o/r", number: 7, title: "Relay", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
  base: "main", head: "feat", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
  commits: [], checks: [], tree: ["src/a.rs"], gatheredAt: "2026-10-26T00:00:00Z",
  files: [{ path: "src/a.rs", status: "added", additions: 1, deletions: 0, old: null, new: ["fn a() {}"], rows: [["a", 0, 1]] }],
}
writeFileSync(join(repo, ".local", "pr7.pr.json"), JSON.stringify(prData))

// every lifecycle template, each at its own stage, built from the smallest source it takes
const PAGES: Record<string, () => string> = {
  brainstorm: () => buildBoard(parseBoard("---\nlifecycle: brainstorm\n---\n# B\n\n## Z\n\n```board-stickies\n- title: one\n  kind: fact\n```\n"), { ...at("b"), noDiagrams: true, noSketch: true }),
  requirements: () => buildRequirements("---\ntemplate: requirements\nlifecycle: requirements\n---\n# R\n\n## G\n\n```board-requirements\n- id: R1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n```\n", at("r")),
  architecture: () => buildArchitecture("---\ntemplate: architecture\nlifecycle: architecture\n---\n# A\n\n## C\n\n```board-components\n- id: app\n  name: App\n  level: system\n  kind: service\n```\n", { ...at("a"), noDiagrams: true }),
  interfaces: () => {
    const src = readFileSync(join(HERE, "../interfaces/fixtures/sample.md"), "utf8")
    // a public build reads no architecture file: the bar and the theme do not depend on it
    return buildInterfaces(src, { out: join(repo, ".local", "i.html"), source: "sample.md", drawer: false, public: true })
  },
  "project-management": () => buildIssues(readFileSync(join(HERE, "../issues/fixtures/widgets.md"), "utf8").replace(/^lifecycle-[a-z-]+:.*\n/gm, ""), { ...at("pm"), noDiagrams: true } as never),
  implementation: () => buildPR("---\ntemplate: pr\ndata: pr7.pr.json\nlifecycle: implementation\n---\n\n# Relay\n", { sourcePath: join(repo, ".local", "pr7.md"), out: join(repo, ".local", "pr7.html"), source: "pr7.md", drawer: false } as never),
}

const barOf = (html: string) => /<nav class="lifecycle"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? ""
/** the bar with which stage is current taken out, and the Next button (which follows from it) dropped */
const neutral = (bar: string) => bar.replace(/<span class="stage current" aria-current="step"/, '<span class="stage"').replace(/<button[^>]*id="nextStage"[\s\S]*?<\/button>/, "")

describe("one lifecycle bar on every board of the chain", () => {
  const bars = Object.fromEntries(Object.entries(PAGES).map(([stage, build]) => [stage, barOf(build())]))

  test("every lifecycle template draws the bar, with its own stage current", () => {
    for (const [stage, bar] of Object.entries(bars)) {
      expect(bar, stage).toContain('class="lifecycle"')
      expect(new RegExp(`<span class="stage current" aria-current="step" data-stage="${stage}">`).test(bar), stage).toBe(true)
    }
  })

  test("the eight stages in order, each with its English label, the same on every board", () => {
    for (const [stage, bar] of Object.entries(bars)) {
      expect([...bar.matchAll(/data-stage="([a-z-]+)">([^<]+)</g)].map((m) => [m[1], m[2]]), stage).toEqual(STAGES.map((id) => [id, STAGE_LABELS.find((s) => s.id === id)!.en]))
    }
    expect(STAGES).toEqual(["brainstorm", "requirements", "architecture", "interfaces", "project-management", "implementation", "proofs", "deployments"])
  })

  test("the bars are identical markup but for which stage is current", () => {
    // links differ only when a fixture names a sibling; these name none, so the crumbs must match exactly
    const shapes = new Set(Object.values(bars).map(neutral))
    expect(shapes.size).toBe(1)
  })

  // a label is a word on its own, never part of a name (buildProofs, ProofsError) or a path (proofs/Proofs.ts), and comments are prose
  const spellsALabel = (text: string) =>
    /Project Management|Gestion de projet|Implementation Plan|Plan d'implémentation|(?<![\w$./])(Proofs|Preuves)(?![\w$])/.test(text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""))

  test("the guard catches a spelled label and lets a name, a path or a comment pass", () => {
    for (const spelled of ['const next = "Next: Proofs"', "const fr = 'Preuves'", "const s = `Proofs`"]) expect(spellsALabel(spelled), spelled).toBe(true)
    for (const fine of ['import { buildProofs, ProofsError } from "./proofs/Proofs.ts"', "if (isProofsSource(text)) {}", "// compiles to the Proofs board", "/** the Proofs board */"]) expect(spellsALabel(fine), fine).toBe(false)
  })

  test("no template spells a stage's label or keeps the old issues stage", () => {
    const own = ["Board.ts", "BoardRuntime.js", "requirements/Requirements.ts", "requirements/requirements.js", "architecture/Architecture.ts", "architecture/architecture.js", "interfaces/Interfaces.ts", "interfaces/interfaces.js", "pr/PR.ts", "pr/pr.js", "issues/Issues.ts", "issues/issues.js", "issues/parse.ts"]
    for (const f of own) {
      const text = readFileSync(join(HERE, "..", f), "utf8")
      expect(spellsALabel(text), f).toBe(false)
      // the template is named issues, so only the stage's own spellings count: its key and its value
      expect(/lifecycle-issues|lifecycle:\s*issues/.test(text), f).toBe(false)
    }
  })
})

// The prototype board is the one template on the optional stage: its bar is the same markup with the Prototype crumb drawn between
// requirements and architecture, so it sits outside the eight-stage comparison above and is held to it here.
describe("the prototype board draws the same bar, with the optional stage", () => {
  mkdirSync(join(repo, "design"), { recursive: true })
  writeFileSync(join(repo, "design", "SKILL.md"), "---\nname: ds\ndesignsystem:\n  spec: 1\n  capabilities:\n    prototype-app: { routes: /app, mode: sketch }\n---\n")
  const html = buildPrototype("---\ntemplate: prototype\nlifecycle: prototype\napp: http://127.0.0.1:5173/\ndesignsystem: design/SKILL.md\n---\n# P\n", at("p"))
  const bar = barOf(html)

  test("it is on the prototype stage, with every stage of the V in order and its English label", () => {
    expect(new RegExp('<span class="stage current" aria-current="step" data-stage="prototype">Design</span>').test(bar)).toBe(true)
    expect([...bar.matchAll(/data-stage="([a-z-]+)">([^<]+)</g)].map((m) => [m[1], m[2]])).toEqual(FLOWS.v.map((id) => [id, STAGE_LABELS.find((s) => s.id === id)!.en]))
  })

  test("but for the Design crumb it is the markup every other board draws", () => {
    const without = neutral(bar).replace(/<span class="stage" data-stage="prototype">Design<\/span><span class="sep">›<\/span>/, "")
    expect(without).toBe(neutral(barOf(PAGES.brainstorm!())))
  })

  test("it carries the themed scrollbar rule like every other page", () => {
    expect(html.includes(SCROLLBAR_CSS)).toBe(true)
  })
})

describe("themed scrollbars on every page (pm#89)", () => {
  test("every template, the brainstorm and the meeting carry the one rule from the theme layer", () => {
    const pages: Record<string, string> = Object.fromEntries(Object.entries(PAGES).map(([k, b]) => [k, b()]))
    pages.meeting = buildMeeting("---\ntemplate: meeting\n---\n\n# M\n\n## Notes\n\n- one\n", { out: join(repo, ".local", "m.html"), source: "m.md" })
    for (const [name, html] of Object.entries(pages)) expect(html.includes(SCROLLBAR_CSS), name).toBe(true)
  })

  test("the rule takes its colours from the theme's tokens, never a literal colour", () => {
    expect(SCROLLBAR_CSS).toContain("scrollbar-color:")
    expect(SCROLLBAR_CSS).toContain("::-webkit-scrollbar-thumb:hover{background:var(--accent)}")
    expect(SCROLLBAR_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })
})

describe("the rail counts answers as progress on the requirements board (pm#90)", () => {
  async function runPage(html: string) {
    const { Window } = await import("happy-dom")
    const w = new Window({ url: "http://localhost/r.html?ephemeral" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
    for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
    return w
  }
  const SRC = (lang: string) => `---\ntemplate: requirements\n${lang}---\n# R\n\n## G\n\n\`\`\`board-requirements\n- id: R1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n\`\`\`\n\n\`\`\`board-questions\n- id: Q1\n  q: Which?\n  context: c\n  options: [a, b]\n\`\`\`\n`

  test("0/1 answered in warn, then 1/1 answered in ok once the question is picked", async () => {
    const w = await runPage(buildRequirements(SRC(""), at("rq")))
    const prog = () => w.document.getElementById("qProg")
    expect(prog().querySelector("b").textContent).toBe("0/1 answered")
    expect(prog().classList.contains("warn")).toBe(true)
    w.document.querySelector('.q .opts button[data-opt="0"]').click()
    expect(prog().querySelector("b").textContent).toBe("1/1 answered")
    expect(prog().classList.contains("ok") && !prog().classList.contains("warn")).toBe(true)
  })

  test("a lang: fr board says répondues", async () => {
    const w = await runPage(buildRequirements(SRC("lang: fr\n"), at("rqfr")))
    expect(w.document.querySelector("#qProg b").textContent).toBe("0/1 répondues")
    // the whole rail speaks French, not only the counter (pm#115)
    const labels = [...w.document.querySelectorAll("#stats .row span")].map((s: any) => s.textContent)
    expect(labels).toEqual(expect.arrayContaining(["fonctionnelles", "non fonctionnelles", "lignes touchées", "non couvertes"]))
    expect(labels).not.toContain("rows you touched")
  })
})

describe("the board title goes back to the top (pm#97)", () => {
  async function runPage(html: string, reduce: boolean) {
    const { Window } = await import("happy-dom")
    const w = new Window({ url: "http://localhost/p.html?ephemeral#somewhere" }) as any
    w.matchMedia = (q: string) => ({ matches: reduce && /reduce/.test(q), addEventListener() {}, removeEventListener() {} })
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
    for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
    return w
  }
  const meeting = () => buildMeeting("---\ntemplate: meeting\n---\n\n# M\n\n## Notes\n\n- one\n", { out: join(repo, ".local", "m2.html"), source: "m.md" })

  test("every page I own has the title as a focusable button marked data-top, and the brainstorm loads the helper", () => {
    const pages: Record<string, string> = { brainstorm: PAGES.brainstorm!(), requirements: PAGES.requirements!(), architecture: PAGES.architecture!(), meeting: meeting() }
    for (const [name, html] of Object.entries(pages)) {
      expect(/<nav class="bar">[\s\S]*?<button type="button" class="name" data-top/.test(html), name).toBe(true)
      expect(html.includes("function toTop()"), name).toBe(true)
    }
  })

  for (const [name, build] of [["requirements", () => PAGES.requirements!()], ["meeting", meeting]] as const) {
    test(`${name}: a click glides every scrolled pane to the top and clears the hash; reduced motion jumps`, async () => {
      for (const reduce of [false, true]) {
        const w = await runPage(build(), reduce)
        const calls: { el: string; behavior: string }[] = []
        const pane = w.document.createElement("div"); pane.id = "pane"; w.document.body.appendChild(pane)
        Object.defineProperty(pane, "scrollTop", { get: () => 300, configurable: true })
        for (const el of [w.document.documentElement, pane]) el.scrollTo = (o: { top: number; behavior: string }) => calls.push({ el: el.id || "page", behavior: o.behavior })
        w.document.querySelector("[data-top]").click()
        expect(calls.map((c) => c.el).sort(), name).toEqual(["page", "pane"])
        expect(calls.every((c) => c.behavior === (reduce ? "auto" : "smooth")), name).toBe(true)
        expect(w.location.hash).toBe("")
      }
    })
  }
})

// The design board is the board of the prototype stage: its bar is the prototype board's, Design current.
describe("the design board draws the prototype board's bar", () => {
  const src = "---\ntemplate: design\n---\n# D\n\n## Today\n\nx\n\n## The design\n\nx\n\n## The slices\n\nx\n\n## What awaits you\n\nx\n\n## Already settled\n\n"
  const html = buildBoard(designBoard(parseBoard(src), { out: at("d").out, answers: [] }), { ...at("d"), noDiagrams: true, noSketch: true })
  const proto = buildPrototype("---\ntemplate: prototype\nlifecycle: prototype\napp: http://127.0.0.1:5173/\ndesignsystem: design/SKILL.md\n---\n# P\n", at("p"))

  test("with no lifecycle key, it is on the prototype stage, shown as Design", () => {
    expect(barOf(html)).toContain('<span class="stage current" aria-current="step" data-stage="prototype">Design</span>')
  })

  test("and its bar is the markup the prototype board draws", () => {
    expect(barOf(html)).toBe(barOf(proto))
  })
})
