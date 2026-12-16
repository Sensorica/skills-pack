import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BoardError } from "../Board.ts"
import { ArchitectureError, buildArchitecture, buildArchitectureWith, isArchitectureSource, parseArchitecture } from "./Architecture.ts"
import { componentDiagram, containerDiagram, contextDiagram, diagramsOf } from "./diagrams.ts"
import { drawMaps } from "./maps.ts"
import { drawnCounts, survivingMermaidColours } from "../shared/mermaidColours.ts"

const FIXTURE = readFileSync(join(import.meta.dir, "fixtures/sample.md"), "utf8")
const src = (components: string, relations = "") => `---\ntemplate: architecture\n---\n# T\n\n## C\n\n\`\`\`board-components\n${components}\n\`\`\`\n${relations ? `\n\`\`\`board-relations\n${relations}\n\`\`\`\n` : ""}`
const SYS = "- id: app\n  name: App\n  level: system\n  kind: service"

describe("parse", () => {
  test("reads components, relations and the blocks of later slices from the fixture", () => {
    const d = parseArchitecture(FIXTURE)
    expect(d.title).toBe("Architecture: a *sample* service")
    expect(d.components.map((c) => [c.id, c.level, c.parent ?? ""])).toEqual([["user", "system", ""], ["app", "system", ""], ["web", "container", "app"], ["db", "container", "app"], ["guard", "component", "web"]])
    expect(d.relations).toHaveLength(3)
    expect(d.adrs.map((a) => [a.id, a.options.length, a.lean])).toEqual([["AD1", 2, 1]])
    expect(isArchitectureSource(FIXTURE)).toBe(true)
  })

  const refuses: [string, string, string, RegExp][] = [
    ["an unknown field", SYS + "\n  owner: me", "", /unknown field `owner`/],
    ["a level outside the three", "- id: app\n  name: App\n  level: cluster\n  kind: service", "", /level must be one of system, container, component/],
    ["a kind outside the six", "- id: app\n  name: App\n  level: system\n  kind: robot", "", /kind must be one of/],
    ["an id Mermaid cannot take", "- id: my-app\n  name: App\n  level: system\n  kind: service", "", /an id is a letter then letters, digits or _/],
    ["an id Mermaid reserves", "- id: end\n  name: App\n  level: system\n  kind: service", "", /reserved by Mermaid/],
    ["an id used twice", SYS + "\n" + SYS, "", /app is used twice/],
    ["a container with no parent", SYS + "\n- id: web\n  name: Web\n  level: container\n  kind: service", "", /web: a container names its parent/],
    ["a parent the page does not have", SYS + "\n- id: web\n  name: Web\n  level: container\n  parent: nope\n  kind: service", "", /parent nope is not a component on this page/],
    ["a parent at the wrong level", SYS + "\n- id: web\n  name: Web\n  level: container\n  parent: app\n  kind: service\n- id: g\n  name: G\n  level: component\n  parent: app\n  kind: module", "", /a component's parent is a container, and app is a system/],
    ["a relation to a component the page does not have", SYS, "- from: app\n  to: ghost", /ghost is not a component on this page/],
    ["a code ref outside the repository", SYS + '\n  code: ["../etc/passwd:1"]', "", /must be a path inside the repository/],
  ]
  for (const [what, comps, rels, why] of refuses) test(`refuses ${what}, naming the block and line`, () => {
    expect(() => parseArchitecture(src(comps, rels))).toThrow(ArchitectureError)
    expect(() => parseArchitecture(src(comps, rels))).toThrow(/board-(components|relations) at line \d+/)
    expect(() => parseArchitecture(src(comps, rels))).toThrow(why)
  })

  test("a value cut by an unquoted ' #' is refused through Board.ts's YAML guard, which says to quote it", () => {
    expect(() => parseArchitecture(src(SYS + "\n  does: fixed in PR #197"))).toThrow(BoardError)
    expect(() => parseArchitecture(src(SYS + "\n  does: fixed in PR #197"))).toThrow(/quote this value/)
  })

  test("a decision touching a component the page does not have fails the build (pm#86)", () => {
    expect(() => parseArchitecture(FIXTURE.replace("touches: [db]", "touches: [ghost]"))).toThrow(/board-adrs at line \d+.*AD1: touches ghost, which is not a component on this page/)
  })

  test("an annexe item without the test that executes it, or with one outside the repository, fails the build (pm#86)", () => {
    const ax = (item: string) => FIXTURE + "\n```board-annexe\n" + item + "\n```\n"
    expect(() => parseArchitecture(ax("- id: Schema\n  does: x"))).toThrow(/board-annexe at line \d+.*Schema: test is required/)
    expect(() => parseArchitecture(ax("- id: Schema\n  test: ../x.test.ts"))).toThrow(/Schema: test \.\.\/x\.test\.ts must be a repo-relative path/)
    expect(parseArchitecture(ax("- id: Schema\n  test: t/x.test.ts")).later.annexe).toHaveLength(1)
  })

  test("Board.ts reports a bad lifecycle as one Board: line, not a stack (pm#86)", () => {
    const { spawnSync } = require("node:child_process") as typeof import("node:child_process")
    const { mkdtempSync, writeFileSync } = require("node:fs") as typeof import("node:fs")
    const f = join(mkdtempSync(join(tmpdir(), "arch-lc-")), "a.md")
    writeFileSync(f, FIXTURE.replace("requirements: requirements.md\n", "").replace("template: architecture", "template: architecture\nlifecycle: deploy"))
    const r = spawnSync("bun", [join(import.meta.dir, "../Board.ts"), f, "--no-diagrams"], { encoding: "utf8" })
    expect(r.status).toBe(1)
    expect(r.stderr.trim()).toMatch(/^Board: lifecycle must be one of/)
  })

  test("the brainstorm and requirements blocks are refused: a box is a component", () => {
    expect(() => parseArchitecture("---\ntemplate: architecture\n---\n# T\n\n```board-stickies\n- x\n```\n")).toThrow(/not used on an architecture page/)
  })
})

describe("the diagrams are generated from the blocks", () => {
  const d = parseArchitecture(FIXTURE)

  test("context: one node per system, node ids are component ids, relations lifted to their systems", () => {
    const c = contextDiagram(d)
    expect(c.nodes).toEqual(["user", "app"])
    expect(c.edges).toEqual([["user", "app"]])
    // C4: the name in bold, one line of what it does, the kind as a class the page colours
    expect(c.source).toMatch(/^\s*user\(\["<b>User<\/b><br\/><span class='c4d'>Uses the app<\/span>"\]\):::k_person$/m)
    // a relation says what it does, then [how]
    expect(c.source).toMatch(/^\s*user -->\|"browses \[HTTPS\]"\| app$/m)
    expect(c.drill).toEqual({ app: "containers-app" })
    expect(c.kinds.sort()).toEqual(["person", "service"])
  })

  test("containers: a system's containers inside its boundary, components lifted to their container, outsiders as their system", () => {
    const c = containerDiagram(d, "app")!
    expect(c.nodes.sort()).toEqual(["db", "user", "web"])
    // guard → db is web → db once lifted, drawn once with both words
    expect(c.edges).toEqual([["user", "web"], ["web", "db"]])
    expect(c.source).toContain('-->|"reads · checks"|')
    expect(c.source).toMatch(/subgraph b_app\["The app"\]/)
    expect(c.source).toMatch(/web\["<b>Web server<\/b><br\/><span class='c4t'>\[SvelteKit\]<\/span><br\/><span class='c4d'>Serves every request<\/span>"\]:::k_service/)
    expect(c.drill).toEqual({ web: "components-web" })
    expect(c.boundary).toBe(true)
  })

  // a neighbour drawn outside a boundary is the real box, so it opens what the box holds, not nothing
  const NEIGHBOURS = src(
    [
      SYS,
      "- id: ext\n  name: Partner\n  level: system\n  kind: external",
      "- id: partnerapi\n  name: Partner API\n  level: container\n  parent: ext\n  kind: service",
      "- id: pcore\n  name: Partner core\n  level: component\n  parent: partnerapi\n  kind: module",
      "- id: web\n  name: Web\n  level: container\n  parent: app\n  kind: service",
      "- id: relationlib\n  name: relationlib\n  level: container\n  parent: app\n  kind: module",
      "- id: guard\n  name: Guard\n  level: component\n  parent: web\n  kind: module",
      "- id: rl1\n  name: Relation store\n  level: component\n  parent: relationlib\n  kind: module",
      "- id: plain\n  name: Plain\n  level: container\n  parent: app\n  kind: store",
    ].join("\n"),
    "- from: guard\n  to: relationlib\n  says: calls\n- from: guard\n  to: plain\n  says: reads\n- from: web\n  to: partnerapi\n  says: sends",
  )

  test("components: a container drawn outside the boundary opens its own components, one with none stays plain", () => {
    const n = parseArchitecture(NEIGHBOURS)
    const c = componentDiagram(n, "web")!
    expect(c.nodes).toContain("relationlib")
    expect(c.drill).toEqual({ relationlib: "components-relationlib" })
    expect(diagramsOf(n).map((x) => x.id)).toContain("components-relationlib")
    expect(componentDiagram(n, "relationlib")!.nodes).toContain("rl1")
  })

  test("containers: a system drawn outside the boundary opens its containers", () => {
    const n = parseArchitecture(NEIGHBOURS)
    const c = containerDiagram(n, "app")!
    expect(c.nodes).toContain("ext")
    expect(c.drill.ext).toBe("containers-ext")
    expect(c.drill.web).toBe("components-web")
    expect(diagramsOf(n).map((x) => x.id)).toContain("containers-ext")
  })

  test("a component that reads its own container does not make that container open the diagram you are on", () => {
    const n = parseArchitecture(src([SYS, "- id: web\n  name: Web\n  level: container\n  parent: app\n  kind: service", "- id: guard\n  name: Guard\n  level: component\n  parent: web\n  kind: module"].join("\n"), "- from: guard\n  to: web\n  says: reads config"))
    const c = componentDiagram(n, "web")!
    expect(c.nodes).toContain("web")
    expect(c.drill).toEqual({})
  })

  test("every drill target is a diagram that exists, and going back lands on the structural parent, not on the neighbour that linked to it", () => {
    const n = parseArchitecture(NEIGHBOURS)
    const ids = new Set(diagramsOf(n).map((x) => x.id))
    for (const x of diagramsOf(n)) for (const t of Object.values(x.drill)) expect(ids.has(t)).toBe(true)
    // each level's slot data rides on its one drawing in the level store, which every map's slots are made from
    const html = drawMaps(n, true).store
    expect(html).toMatch(/data-lvl="components-relationlib"[^>]*data-parent="containers-app"/)
    expect(html).toMatch(/data-lvl="containers-ext"[^>]*data-parent="context"/)
  })

  test("every relation is drawn on some diagram, and every component is either drawn or held by one that is", () => {
    const all = diagramsOf(d)
    const drawn = new Set(all.flatMap((x) => x.nodes))
    for (const c of d.components) expect(drawn.has(c.id) || drawn.has(c.parent!)).toBe(true)
    expect(all.map((x) => x.id)).toEqual(["context", "containers-app", "components-web"])
  })

  test("a name cannot break the Mermaid source", () => {
    const x = parseArchitecture(src('- id: app\n  name: \'A "quoted" <b>name</b>\'\n  level: system\n  kind: service'))
    expect(contextDiagram(x).source).toContain('app["<b>A #quot;quoted#quot; #lt;b#gt;name#lt;/b#gt;</b>"]')
  })
})

// The page in a DOM with its inline scripts run, and a stand-in SVG per diagram that carries the node ids
// Mermaid gives (`…-flowchart-<id>-<n>`), so the click is tested without the renderer.
// The second argument is either a hook run on the window before the page loads, or { url, pre } when the page
// needs its own address too (the comment tests key their storage by it).
type PageOpts = { url?: string; pre?: (w: any) => void }
async function runPage(html: string, extra: PageOpts | ((w: any) => void) = {}) {
  const o: PageOpts = typeof extra === "function" ? { pre: extra } : extra
  const { Window } = await import("happy-dom")
  const w = new Window({ url: o.url ?? "http://localhost/page.html?ephemeral" }) as any
  o.pre?.(w)
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  // a map's levels are drawn once, in the level store's templates (maps.ts levelStore), and copied into a map's slot
  // when it shows them: the stand-in goes where the drawing is, the page's prose figures and every stored level
  const stored = [...w.document.querySelectorAll("template.lvlsrc")].flatMap((t: any) => [...t.content.querySelectorAll(".fig pre.m-src")])
  for (const pre of [...w.document.querySelectorAll(".fig pre.m-src"), ...stored]) {
    const ids = [...pre.textContent.matchAll(/^\s+([A-Za-z][A-Za-z0-9_]*)[\[(]/gm)].map((m: any) => m[1])
    // Board.ts draws a figure light and dark, or leaves it as source: never one theme copy alone, which the runtime
    // would put to sleep on a page of the other theme, taking the stand-in out of the page with it; and under the
    // ids Board.ts gives them, bsvg-<figure>-<theme>-, which a level copied into a slot rewrites
    const n = pre.closest(".fig")?.dataset.fig ?? "1"
    const svg = (t: string) => `<svg>${ids.map((id: string, i: number) => `<g id="bsvg-${n}-${t}-flowchart-${id}-${i}"><rect></rect></g>`).join("")}</svg>`
    pre.outerHTML = `<div class="m-light">${svg("default")}</div><div class="m-dark">${svg("dark")}</div>`
  }
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}

describe("a click on a box opens its spec beside the map", () => {
  const page = () => runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "arch.html"), source: "arch.md", noDiagrams: true }))

  test("speaks the Live contract and shows no error", async () => {
    const w = await page()
    expect(!!w.document.querySelector(".bar #copyAll") && !!w.document.getElementById("saved")).toBe(true)
    expect(typeof w.brainstormAnswers).toBe("function")
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
  })

  test("a click on a box opens that component's spec, marks the box, and never opens the viewer", async () => {
    const w = await page()
    // the viewer opens on a click that reaches its figure; the box click must stop before it does
    let reached = 0
    w.document.querySelector('g[id$="-flowchart-web-1"]').closest(".fig").addEventListener("click", () => reached++)
    w.document.querySelector('g[id$="-flowchart-web-1"] rect').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.getElementById("panel").hidden).toBe(false)
    expect(w.document.querySelector("#panel h3").textContent).toContain("Web server")
    expect(w.document.querySelector('g[id$="-flowchart-web-1"]').classList.contains("sel")).toBe(true)
    expect(w.document.body.classList.contains("dv-open")).toBe(false)
    expect(reached).toBe(0)
    const dd = w.document.getElementById("panel").textContent
    expect(dd).toContain("R1")
    expect(dd).toContain("Guard")
  })

  test("a link in the panel opens the other component; Escape closes the panel and clears the mark", async () => {
    const w = await page()
    w.document.querySelector('g[id$="-flowchart-web-1"]').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    w.document.querySelector('#panel [data-open="guard"]').click()
    expect(w.document.querySelector("#panel h3").textContent).toContain("Guard")
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(w.document.getElementById("panel").hidden).toBe(true)
    expect(w.document.querySelectorAll("g.sel")).toHaveLength(0)
  })

  test("a decision card takes a pick and a note, and only those leave with the answers", async () => {
    const w = await page()
    expect(w.brainstormAnswers()).toBe("")
    w.document.querySelector('#AD1 .opts button[data-opt="0"]').click()
    const note = w.document.querySelector("#AD1 textarea.note")
    note.value = "a managed store, not a file"
    note.dispatchEvent(new w.Event("input", { bubbles: true }))
    const a = w.brainstormAnswers()
    expect(a).toContain("- **AD1** Pick a store\n  pick: Postgres (my lean was SQLite)\n  note: a managed store, not a file")
    // the same option again clears the pick, the note stays
    w.document.querySelector('#AD1 .opts button[data-opt="0"]').click()
    expect(w.brainstormAnswers()).not.toContain("pick:")
  })

  test("a component link anywhere on the page opens its Specification section in the panel", async () => {
    const w = await page()
    expect(w.document.querySelectorAll(".spec")).toHaveLength(5)
    w.document.querySelector('#AD1 [data-open="db"]').click()
    expect(w.document.querySelector("#panel h3").textContent).toContain("Database")
  })

  test("the answers carry Anything else", async () => {
    const w = await page()
    const box = w.document.getElementById("comment")
    box.value = "the store needs a backup story"
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    expect(w.brainstormAnswers()).toContain("## Anything else\n\nthe store needs a backup story")
  })
})

describe("traceability against the requirements source", () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs") as typeof import("node:fs")
  const { execFileSync } = require("node:child_process") as typeof import("node:child_process")
  const repo = () => {
    const d = mkdtempSync(join(tmpdir(), "arch-repo-"))
    execFileSync("git", ["init", "-q", d])
    mkdirSync(join(d, "docs"))
    writeFileSync(join(d, "requirements.md"), "---\ntemplate: requirements\n---\n# R\n\n## G\n\n```board-requirements\n- id: R1\n  statement: s1\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n  status: accepted\n- id: R2\n  statement: s2\n  falsifier: f\n  source: x\n  priority: should\n  kind: functional\n- id: R3\n  statement: s3\n  falsifier: f\n  source: x\n  priority: could\n  kind: functional\n  status: rejected\n- id: R4\n  statement: s4\n  falsifier: f\n  source: x\n  priority: could\n  kind: functional\n  status: accepted\n```\n")
    return d
  }
  const build = (d: string, src: string) => { writeFileSync(join(d, "docs", "a.md"), src); return buildArchitecture(src, { out: join(d, "docs", "a.html"), source: "a.md", sourcePath: join(d, "docs", "a.md"), noDiagrams: true }) }

  test("each requirement not rejected is a row; one nothing carries is tinted and counted; a proposed one says so", async () => {
    const d = repo()
    const html = build(d, FIXTURE)
    const w = await runPage(html)
    const rows = [...w.document.querySelectorAll("table.matrix tbody tr")].map((tr: any) => [tr.dataset.req, tr.classList.contains("gap")])
    expect(rows).toEqual([["R1", false], ["R2", false], ["R4", true]])
    expect(w.document.querySelector('tr[data-req="R2"] .rst').textContent).toBe("proposed")
    expect(w.document.querySelector(".rail nav").textContent).toContain("1 gap")
  })

  test("a carried requirement is spelled out: words, kind, priority, status, then the board link or else the falsifier (pm#64)", async () => {
    const d = repo()
    const plain = await runPage(build(d, FIXTURE))
    const li = plain.document.querySelector("#c-web .rq")
    expect(li.querySelector(".rid").textContent).toBe("R1")
    expect(li.textContent).toContain("s1")
    expect(li.querySelector(".kind").textContent).toBe("functional")
    expect(li.querySelector(".pri").textContent).toBe("Must")
    expect(li.querySelector(".rst").textContent).toBe("accepted")
    expect(li.querySelector(".rqf").textContent).toContain("Falsifier: f")
    expect(li.querySelector("a.toreq")).toBeNull()
    const linked = await runPage(build(d, FIXTURE.replace("requirements: requirements.md", "requirements: requirements.md\nrequirements-board: http://127.0.0.1:4392/r.html")))
    expect(linked.document.querySelector("#c-web .rq a.toreq").getAttribute("href")).toBe("http://127.0.0.1:4392/r.html#R1")
    expect(linked.document.querySelector("#c-web .rq .rqf")).toBeNull()
    // the decision card spells out what it carries the same way
    expect(linked.document.querySelector("#AD1 .carries .rq .rid").textContent).toBe("R2")
  })

  test("an interface sits in its component's spec: highlighted signature, contract, what it satisfies spelled out", async () => {
    const w = await runPage(build(repo(), FIXTURE))
    const i = w.document.querySelector('#c-web .iface[data-iface="I1"]')
    expect(i.querySelector(".ilang").textContent).toBe("typescript")
    expect(i.querySelector("pre.isig").textContent).toContain("serve(req: Request): Response")
    expect(i.querySelector("pre.isig span[class]") !== null).toBe(true)
    expect(i.querySelector(".icontract").textContent).toContain("Answers every request.")
    expect(i.querySelector(".carries .rq .rid").textContent).toBe("R1")
  })

  test("an interface on a component the page does not have, or in an unknown language, fails the build", () => {
    expect(() => parseArchitecture(FIXTURE.replace("component: web", "component: ghost"))).toThrow(/I1: component ghost is not a component on this page/)
    expect(() => parseArchitecture(FIXTURE.replace("lang: typescript", "lang: cobol"))).toThrow(/I1: lang must be one of/)
  })

  test("a satisfies naming a requirement the source does not have fails the build", () => {
    const d = repo()
    expect(() => build(d, FIXTURE.replace("satisfies: [R1, R2]", "satisfies: [R1, R9]"))).toThrow(/web: satisfies R9, which is not in requirements.md/)
  })

  test("the requirements path stays inside the repository", () => {
    const d = repo()
    expect(() => build(d, FIXTURE.replace("requirements: requirements.md", "requirements: ../outside.md"))).toThrow(/repo-relative .md path with no \.\./)
  })

  test("a requirements file that is a symlink out of the repository is refused (pm#86)", () => {
    const { symlinkSync } = require("node:fs") as typeof import("node:fs")
    const d = repo(), outside = mkdtempSync(join(tmpdir(), "arch-out-"))
    writeFileSync(join(outside, "secret.md"), "---\ntemplate: requirements\n---\n# S\n")
    symlinkSync(join(outside, "secret.md"), join(d, "linked.md"))
    expect(() => build(d, FIXTURE.replace("requirements: requirements.md", "requirements: linked.md"))).toThrow(/linked.md resolves outside the repository/)
  })

  test("a public build reads no requirements file at all, so no path in the source can reach the disk (pm#86)", () => {
    const d = repo()
    const src = FIXTURE.replace("requirements: requirements.md", "requirements: missing.md")
    expect(() => build(d, src)).toThrow(/missing.md is not a file/)
    writeFileSync(join(d, "docs", "a.md"), src)
    const html = buildArchitecture(src, { out: join(d, "docs", "a.html"), source: "a.md", sourcePath: join(d, "docs", "a.md"), noDiagrams: true, public: true })
    expect(html).toContain("No requirements source to trace against on a public build")
  })

  test("the executable annexe: an item is pending until the test it names exists, then live; unchecked on a public build (pm#86)", async () => {
    const d = repo()
    const src = FIXTURE + "\n## Annexe\n\n```board-annexe\n- id: Schema\n  does: the manifest schema\n  test: tests/schema.test.ts\n```\n"
    const state = (html: string) => /<li class="ax ax-(\w+)" data-annexe="Schema">/.exec(html)?.[1]
    expect(state(build(d, src))).toBe("pending")
    mkdirSync(join(d, "tests")); writeFileSync(join(d, "tests", "schema.test.ts"), "test('other', () => {})\n")
    // the file exists but never names the item: still pending
    expect(state(build(d, src))).toBe("pending")
    writeFileSync(join(d, "tests", "schema.test.ts"), "test('Schema parses the manifest', () => {})\n")
    expect(state(build(d, src))).toBe("live")
    expect(state(buildArchitecture(src, { out: join(d, "docs", "a.html"), source: "a.md", sourcePath: join(d, "docs", "a.md"), noDiagrams: true, public: true }))).toBe("unchecked")
  })
})

describe("each diagram sits where it explains, and traceability is its own tab (pm#62, pm#63)", () => {
  const page = () => runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "arch2.html"), source: "arch.md", noDiagrams: true }))

  test("context opens the page, containers open the Specification, a container's components open its own section", async () => {
    const w = await page()
    expect(w.document.querySelector("#context [data-diagram]").dataset.diagram).toBe("context")
    expect(w.document.querySelector("#specification > section.map").dataset.diagram).toBe("containers-app")
    expect(w.document.querySelector("#c-web [data-diagram]").dataset.diagram).toBe("components-web")
    expect(w.document.querySelector("#map")).toBeNull()
  })

  test("a components diagram draws only what touches a component inside the container", () => {
    const { componentDiagram } = require("./diagrams.ts")
    const d = componentDiagram(parseArchitecture(FIXTURE), "web")
    expect(d.edges).toEqual([["guard", "db"]])
    expect(d.nodes.sort()).toEqual(["db", "guard"])
  })

  test("Traceability is a second tab: the buttons, the rail link and g switch to it, t switches back", async () => {
    const w = await page()
    expect(w.document.getElementById("trace").hidden).toBe(true)
    w.document.querySelector('.views [data-view="trace"]').click()
    expect(w.document.getElementById("trace").hidden).toBe(false)
    expect(w.document.getElementById("arch").hidden).toBe(true)
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "t", bubbles: true }))
    expect(w.document.getElementById("arch").hidden).toBe(false)
    w.document.querySelector('.rail [data-view-link="trace"]').click()
    expect(w.document.getElementById("trace").hidden).toBe(false)
  })

  test("⊙ on a decision rings its components on every diagram; the rail counts decided, warn then ok (pm#90)", async () => {
    const w = await page()
    w.document.querySelector("#AD1 [data-ring]").click()
    const ringed = [...w.document.querySelectorAll("svg g.sel")].map((g: any) => /-flowchart-(\w+)-\d+$/.exec(g.id)![1])
    expect(ringed.length > 0 && ringed.every((id: string) => id === "db")).toBe(true)
    const prog = w.document.getElementById("adrProg")
    expect(prog.textContent).toBe("0/1 decided")
    expect(prog.classList.contains("warn")).toBe(true)
    w.document.querySelector('#AD1 .opts button[data-opt="1"]').click()
    expect(prog.textContent).toBe("1/1 decided")
    expect(prog.classList.contains("ok") && !prog.classList.contains("warn")).toBe(true)
  })

  test("the counter speaks the board's language, and a source decision counts as decided (pm#90)", () => {
    const fr = buildArchitecture(FIXTURE.replace("template: architecture", "template: architecture\nlang: fr"), { out: join(tmpdir(), "fr.html"), source: "a.md", noDiagrams: true, public: true })
    expect(fr).toContain('<span id="decN">0</span>/1 tranchées</b>')
    const picked = buildArchitecture(FIXTURE.replace("touches: [db]", "touches: [db]\n  picked: 0"), { out: join(tmpdir(), "p.html"), source: "a.md", noDiagrams: true, public: true })
    expect(picked).toContain('<b class="prog ok" id="adrProg"><span id="decN">1</span>/1 decided</b>')
  })
})

// pm#71 and pm#72: diagrams that stay readable and a map that can be walked in place
describe("each diagram is a navigable C4 map", () => {
  const page = () => runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "nav.html"), source: "arch.md", noDiagrams: true }))
  const map = (w: any) => w.document.getElementById("map-context")
  const shown = (w: any) => [...map(w).querySelectorAll(".lvl")].filter((l: any) => !l.hidden).map((l: any) => l.dataset.lvl)

  test("a box that holds a deeper level carries a badge; its badge or a double-click swaps that level in, with a breadcrumb", async () => {
    const w = await page()
    expect(shown(w)).toEqual(["context"])
    expect(map(w).querySelectorAll('.lvl[data-lvl="context"] .drillb[data-drill="app"]').length > 0).toBe(true)
    map(w).querySelector('.lvl[data-lvl="context"] g[id$="-flowchart-app-1"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }))
    expect(shown(w)).toEqual(["containers-app"])
    expect(map(w).querySelector(".crumbs").textContent.replace(/\s*›\s*/g, " › ").trim()).toBe("Context › Containers of The app")
    expect(w.location.hash).toBe("#map-context/containers-app")
    map(w).querySelector('.lvl[data-lvl="containers-app"] .drillb[data-drill="web"]').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(shown(w)).toEqual(["components-web"])
    // Back to a page with no level in its hash returns the map to the level it starts on
    w.history.replaceState(null, "", "#")
    w.dispatchEvent(new w.PopStateEvent("popstate"))
    expect(shown(w)).toEqual(["context"])
  })

  test("the breadcrumb and Backspace walk back up; a single click on a box still opens its spec", async () => {
    const w = await page()
    map(w).querySelector('g[id$="-flowchart-app-1"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }))
    map(w).querySelector('.lvl[data-lvl="containers-app"] .fig').dispatchEvent(new w.KeyboardEvent("keydown", { key: "Backspace", bubbles: true }))
    expect(shown(w)).toEqual(["context"])
    map(w).querySelector('g[id$="-flowchart-app-1"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }))
    map(w).querySelector('.crumbs [data-go="context"]').click()
    expect(shown(w)).toEqual(["context"])
    map(w).querySelector('g[id$="-flowchart-app-1"] rect').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.querySelector("#panel h3").textContent).toContain("The app")
  })

  test("+, − and fit zoom the figure in place, and the keys do the same", async () => {
    const w = await page()
    const fig = map(w).querySelector('.lvl[data-lvl="context"] .fig')
    const z = () => Number(fig.style.getPropertyValue("--z") || 1)
    map(w).querySelector('[data-z="in"]').click()
    expect(z()).toBeGreaterThan(1)
    map(w).querySelector('[data-z="out"]').click(); map(w).querySelector('[data-z="out"]').click()
    expect(z()).toBeLessThan(1)
    fig.dispatchEvent(new w.KeyboardEvent("keydown", { key: "+", bubbles: true }))
    expect(z()).toBeCloseTo(1, 5)
  })

  test("a legend under each level names the shapes it draws", async () => {
    const w = await page()
    const lg = [...map(w).querySelectorAll('.lvl[data-lvl="context"] .legend .lg:not(.hint)')].map((x: any) => x.textContent.trim())
    expect(lg).toEqual(["Person", "Service"])
    // a level's slot is filled from the level store when the map first shows it (maps.js fill): walk to it to read it
    map(w).querySelector('g[id$="-flowchart-app-1"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }))
    expect(map(w).querySelector('.lvl[data-lvl="containers-app"] .legend').textContent).toContain("Boundary")
  })
})

describe("the C4 colours travel inside each SVG (pm#77)", () => {
  test("Mermaid's own cluster fill is gone and the kind rules sit in the SVG's style, keyed to its id", () => {
    const html = buildArchitecture(FIXTURE, { out: join(tmpdir(), "c4.html"), source: "arch.md" })
    const svgs = [...html.matchAll(/<svg id="([^"]+)"[\s\S]*?<\/svg>/g)]
    expect(svgs.length > 0).toBe(true)
    for (const [svg, id] of svgs) {
      expect(svg).not.toMatch(/\.cluster rect\{fill:hsl/)
      expect(svg).toContain(`#${id} .k_person :is(path,rect,circle,polygon,ellipse){fill:color-mix(in srgb,var(--accent) 48%`)
      expect(svg).toContain(`#${id} .cluster rect{fill:transparent!important`)
      // a ringed box is outlined thick, and that rule comes after every kind's own outline
      expect(svg.indexOf(`#${id} g.sel :is(`)).toBeGreaterThan(svg.indexOf(`#${id} .k_external :is(`))
      // and never on the ▸ badge a box carries, which keeps its own outline
      expect(svg).toContain(`#${id} g.sel :is(path,rect,circle,polygon,ellipse):not(.drillb *){`)
    }
  }, 60000)
})

// Reported by the user on 2026-11-16: a highlighted box showed a square frame. The glow of a
// ringed box was a CSS drop-shadow() on its <g>, and the browser clips a CSS filter on an SVG element to a box a few
// pixels wider than the element, so the halo ended in a rectangle. An SVG filter states its own region.
describe("a ringed box glows without a clipped frame", () => {
  const svgs = () => [...buildArchitecture(FIXTURE, { out: join(tmpdir(), "glow.html"), source: "arch.md" }).matchAll(/<svg id="([^"]+)"[\s\S]*?<\/svg>/g)]

  test("each SVG defines its own glow filter, with a region wider than the glow on every side, and a ringed box uses it", () => {
    const all = svgs()
    expect(all.length > 0).toBe(true)
    for (const [svg, id] of all) {
      const tag = new RegExp(`<filter id="${id}-glow"([^>]*)>`).exec(svg)
      expect(tag, `${id} has no glow filter`).not.toBeNull()
      const pct = (name: string) => parseFloat(new RegExp(`\\s${name}="(-?[\\d.]+)%"`).exec(tag![1]!)![1]!)
      expect(pct("x")).toBeLessThanOrEqual(-30)
      expect(pct("y")).toBeLessThanOrEqual(-60)
      expect(pct("width")).toBeGreaterThanOrEqual(160)
      expect(pct("height")).toBeGreaterThanOrEqual(220)
      expect(svg).toContain(`#${id} g.sel{filter:url(#${id}-glow)}`)
    }
  }, 60000)

  test("the pulse swaps to a wider filter of the same SVG, so its peak is not clipped either", () => {
    for (const [svg, id] of svgs()) {
      expect(svg).toContain(`<filter id="${id}-glowpeak"`)
      expect(svg).toContain(`@keyframes selpulse-${id}{50%{filter:url(#${id}-glowpeak)}}`)
      expect(svg).toContain(`#${id} g.sel{animation:selpulse-${id} 1.2s ease-out 2}`)
    }
  }, 60000)

  test("the page stylesheet no longer glows a ringed box with a CSS drop-shadow", () => {
    const css = readFileSync(join(import.meta.dir, "maps.css"), "utf8")
    expect(/g\.sel\s*\{[^}]*drop-shadow/.test(css), "a g.sel rule still holds a drop-shadow").toBe(false)
    expect(css.includes("@keyframes selpulse{"), "the global selpulse keyframes are still there").toBe(false)
    expect(/\.fig svg\{[^}]*overflow:visible/.test(css), "the drawing's SVG clips its own overflow, so a glow near its edge is cut by the viewBox").toBe(true)
  })
})

// pm#78, pm#79: the full-page view is the same map, not a copy of its picture
describe("⤢ opens the same map full page", () => {
  const page = () => runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "full.html"), source: "arch.md", noDiagrams: true }))
  const map = (w: any) => w.document.getElementById("map-context")
  const shown = (w: any) => [...map(w).querySelectorAll(".lvl")].filter((l: any) => !l.hidden).map((l: any) => l.dataset.lvl)
  const esc = (w: any) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))

  test("the map itself goes full page: no second SVG, drill-down and a box's spec work there", async () => {
    const w = await page()
    const svgs = w.document.querySelectorAll("svg").length
    map(w).querySelector("[data-zoomer]").click()
    expect(map(w).classList.contains("full")).toBe(true)
    expect(w.document.querySelectorAll("svg").length).toBe(svgs)
    expect(w.document.querySelector(".dv.on")).toBeNull()
    map(w).querySelector('g[id$="-flowchart-app-1"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }))
    expect(shown(w)).toEqual(["containers-app"])
    map(w).querySelector('.lvl[data-lvl="containers-app"] g[id*="-flowchart-web-"] rect').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.querySelector("#panel h3").textContent).toContain("Web server")
  })

  test("full page fills the screen: the map stretches to the height the head and legend leave", async () => {
    const w = await page()
    map(w).querySelector("[data-zoomer]").click()
    const lvl = map(w).querySelector(".lvl:not([hidden])")
    const fig = lvl.querySelector(".fig")
    const cs = (el: any) => w.getComputedStyle(el)
    expect(cs(map(w)).position).toBe("fixed")
    expect(cs(map(w)).display).toBe("flex")
    expect(cs(map(w)).flexDirection).toBe("column")
    for (const el of [lvl, fig.closest(".figwrap"), fig]) expect(cs(el).flexGrow).toBe("1")
    expect(cs(fig).maxHeight).toBe("none")
  })

  test("a drag on a map selects no text, in the figure or past it", async () => {
    const w = await page()
    const fig = map(w).querySelector(".lvl:not([hidden]) .fig")
    expect(w.getComputedStyle(fig).userSelect).toBe("none")
    fig.dispatchEvent(new w.PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
    expect(w.document.body.classList.contains("map-dragging")).toBe(true)
    expect(w.getComputedStyle(w.document.body).userSelect).toBe("none")
    w.dispatchEvent(new w.PointerEvent("pointerup", { bubbles: true }))
    expect(w.document.body.classList.contains("map-dragging")).toBe(false)
  })

  test("a cancelled drag or a lost focus also gives selection back", async () => {
    const w = await page()
    const fig = map(w).querySelector(".lvl:not([hidden]) .fig")
    for (const end of [() => w.dispatchEvent(new w.PointerEvent("pointercancel", { bubbles: true })), () => w.dispatchEvent(new w.Event("blur"))]) {
      fig.dispatchEvent(new w.PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
      expect(w.document.body.classList.contains("map-dragging")).toBe(true)
      end()
      expect(w.document.body.classList.contains("map-dragging")).toBe(false)
    }
  })

  test("Esc closes the panel first, then leaves full page", async () => {
    const w = await page()
    map(w).querySelector("[data-zoomer]").click()
    map(w).querySelector('g[id$="-flowchart-app-1"] rect').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.getElementById("panel").hidden).toBe(false)
    esc(w)
    expect(w.document.getElementById("panel").hidden).toBe(true)
    expect(map(w).classList.contains("full")).toBe(true)
    esc(w)
    expect(map(w).classList.contains("full")).toBe(false)
  })
})

// pm#82: fitting a wide map must never shrink its text below 14px (16px drawn × 0.875)
describe("a map opens readable", () => {
  test("it opens at the larger of its fit and the floor; a map that fits keeps its natural size", async () => {
    const w = await runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "floor.html"), source: "arch.md", noDiagrams: true }))
    const s = w.ArchMap.openScale
    expect(w.ArchMap.FLOOR).toBe(0.875)
    expect(s(800, 1231)).toBe(1)
    expect(s(1300, 1231)).toBeCloseTo(1231 / 1300, 5)
    expect(s(2335, 1231)).toBe(0.875)
  })

  test("a map wider than its column opens at the floor, centred on its system boundary (pm#82)", async () => {
    const w = await runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "centre.html"), source: "arch.md", noDiagrams: true }))
    const sec = w.document.querySelector('section[data-map][data-start^="containers"]')
    const f = sec.querySelector(".lvl:not([hidden]) .fig"), svg = f.querySelector("svg")
    // a 2335px drawing whose boundary spans x 1000 to 1600, in a 1231px column
    svg.setAttribute("width", "2335")
    svg.insertAdjacentHTML("afterbegin", '<g class="cluster"><rect x="1000" width="600"></rect></g>')
    Object.defineProperty(f, "clientWidth", { get: () => 1231 })
    svg.getBoundingClientRect = () => ({ width: 2335 * 0.875, height: 400, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0 })
    sec.querySelector("[data-zoomer]").click()
    expect(Number(f.style.getPropertyValue("--z"))).toBe(0.875)
    // centre 1300 at the column's middle 615.5: 615.5 - 1300 * 0.875 = -522, inside the drawing's span
    expect(parseFloat(f.style.getPropertyValue("--x"))).toBeCloseTo(-522, 5)
  })
})

describe("full page and the chat (pm#87, pm#88)", () => {
  // the architecture page served by Live: its own scripts, then the drawer's, with the server stubbed
  async function served() {
    const { inject } = await import("../Live.ts")
    const html = inject(buildArchitecture(FIXTURE, { out: join(tmpdir(), "live-arch.html"), source: "arch.md", noDiagrams: true }), "/d/a.html", "1")
    const { Window } = await import("happy-dom")
    const w = new Window({ url: "http://127.0.0.1/a.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    const fetch = (u: string) => Promise.resolve({ ok: true, json: () => Promise.resolve(u.startsWith("/live/listeners") ? { listeners: [], staleMs: 8000 } : u.startsWith("/live/replies") ? [] : { at: "" }), text: () => Promise.resolve("1") })
    const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS", "fetch", "setInterval"]
    for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x }, fetch, () => 0)
    await Bun.sleep(0)
    return w
  }
  const z = (w: any, el: any) => Number(w.getComputedStyle(el).zIndex)
  const key = (w: any, k: string, o: Record<string, boolean> = {}) => w.document.body.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }))

  test("Ctrl+K opens the drawer over a full-page map and its panel, and Esc closes the drawer, then the panel, then full page", async () => {
    const w = await served(), d = w.document
    const sec = d.querySelector('section[data-map][data-start^="containers"]')
    sec.querySelector("[data-zoomer]").click()
    d.querySelector('a[data-open="web"]').click()
    expect(sec.classList.contains("full")).toBe(true)
    expect(d.getElementById("panel").hidden).toBe(false)
    key(w, "k", { ctrlKey: true })
    const say = d.getElementById("liveSay")
    expect(say.classList.contains("open")).toBe(true)
    // lowest first: the full-page map, the spec panel, the drawer; the drawer's tab stays above the map too
    expect(z(w, sec)).toBeLessThan(z(w, d.getElementById("panel")))
    expect(z(w, d.getElementById("panel"))).toBeLessThan(z(w, say))
    expect(z(w, sec)).toBeLessThan(z(w, d.getElementById("liveTab")))
    key(w, "Escape")
    expect(say.classList.contains("open")).toBe(false)
    expect(d.getElementById("panel").hidden).toBe(false)
    expect(sec.classList.contains("full")).toBe(true)
    key(w, "Escape")
    expect(d.getElementById("panel").hidden).toBe(true)
    expect(sec.classList.contains("full")).toBe(true)
    key(w, "Escape")
    expect(sec.classList.contains("full")).toBe(false)
  })

  test("over a full-page map the spec panel scrolls on its own, and a wheel over it leaves the map's scale alone (pm#88)", async () => {
    const w = await served(), d = w.document
    const sec = d.querySelector('section[data-map][data-start^="containers"]')
    sec.querySelector("[data-zoomer]").click()
    d.querySelector('a[data-open="web"]').click()
    const panel = d.getElementById("panel"), cs = w.getComputedStyle(panel)
    expect(cs.overflowY).toBe("auto")
    expect(cs.getPropertyValue("overscroll-behavior")).toBe("contain")
    // capped to the viewport (happy-dom resolves 100vh to its 768px window)
    expect(cs.maxHeight).toBe(`calc(${w.innerHeight}px - 25.6px)`)
    const f = sec.querySelector(".lvl:not([hidden]) .fig"), scale = () => f.style.getPropertyValue("--z")
    f.focus()
    const before = scale()
    panel.querySelector("h3").dispatchEvent(new w.WheelEvent("wheel", { deltaY: -400, bubbles: true, cancelable: true }))
    expect(scale()).toBe(before)
    // the control: the same wheel over the focused map does zoom it
    f.dispatchEvent(new w.WheelEvent("wheel", { deltaY: -400, bubbles: true, cancelable: true }))
    expect(scale()).not.toBe(before)
  })
})

// 2026-10-26: the same comment system as the brainstorm. The pin system is shared/pins.js (tested in
// shared/pins.test.ts and, through the brainstorm, in Board.test.ts); this page only declares what is pickable and how
// each thing is keyed. These tests drive the real page: the keys, the export and the tray.
describe("comments pinned on any part of the board (the brainstorm's own system)", () => {
  const SRC = FIXTURE + "\n## Evidence\n\nThe first claim is measured.\n\nA second paragraph, with `code`.\n\n- a listed point\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"
  const OUT = join(tmpdir(), "arch.html")
  const KEY = "brainstorm:arch.html:v1"
  const URL = "http://localhost/arch.html"
  const page = (extra: PageOpts = {}) => runPage(buildArchitecture(SRC, { out: OUT, source: "arch.md", noDiagrams: true }), { url: URL, ...extra })
  const press = (w: any, key: string, init: object = {}) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))
  const click = (w: any, el: any) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
  const pop = (w: any) => w.document.getElementById("pinpop")
  const box = (w: any) => pop(w).querySelector("textarea")
  const write = (w: any, text: string) => { const b = box(w); b.value = text; b.dispatchEvent(new w.Event("input", { bubbles: true })) }
  const save = (w: any) => box(w).dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
  /** pick `el` with c and a click, write `text`, save with Ctrl+Enter */
  const comment = (w: any, el: any, text: string) => { press(w, "Escape"); press(w, "c"); click(w, el); write(w, text); save(w) }
  const state = (w: any) => JSON.parse(w.localStorage.getItem(KEY))
  const keys = (w: any) => state(w).pins.map((p: any) => p.a.key)
  // the stand-in SVGs reuse one id, and each map holds every level: the box on the level that is shown
  const node = (w: any, id: string) => [...w.document.querySelectorAll(`g[id$="-flowchart-${id}-1"]`)].find((g: any) => !g.closest("[hidden]"))
  /** the value cell of a spec field, by its label */
  const field = (w: any, label: string) => [...w.document.querySelectorAll("#c-web dt")].find((d: any) => d.textContent === label).nextElementSibling

  test("the page carries the shared markup: the bar button with its key, the pins layer and the box", async () => {
    const w = await page()
    const b = w.document.querySelector(".bar #pinMode")
    expect(b.textContent).toContain("comment on")
    expect(b.querySelector("kbd").textContent).toBe("c")
    expect(w.document.querySelector("#pins.pins")).not.toBeNull()
    expect(pop(w).querySelector(".pp-where")).not.toBeNull()
    expect([...pop(w).querySelectorAll("[data-act]")].map((x: any) => x.dataset.act)).toEqual(["save", "del", "close"])
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
    expect(w.NB.pins).toBeDefined()
    // the threads (#235) sit beside the pins: a thread discusses a part, a pin comments on it
    expect(w.NB.threads).toBeDefined()
  })

  test("c and the button turn picking on, Esc ends it, and c in a text field is a letter", async () => {
    const w = await page()
    press(w, "c")
    expect(w.document.body.classList.contains("picking")).toBe(true)
    expect(w.document.querySelector("#pinMode kbd").textContent).toBe("Esc")
    press(w, "Escape")
    expect(w.document.body.classList.contains("picking")).toBe(false)
    click(w, w.document.getElementById("pinMode"))
    expect(w.document.body.classList.contains("picking")).toBe(true)
    press(w, "Escape")
    w.document.querySelector("#AD1 textarea.note").dispatchEvent(new w.KeyboardEvent("keydown", { key: "c", bubbles: true }))
    expect(w.document.body.classList.contains("picking")).toBe(false)
  })

  test("a decision card is picked as a whole: no option is chosen, and the comment is keyed by the ADR id", async () => {
    const w = await page()
    press(w, "c")
    click(w, w.document.querySelector('#AD1 .opts button[data-opt="0"]'))
    expect(pop(w).classList.contains("on")).toBe(true)
    expect(pop(w).querySelector(".pp-where").textContent).toContain("AD1 Pick a store")
    write(w, "why not both?")
    save(w)
    expect(pop(w).classList.contains("on")).toBe(false)
    expect(w.document.querySelector('#AD1 .opts button[data-opt="0"]').classList.contains("on")).toBe(false)
    expect(keys(w)).toEqual(["adr:AD1"])
    expect(state(w).pins[0]).toMatchObject({ a: { z: "page", key: "adr:AD1" }, where: "Decisions", label: "AD1 Pick a store", text: "why not both?" })
    expect([...w.document.querySelectorAll("#pins .pin")].map((p: any) => p.textContent)).toEqual(["1"])
  })

  test("a box on the map is keyed by its component and never opens the spec while picking", async () => {
    const w = await page()
    comment(w, node(w, "web").querySelector("rect"), "split this box in two")
    expect(w.document.getElementById("panel").hidden).toBe(true)
    expect(keys(w)).toEqual(["box:web"])
    expect(state(w).pins[0]).toMatchObject({ where: "Map", label: "Web server" })
  })

  test("the full-page view is the same map: its boxes are picked and keyed the same way", async () => {
    const w = await page()
    const map = w.document.getElementById("map-context")
    map.querySelector("[data-zoomer]").click()
    expect(map.classList.contains("full")).toBe(true)
    comment(w, map.querySelector('g[id$="-flowchart-app-1"] rect'), "name the boundary")
    expect(keys(w)).toEqual(["box:app"])
    // over the full-page map (300) the box floats above it, and the pins layer is lifted above it too
    expect(Number(w.getComputedStyle(pop(w)).zIndex)).toBeGreaterThan(300)
    expect(buildArchitecture(SRC, { out: OUT, source: "arch.md", noDiagrams: true })).toContain("body.map-full .pins{z-index:305}")
  })

  test("a spec section, one of its fields, and an interface have their own keys", async () => {
    const w = await page()
    comment(w, w.document.querySelector("#c-web h3"), "the section")
    comment(w, field(w, "Does"), "the field")
    comment(w, w.document.querySelector("#c-web .iface pre.isig"), "return a Result")
    expect(keys(w)).toEqual(["spec:web", "spec:web/does", "if:I1"])
    expect(state(w).pins[1]).toMatchObject({ where: "Specification, Web server", label: expect.stringContaining("Does: Serves every request.") })
  })

  test("a paragraph, a list point and a table of a prose section are keyed by their section and their words", async () => {
    const w = await page()
    const sec = w.document.getElementById("evidence")
    comment(w, sec.querySelectorAll("p")[0], "measured how?")
    comment(w, sec.querySelector("li"), "which point?")
    comment(w, sec.querySelector("table td"), "cite the source")
    comment(w, w.document.querySelector("header .prose p"), "say more")
    const k = keys(w)
    expect(k).toHaveLength(4)
    expect(new Set(k).size).toBe(4)
    for (const x of k.slice(0, 3)) expect(x).toMatch(/^p:evidence:/)
    expect(k[3]).toMatch(/^p:intro:/)
    expect(state(w).pins[2].label).toBe("a b 1 2")
  })

  test("in the box Enter and Shift+Enter save nothing; Ctrl+Enter and Cmd+Enter do", async () => {
    const w = await page()
    press(w, "c"); click(w, w.document.querySelector("#AD1 .adr-head"))
    write(w, "a note")
    const enter = (init: object) => { const ev = new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }); box(w).dispatchEvent(ev); return ev }
    expect(enter({}).defaultPrevented).toBe(false)
    expect(enter({ shiftKey: true }).defaultPrevented).toBe(false)
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(0)
    expect(pop(w).classList.contains("on")).toBe(true)
    expect(enter({ metaKey: true }).defaultPrevented).toBe(true)
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(1)
  })

  // a pan that the pointer never finishes with a pointerup (cancelled, or the window lost focus) must not leave the
  // page unselectable or picking dead (#221 ends a drag on pointercancel and blur too)
  for (const how of ["pointercancel", "blur"]) test(`a pan ending on ${how} releases the page, and picking works after it`, async () => {
    const w = await page()
    const sec = w.document.getElementById("map-context")
    const fig = sec.querySelector(".lvl:not([hidden]) .fig")
    fig.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
    expect(w.document.body.classList.contains("map-dragging")).toBe(true)
    w.dispatchEvent(new w.MouseEvent("pointermove", { clientX: 60, clientY: 60 }))
    // mid-pan a press on a box is no pick
    press(w, "c"); click(w, node(w, "app").querySelector("rect"))
    expect(pop(w).classList.contains("on")).toBe(false)
    w.dispatchEvent(how === "blur" ? new w.Event("blur") : new w.Event("pointercancel"))
    await new Promise((r) => setTimeout(r, 5))
    expect(w.document.body.classList.contains("map-dragging")).toBe(false)
    press(w, "Escape")
    comment(w, node(w, "app").querySelector("rect"), "after the pan")
    expect(keys(w)).toEqual(["box:app"])
  })

  test("a click on nothing pickable passes through, and picking stays on", async () => {
    const w = await page()
    press(w, "c")
    click(w, w.document.querySelector(".rail"))
    expect(pop(w).classList.contains("on")).toBe(false)
    expect(w.document.body.classList.contains("picking")).toBe(true)
  })

  test("the pins leave with copy my answers as the brainstorm's own lines", async () => {
    const w = await page()
    comment(w, w.document.querySelector("#AD1 .adr-head"), "split into two decisions")
    comment(w, field(w, "Does"), "also say how it scales")
    const a = w.brainstormAnswers()
    expect(a).toContain("### Comments I pinned on the board")
    expect(a).toMatch(/- 1\. \[p\w+\] On \*\*Decisions\*\*, “AD1 Pick a store”: split into two decisions/)
    expect(a).toMatch(/- 2\. \[p\w+\] On \*\*Specification, Web server\*\*, “Does: Serves every request\.”: also say how it scales/)
  })

  test("the live contract: items, take and effects mark pins as taken, as on a brainstorm", async () => {
    const w = await page()
    comment(w, w.document.querySelector("#AD1 .adr-head"), "split into two decisions")
    const items = w.brainstormItems()
    expect(items).toHaveLength(1)
    expect(items[0].key).toMatch(/^p:p/)
    w.brainstormTake(items)
    expect(w.brainstormItems()).toEqual([])
    const pin = w.document.querySelector("#pins .pin")
    expect(pin.classList.contains("taken")).toBe(true)
    expect(pin.title).toContain("taken, not yet answered")
    w.brainstormEffects({ [items[0].key]: { text: "split in AD1a and AD1b" } })
    expect(w.document.querySelector("#pins .pin").title).toContain("taken: split in AD1a and AD1b")
  })

  test("kept under the board's key and backed up on a served board; a rebuilt page draws the same pins", async () => {
    const saved: string[] = []
    const w1 = await page({ pre: (w) => { w.brainstormOnSave = (j: string) => saved.push(j) } })
    comment(w1, w1.document.querySelector("#AD1 .adr-head"), "keep me")
    comment(w1, node(w1, "web").querySelector("rect"), "and me")
    const stored = w1.localStorage.getItem(KEY)
    expect(saved.at(-1)).toBe(stored)
    const w2 = await page({ pre: (w) => w.localStorage.setItem(KEY, stored!) })
    expect([...w2.document.querySelectorAll("#pins .pin")].map((p: any) => p.textContent)).toEqual(["1", "2"])
    expect(w2.document.getElementById("pinTray")).toBeNull()
    expect(w2.brainstormAnswers()).toContain("keep me")
  })

  test("a comment being typed survives a reload: it comes back open on the part it was for", async () => {
    const w1 = await page()
    press(w1, "c"); click(w1, w1.document.querySelector("#AD1 .adr-head")); write(w1, "half a thou")
    expect(state(w1).draft).toMatchObject({ text: "half a thou", a: { key: "adr:AD1" } })
    const w2 = await page({ pre: (w) => w.localStorage.setItem(KEY, w1.localStorage.getItem(KEY)) })
    expect(pop(w2).classList.contains("on")).toBe(true)
    expect(box(w2).value).toBe("half a thou")
  })

  test("a comment whose paragraph is gone waits in the tray with its words and still leaves with the answers", async () => {
    const lost = { id: "p1", a: { z: "page", key: "p:evidence:zzzzzzzz" }, where: "Evidence", label: "an older paragraph", text: "this paragraph lost its words" }
    const w = await page({ pre: (w) => w.localStorage.setItem(KEY, JSON.stringify({ pins: [lost], taken: {} })) })
    const tray = w.document.getElementById("pinTray")
    expect(tray).not.toBeNull()
    expect(tray.textContent).toContain("an older paragraph")
    expect(tray.querySelector("textarea").value).toBe("this paragraph lost its words")
    expect(w.brainstormAnswers()).toContain("On **Evidence**, “an older paragraph” (no longer on the board): this paragraph lost its words")
  })

  test("a pin on another tab or on a box panned away is hidden, not sent to the tray", async () => {
    const w = await page()
    comment(w, w.document.querySelector("#AD1 .adr-head"), "decision comment")
    w.document.querySelector('.views button[data-view="trace"]').click()
    expect(w.document.getElementById("pinTray")).toBeNull()
    expect(w.document.querySelector("#pins .pin").style.display).toBe("none")
    w.document.querySelector('.views button[data-view="arch"]').click()
    expect(w.document.getElementById("pinTray")).toBeNull()
  })

  // the maps live in maps.js (#234): their onView hook is what moves a pin with its box
  test("a pin on a box follows it when the map is zoomed, panned or walked", async () => {
    const w = await page()
    comment(w, node(w, "app").querySelector("rect"), "on the box")
    // every copy of the box on the level shown (one per theme), so whichever the page measures is the moved one
    const gs = [...w.document.querySelectorAll('#map-context .lvl:not([hidden]) g[id$="-flowchart-app-1"]')], pin = w.document.querySelector("#pins .pin")
    const at = (left: number) => gs.forEach((g: any) => { g.getBoundingClientRect = () => ({ left, right: left + 100, top: 40, bottom: 80, width: 100, height: 40 }); g.getClientRects = () => [1] })
    // the figure's frame holds both places, or the box would count as panned out of sight
    const frame = w.document.querySelector("#map-context .lvl:not([hidden]) .fig")
    frame.getBoundingClientRect = () => ({ left: 0, right: 1000, top: 0, bottom: 1000, width: 1000, height: 1000 })
    at(200)
    const before = pin.style.left
    w.document.querySelector('#map-context [data-z="in"]').click()
    expect(pin.style.left).not.toBe(before)
    expect(pin.style.left).toBe(String(300 + w.scrollX - 12) + "px")
    at(500)
    frame.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
    w.dispatchEvent(new w.MouseEvent("pointermove", { clientX: 80, clientY: 10 }))
    expect(pin.style.left).toBe(String(600 + w.scrollX - 12) + "px")
    w.dispatchEvent(new w.Event("pointerup"))
  })

  test("Esc closes the comment box before it leaves a full-page map, and ends picking before it closes the panel", async () => {
    const w = await page()
    const map = w.document.getElementById("map-context")
    map.querySelector("[data-zoomer]").click()
    press(w, "c"); click(w, node(w, "app").querySelector("rect"))
    expect(pop(w).classList.contains("on")).toBe(true)
    press(w, "Escape")
    expect(pop(w).classList.contains("on")).toBe(false)
    expect(map.classList.contains("full")).toBe(true)
    press(w, "Escape")
    expect(map.classList.contains("full")).toBe(false)
    w.document.querySelector("[data-open]").click()
    expect(w.document.getElementById("panel").hidden).toBe(false)
    press(w, "c")
    expect(w.document.body.classList.contains("picking")).toBe(true)
    w.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    expect(w.document.body.classList.contains("picking")).toBe(false)
    expect(w.document.getElementById("panel").hidden).toBe(false)
  })

  test("a page with no comment exports nothing and shows no tray", async () => {
    const w = await page()
    expect(w.brainstormAnswers()).toBe("")
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(0)
    expect(w.document.getElementById("pinTray")).toBeNull()
  })
})

// The four defects the user reported on the live board: labels cut, a "show on the diagram" that shows nothing,
// panel links that go nowhere, and panel diagrams that do not work
describe("a box label says the whole of what the component does", () => {
  test("the first sentence is never cut to an ellipsis, however long it runs", () => {
    const does = "Reads what was discussed on an object and on which version, then lists every reply under it in order."
    const x = parseArchitecture(src(`${SYS}\n  does: ${does}`))
    expect(contextDiagram(x).source).toContain(`<span class='c4d'>${does.replace(/\.$/, "")}</span>`)
    expect(contextDiagram(x).source).not.toContain("…")
  })

  test("a label a hair wider than the box Mermaid measured is never clipped", () => {
    expect(readFileSync(join(import.meta.dir, "maps.css"), "utf8")).toMatch(/foreignObject\{[^}]*overflow:visible/)
  })
})

describe("the panel and the map talk to each other", () => {
  const page = () => runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "talk.html"), source: "arch.md", noDiagrams: true }))
  const map = (w: any) => w.document.getElementById("map-context")
  const shown = (w: any) => [...map(w).querySelectorAll(".lvl")].filter((l: any) => !l.hidden).map((l: any) => l.dataset.lvl)
  const selIn = (root: any) => [...root.querySelectorAll("svg g.sel")].map((g: any) => /-flowchart-(\w+)-\d+$/.exec(g.id)![1])
  const spyScroll = (w: any) => { const seen: any[] = []; w.HTMLElement.prototype.scrollIntoView = function () { seen.push(this) }; return seen }
  const clickBox = (w: any, root: any, id: string) => root.querySelector(`g[id*="-flowchart-${id}-"] rect`).dispatchEvent(new w.MouseEvent("click", { bubbles: true }))

  test("a link in the panel walks the map to the level that draws its component, scrolls to the map and rings the box", async () => {
    const w = await page()
    const scrolled = spyScroll(w)
    map(w).querySelector('g[id$="-flowchart-app-1"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }))
    clickBox(w, map(w).querySelector('.lvl[data-lvl="containers-app"]'), "web")
    expect(w.document.querySelector("#panel h3").textContent).toContain("Web server")
    // the map is on the containers level, where Guard is not drawn
    expect(shown(w)).toEqual(["containers-app"])
    scrolled.length = 0
    w.document.querySelector('#panel [data-open="guard"]').click()
    expect(shown(w)).toEqual(["components-web"])
    expect(w.document.querySelector("#panel h3").textContent).toContain("Guard")
    expect(selIn(map(w))).toEqual(["guard"])
    expect(scrolled).toContain(map(w))
    expect(w.location.hash).toBe("#map-context/components-web")
  })

  test("a link to a system walks the map back up to the context", async () => {
    const w = await page()
    w.document.querySelector('#AD1 [data-open="db"]').click()
    expect(shown(w)).toEqual(["containers-app"])
    w.document.querySelector('#panel [data-open="app"]').click()
    expect(shown(w)).toEqual(["context"])
    expect(selIn(map(w))).toEqual(["app"])
  })

  test("a link on the page keeps the reader where they are: the level follows, the scroll does not", async () => {
    const w = await page()
    const scrolled = spyScroll(w)
    w.document.querySelector('#AD1 [data-open="db"]').click()
    expect(shown(w)).toEqual(["containers-app"])
    expect(scrolled).toHaveLength(0)
  })

  test("a box clicked on a map never moves that map to another level", async () => {
    const w = await page()
    map(w).querySelector('g[id$="-flowchart-app-1"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }))
    clickBox(w, map(w).querySelector('.lvl[data-lvl="containers-app"]'), "user")
    expect(shown(w)).toEqual(["containers-app"])
  })

  test("the ring on a decision card goes to the level that shows what it touches, and says what it rang", async () => {
    const w = await page()
    const scrolled = spyScroll(w)
    expect(shown(w)).toEqual(["context"])
    w.document.querySelector("#AD1 [data-ring]").click()
    expect(shown(w)).toEqual(["containers-app"])
    expect(selIn(map(w).querySelector(".lvl:not([hidden])"))).toEqual(["db"])
    expect(scrolled).toContain(map(w))
    expect(w.document.getElementById("toast").textContent).toContain("Containers of The app")
  })

})

describe("a diagram in the panel is a working map", () => {
  const page = () => runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "pm.html"), source: "arch.md", noDiagrams: true }))
  const openWeb = (w: any) => w.document.querySelector('#c-app [data-open="web"]').click()

  test("its ids are its own: no id in the panel is also on the page, so styles and lookups cannot cross", async () => {
    const w = await page()
    openWeb(w)
    const ids = [...w.document.getElementById("panel").querySelectorAll("[id]")].map((e: any) => e.id)
    expect(ids.length > 0).toBe(true)
    for (const id of ids) expect([...w.document.querySelectorAll(`[id="${id}"]`)].filter((e: any) => !e.closest("#panel"))).toHaveLength(0)
  })

  test("it is wired: a breadcrumb, working zoom, and at most one ▸ badge per box", async () => {
    const w = await page()
    openWeb(w)
    const m = w.document.querySelector("#panel section.map")
    expect(m.querySelector(".crumbs").textContent).toContain("Components of Web server")
    const fig = m.querySelector(".lvl:not([hidden]) .fig")
    const z = () => Number(fig.style.getPropertyValue("--z") || 1)
    m.querySelector('[data-z="in"]').click()
    expect(z()).toBeGreaterThan(1)
    for (const g of m.querySelectorAll("svg g[id]")) expect(g.querySelectorAll(".drillb").length).toBeLessThanOrEqual(1)
  })

  test("a box in it opens that component in the panel; the page's maps keep their level and their hash", async () => {
    const w = await page()
    openWeb(w)
    const before = w.location.hash
    w.document.querySelector('#panel .lvl:not([hidden]) g[id*="-flowchart-db-"] rect').dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.querySelector("#panel h3").textContent).toContain("Database")
    expect(w.location.hash).toBe(before)
  })

  test("reopening it leaves one copy and one set of controls", async () => {
    const w = await page()
    openWeb(w); openWeb(w)
    expect(w.document.querySelectorAll("#panel section.map")).toHaveLength(1)
    const m = w.document.querySelector("#panel section.map")
    m.querySelector('[data-z="in"]').click()
    expect(Number(m.querySelector(".lvl:not([hidden]) .fig").style.getPropertyValue("--z"))).toBeCloseTo(1.25, 5)
  })
})

// Review of PR #224: the Traceability tab, listener balance, the panel map's hash, level choice, the no-diagram toast
describe("the map and the other tab, the panel's listeners and hash, level choice", () => {
  const html = (f = FIXTURE) => buildArchitecture(f, { out: join(tmpdir(), "rev.html"), source: "arch.md", noDiagrams: true })
  const page = () => runPage(html())
  const map = (w: any) => w.document.getElementById("map-context")
  const shown = (w: any) => [...map(w).querySelectorAll(".lvl")].filter((l: any) => !l.hidden).map((l: any) => l.dataset.lvl)
  const selIn = (root: any) => [...root.querySelectorAll("svg g.sel")].map((g: any) => /-flowchart-(\w+)-\d+$/.exec(g.id)![1])
  const tab = (w: any, v: string) => w.document.querySelector(`.views [data-view="${v}"]`).click()
  const openWeb = (w: any) => w.document.querySelector('#c-app [data-open="web"]').click()

  test("a link followed on the Traceability tab walks the map only once the Architecture tab is shown, and pushes no hash while hidden", async () => {
    const w = await page()
    tab(w, "trace")
    const a = w.document.createElement("a"); a.setAttribute("data-open", "guard")
    w.document.getElementById("trace").appendChild(a)
    a.click()
    expect(w.document.querySelector("#panel h3").textContent).toContain("Guard")
    expect(shown(w)).toEqual(["context"])
    expect(w.location.hash).toBe("")
    tab(w, "arch")
    expect(shown(w)).toEqual(["components-web"])
    expect(w.location.hash).toBe("#map-context/components-web")
    expect(selIn(map(w).querySelector(".lvl:not([hidden])"))).toEqual(["guard"])
  })

  test("a level that could not be measured while hidden has its badges placed when it is shown", async () => {
    let width = 0
    const w = await runPage(html(), (win) => {
      Object.defineProperty(win.HTMLElement.prototype, "clientWidth", { get: () => width, configurable: true })
      win.SVGGraphicsElement.prototype.getBBox = () => ({ x: -50, y: -20, width: 100, height: 40 })
    })
    const badge = () => map(w).querySelector('.lvl[data-lvl="context"] .drillb')
    expect(badge().getAttribute("transform")).toBeNull()
    width = 900
    tab(w, "trace"); tab(w, "arch")
    expect(badge().getAttribute("transform")).toBe("translate(46,-16)")
  })

  test("the panel map's window and document listeners are taken off when the panel redraws and when it closes", async () => {
    const live = new Set<string>(), ids = new Map<unknown, number>()
    const id = (f: unknown) => { if (!ids.has(f)) ids.set(f, ids.size + 1); return ids.get(f) }
    const spy = (t: any, name: string) => {
      const add = t.addEventListener.bind(t), rem = t.removeEventListener.bind(t)
      t.addEventListener = (ev: string, fn: unknown, o?: unknown) => { live.add(`${name}:${ev}:${id(fn)}`); return add(ev, fn, o) }
      t.removeEventListener = (ev: string, fn: unknown, o?: unknown) => { live.delete(`${name}:${ev}:${id(fn)}`); return rem(ev, fn, o) }
    }
    const w = await runPage(html(), (win) => { spy(win, "window"); spy(win.document, "document") })
    const base = live.size
    openWeb(w)
    // pointermove, pointerup, pointercancel and blur on the window, Escape on the document
    expect(live.size).toBe(base + 5)
    openWeb(w)
    expect(live.size).toBe(base + 5)
    w.document.querySelector("#panel [data-close]").click()
    expect(live.size).toBe(base)
    openWeb(w)
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(live.size).toBe(base)
  })

  test("a breadcrumb or a drill-down inside the panel's map leaves the page's hash alone", async () => {
    const w = await page()
    openWeb(w)
    const before = w.location.hash
    const m = w.document.querySelector("#panel section.map")
    const lv = () => [...m.querySelectorAll(".lvl")].filter((l: any) => !l.hidden).map((l: any) => l.dataset.lvl)
    expect(lv()).toEqual(["components-web"])
    m.querySelector('.crumbs [data-go="context"]').click()
    expect(lv()).toEqual(["context"])
    m.querySelector('.lvl[data-lvl="context"] g[id*="-flowchart-app-"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }))
    expect(lv()).toEqual(["containers-app"])
    expect(w.location.hash).toBe(before)
    expect(shown(w)).toEqual(["containers-app"])
  })

  test("a component drawn on several levels: the one that draws the most of what was asked, else its own, and the current one when it already draws them", async () => {
    // db is drawn on its own level (containers-app) and, as a neighbour, on components-web; guard only on components-web
    const w = await runPage(html(FIXTURE.replace("touches: [db]", "touches: [db, guard]")))
    w.document.querySelector("#AD1 [data-ring]").click()
    expect(shown(w)).toEqual(["components-web"])
    expect(w.document.getElementById("toast").textContent).toBe("Ringed 2 of 2 on Components of Web server")
    // from the context, db alone goes to the level that is its own
    const v = await page()
    v.document.querySelector('#AD1 [data-open="db"]').click()
    expect(shown(v)).toEqual(["containers-app"])
    // and from a level that already draws it, the map stays where it is
    openWeb(v)
    v.document.querySelector('#panel [data-open="guard"]').click()
    expect(shown(v)).toEqual(["components-web"])
    v.document.querySelector('#AD1 [data-open="db"]').click()
    expect(shown(v)).toEqual(["components-web"])
    expect(selIn(map(v).querySelector(".lvl:not([hidden])"))).toEqual(["db"])
  })

  test("⊙ in the panel walks the map to the level that draws the component, rings it and scrolls the map into view, as a decision card's does", async () => {
    const scrolled: string[] = []
    const w = await runPage(html(), (win) => { win.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.id || this.className) } })
    const a = w.document.createElement("a"); a.setAttribute("data-open", "guard")
    w.document.querySelector("main").appendChild(a)
    a.click()
    map(w).querySelector('.crumbs [data-go="context"]').click()
    expect(shown(w)).toEqual(["context"])
    scrolled.length = 0
    const ring = w.document.querySelector("#panel [data-ring]")
    expect(ring.textContent).toBe("⊙ show on the diagrams")
    expect(ring.dataset.ring).toBe("guard")
    ring.click()
    expect(shown(w)).toEqual(["components-web"])
    expect(selIn(map(w).querySelector(".lvl:not([hidden])"))).toEqual(["guard"])
    expect(w.document.getElementById("toast").textContent).toBe("Ringed 1 of 1 on Components of Web server")
    expect(scrolled.length).toBeGreaterThan(0)
    // the panel stays on the component it shows
    expect(w.document.querySelector("#panel h3").textContent).toContain("Guard")
  })

  test("what no diagram draws gets a toast saying so, from a link as from the ring", async () => {
    const x = html().replace('"components":[', '"components":[{"id":"ghost","name":"Ghost","level":"system"},').replace("<main>", '<main><a id="gl" data-open="ghost">g</a><button id="gr" type="button" data-ring="ghost">r</button>')
    const w = await runPage(x)
    w.document.getElementById("gl").click()
    expect(w.document.getElementById("toast").textContent).toBe("No diagram draws Ghost")
    w.document.getElementById("toast").textContent = ""
    w.document.getElementById("gr").click()
    expect(w.document.getElementById("toast").textContent).toBe("No diagram draws what this decision touches")
    expect(shown(w)).toEqual(["context"])
  })
})

describe("new badges after a rebuild (#225)", () => {
  const opts = { out: join(tmpdir(), "new-arch.html"), source: "arch.md", noDiagrams: true }
  const stamped = (html: string) => [...html.matchAll(/data-nk="([^"]+)" data-new="/g)].map((m) => m[1]!.replaceAll("&gt;", ">")).sort()
  const CHANGED = FIXTURE.replace("tech: SvelteKit", "tech: SvelteKit 2").replace("says: reads\n", "says: reads and writes\n").replace("title: Pick a store", "title: Pick the store").replace('contract: "Answers every request."', 'contract: "Answers every request, or says why not."')

  test("a first build stamps nothing", () => {
    const { html, manifest } = buildArchitectureWith(FIXTURE, opts)
    expect(stamped(html)).toEqual([])
    expect(manifest.stamped).toEqual([])
  })

  test("exactly the changed component, relation, decision and interface are stamped", () => {
    const first = buildArchitectureWith(FIXTURE, opts).manifest
    const second = buildArchitectureWith(CHANGED, { ...opts, since: first })
    // a relation is drawn under both its ends: both copies are the one change
    expect(stamped(second.html)).toEqual(["adr/AD1", "component/web", "iface/I1", "relation/web->db", "relation/web->db~2"])
  })

  test("a new component is stamped, and nothing is stamped when nothing moved", () => {
    const first = buildArchitectureWith(FIXTURE, opts).manifest
    const added = FIXTURE.replace("- id: guard\n", "- id: cache\n  name: Cache\n  level: container\n  parent: app\n  kind: store\n- id: guard\n")
    expect(stamped(buildArchitectureWith(added, { ...opts, since: first }).html)).toEqual(["component/cache"])
    expect(stamped(buildArchitectureWith(FIXTURE, { ...opts, since: first }).html)).toEqual([])
  })

  // #722: the requirements twin of this test pins its wiring; this one pins `doc.lang` reaching `stamps.diff` here
  test("a lang-only rebuild with every element reworded stamps nothing, and a later change is stamped again", () => {
    const en = (s: string) => s.replace("template: architecture", "template: architecture\nlang: en")
    const fr = (s: string) => s.replace("template: architecture", "template: architecture\nlang: fr")
    const first = buildArchitectureWith(en(FIXTURE), opts).manifest
    expect(first.lang).toBe("en")
    const translated = buildArchitectureWith(fr(CHANGED), { ...opts, since: first })
    expect(Object.keys(translated.manifest.elements).filter((k) => translated.manifest.elements[k] !== first.elements[k]).length).toBeGreaterThan(0)
    expect(stamped(translated.html)).toEqual([])
    expect(translated.manifest.stamped).toEqual([])
    expect(translated.manifest.lang).toBe("fr")
    const added = fr(CHANGED).replace("- id: guard\n", "- id: cache\n  name: Cache\n  level: container\n  parent: app\n  kind: store\n- id: guard\n")
    expect(stamped(buildArchitectureWith(added, { ...opts, since: translated.manifest }).html)).toEqual(["component/cache"])
  })

  test("the page badges each stamped element outside the panel, in its language", async () => {
    const fr = (s: string) => s.replace("template: architecture", "template: architecture\nlang: fr")
    const first = buildArchitectureWith(fr(FIXTURE), opts).manifest
    const w = await runPage(buildArchitectureWith(fr(CHANGED), { ...opts, since: first }).html)
    const marks = [...w.document.querySelectorAll(".newmarks .newmark")] as any[]
    expect(marks).toHaveLength(5)
    expect(marks[0].firstChild.textContent).toBe("nouveau")
    expect(w.document.getElementById("newAll").textContent).toBe("5 nouveautés")
    expect(marks.some((m) => m.newFor.closest("#panel"))).toBe(false)
  })
})

// The C4 rules theme the boxes, and Mermaid's edges and arrowheads stayed #333 on a dark project theme
describe("the maps' colours come from the board's theme, never from Mermaid's", () => {
  test("every colour Mermaid paints on a box, an edge or an arrowhead is overridden, in the light and the dark SVG", async () => {
    const html = buildArchitecture(FIXTURE, { out: join(tmpdir(), "arch-graph.html"), source: "arch.md" })
    const { Window } = await import("happy-dom")
    const drawn = drawnCounts(html, Window)
    expect([drawn.nodes > 0, drawn.links > 0, drawn.markers > 0]).toEqual([true, true, true])
    const css = ["architecture.css", "maps.css"].map((f) => readFileSync(join(import.meta.dir, f), "utf8"))
    expect(survivingMermaidColours(html, css, Window)).toEqual([])
  }, 120_000)
})

// #235: the maps tell today's architecture from what the design changes, and
// every decision, component and interface carries a thread
describe("what the design changes, and threads (#235)", () => {
  const CHANGES = readFileSync(join(import.meta.dir, "fixtures/changes.md"), "utf8")
  const { markEdges } = require("./maps.ts") as typeof import("./maps.ts")

  test("change is read on boxes and arrows, existing is the default, any other value fails the build", () => {
    const d = parseArchitecture(CHANGES)
    expect(Object.fromEntries(d.components.map((c) => [c.id, c.change ?? "existing"]))).toEqual({ user: "existing", app: "existing", web: "modified", cache: "new", legacy: "removed", db: "existing" })
    expect(d.relations.map((r) => r.change ?? "existing")).toEqual(["existing", "new", "removed", "existing"])
    expect(() => parseArchitecture(src(SYS + "\n  change: added"))).toThrow(/board-components at line \d+: app: change must be one of existing, new, modified, removed/)
    expect(() => parseArchitecture(src(SYS + "\n- id: b\n  name: B\n  level: system\n  kind: service", "- from: app\n  to: b\n  change: gone"))).toThrow(/board-relations at line \d+: app → b: change must be one of/)
  })

  test("each changed box is tagged and classed in the diagram source; a page with no change draws the same source as before", () => {
    const fig = containerDiagram(parseArchitecture(CHANGES), "app")!
    expect(fig.source).toContain("<span class='c4ch'>new</span><br/><b>Query cache</b>")
    for (const [id, ch] of [["web", "modified"], ["cache", "new"], ["legacy", "removed"]]) expect(fig.source).toContain(`  class ${id} ch_${ch}`)
    expect(fig.source).not.toMatch(/class (db|user) ch_/)
    expect(fig.changes).toEqual(["new", "modified", "removed"])
    expect(fig.edgeChange).toEqual({ "web>cache": "new", "legacy>db": "removed" })
    expect(fig.source).toContain(`web -->|"reads through <span class='c4ch'>new</span>"| cache`)
    for (const d of diagramsOf(parseArchitecture(FIXTURE))) { expect(d.source).not.toContain("ch_"); expect(d.changes).toEqual([]) }
  })

  test("a changed arrow carries its class on the drawn path and on its label, found by its drawn order", () => {
    // web_app → db and web → app_db share Mermaid's name L_web_app_db_0: only the order tells them apart
    const one = (n: string) => `<svg id="bsvg-9-${n}"><path d="M0" id="bsvg-9-${n}-L_web_app_db_0" class="edge-thickness-normal flowchart-link" data-edge="true" data-id="L_web_app_db_0"/><path d="M1" id="bsvg-9-${n}-L_web_app_db_0" class="flowchart-link" data-edge="true" data-id="L_web_app_db_0"/><g class="label" data-id="L_web_app_db_0"></g><g class="label" data-id="L_web_app_db_0"></g></svg>`
    const out = markEdges(one("default") + one("dark"), [["web_app", "db"], ["web", "app_db"]], { "web>app_db": "new" })
    for (const n of ["default", "dark"]) {
      const svg = new RegExp(`<svg id="bsvg-9-${n}">[\\s\\S]*?</svg>`).exec(out)![0]
      expect(svg).toContain(`d="M0" id="bsvg-9-${n}-L_web_app_db_0" class="edge-thickness-normal flowchart-link"`)
      expect(svg).toContain(`d="M1" id="bsvg-9-${n}-L_web_app_db_0" class="ch_new flowchart-link"`)
      expect(svg.match(/<g class="label[^"]*"/g)).toEqual(['<g class="label"', '<g class="label ch_new"'])
    }
  })

  test("an unlabelled arrow drawn first never shifts the label marks of the arrows after it (pm#42)", () => {
    // Mermaid draws a label group only for an arrow with words: a→b has none, a→c (new) and a→d do
    const path = (id: string, d: string) => `<path d="${d}" id="bsvg-9-default-${id}" class="flowchart-link" data-edge="true" data-id="${id}"/>`
    const svg = `<svg id="bsvg-9-default">${path("L_a_b_0", "M0")}${path("L_a_c_0", "M1")}${path("L_a_d_0", "M2")}<g class="label" data-id="L_a_c_0"></g><g class="label" data-id="L_a_d_0"></g></svg>`
    const out = markEdges(svg, [["a", "b"], ["a", "c"], ["a", "d"]], { "a>c": "new" })
    expect(out).toContain('id="bsvg-9-default-L_a_c_0" class="ch_new flowchart-link"')
    expect(out).toContain('<g class="label ch_new" data-id="L_a_c_0">')
    expect(out).toContain('<g class="label" data-id="L_a_d_0">')
    expect(out).not.toMatch(/L_a_(b|d)_0" class="ch_/)
  })

  test("the same, on a real build: a→b with no words, a→c new, a→d with words (pm#42)", () => {
    const real = `---\ntemplate: architecture\n---\n# T\n\n## C\n\n\`\`\`board-components\n${["a", "b", "c", "d"].map((x) => `- id: ${x}\n  name: ${x.toUpperCase()}\n  level: system\n  kind: service`).join("\n")}\n\`\`\`\n\n\`\`\`board-relations\n- from: a\n  to: b\n- from: a\n  to: c\n  says: reads\n  change: new\n- from: a\n  to: d\n  says: writes\n\`\`\`\n`
    const html = buildArchitecture(real, { out: join(tmpdir(), "pm42.html"), source: "pm42.md" })
    const svg = [...html.matchAll(/<svg id="bsvg-[^"]+"[\s\S]*?<\/svg>/g)].map((m) => m[0]).find((x) => x.includes("-L_a_c_"))!
    expect(svg).toMatch(/id="[^"]*-L_a_c_0" class="ch_new /)
    expect(svg).not.toMatch(/-L_a_(b|d)_0" class="ch_/)
    expect(svg).toMatch(/<g class="label ch_new" data-id="L_a_c_0"/)
    expect(svg).not.toMatch(/<g class="label ch_new" data-id="L_a_(b|d)_0"/)
  }, 60000)

  test("an arrow that says nothing of itself takes a new or removed end's status", () => {
    const d = parseArchitecture(CHANGES.replace("  says: reads through\n  change: new", "  says: reads through").replace("  says: polls\n  change: removed", "  says: polls"))
    expect(containerDiagram(d, "app")!.edgeChange).toEqual({ "web>cache": "new", "legacy>db": "removed" })
  })

  test("the legend names each status a level draws, the filter shows only where a change is drawn, the spec says it in words", () => {
    const html = buildArchitecture(CHANGES, { out: join(tmpdir(), "chg.html"), source: "chg.md", noDiagrams: true })
    const lvl = /<template class="lvlsrc" data-of="containers-app"[\s\S]*?<\/template>/.exec(html)?.[0] ?? html
    for (const w of ["New in this design", "Modified by this design", "Removed by this design"]) expect(lvl).toContain(w)
    expect(html).toContain('data-show="now"')
    const spec = (id: string) => /<section class="spec[^"]*" id="c-[^"]+" data-spec="([^"]+)"[\s\S]*?<\/section>/g
    const of = (id: string) => [...html.matchAll(spec(id))].find((m) => m[1] === id)![0]
    expect(of("cache")).toContain('<span class="chg ch-new" title="new: this design adds it">new</span>')
    expect(of("cache")).toContain("<dt>Change</dt><dd class=\"chgline\">new: this design adds it</dd>")
    expect(of("legacy")).toContain("removed: this design takes it out")
    // an existing box says nothing of a change; its removed caller still does, on that arrow
    expect(/<h3>[\s\S]*?<\/h3>/.exec(of("db"))![0]).not.toContain('class="chg')
    expect(of("db")).not.toContain("<dt>Change</dt>")
    expect(of("web")).toContain('Query cache</a>: reads through <span class="chg ch-new"')
    const plain = buildArchitecture(FIXTURE, { out: join(tmpdir(), "plain.html"), source: "arch.md", noDiagrams: true })
    expect(plain).not.toContain('data-show="now"')
    expect(plain).not.toContain("in this design")
  })

  test("the change marks ride in each SVG's style, and the current view drops them", () => {
    const html = buildArchitecture(CHANGES, { out: join(tmpdir(), "chg-svg.html"), source: "chg.md" })
    const svgs = [...html.matchAll(/<svg id="([^"]+)"[\s\S]*?<\/svg>/g)]
    expect(svgs.length > 0).toBe(true)
    const [svg, id] = svgs.find(([s]) => s.includes("-flowchart-cache-"))!
    expect(svg).toContain(`body:not(.show-now) #${id} g.ch_new :is(path,rect,circle,polygon,ellipse):not(.drillb *){stroke:var(--ok)!important`)
    expect(svg).toContain(`body:not(.show-now) #${id} g.ch_removed{opacity:.6}`)
    expect(svg).toMatch(/class="node[^"]*ch_new[^"]*" id="[^"]*-flowchart-cache-/)
    expect(svg).toMatch(/id="[^"]*-L_web_cache_\d+" class="ch_new /)
  }, 60000)

  test("an answer on a thread that names nothing on the page fails the build", () => {
    expect(() => parseArchitecture(CHANGES.replace("on: c:cache", "on: c:ghost"))).toThrow(/board-threads at line \d+: item 2: c:ghost is not on this board/)
    expect(() => parseArchitecture(CHANGES.replace("on: adr:AD1", "on: if:I9"))).toThrow(/if:I9 is not on this board/)
    expect(Object.keys(parseArchitecture(CHANGES).threads)).toEqual(["adr:AD1", "c:cache"])
  })

  test("a thread answer on a decision lands under its entry, beside the note, and the export carries the entry", async () => {
    const html = buildArchitecture(CHANGES, { out: join(tmpdir(), "chg-thr.html"), source: "chg.md", noDiagrams: true })
    const w = await runPage(html)
    const card = w.document.getElementById("AD1")
    expect(card.querySelector("textarea.note")).not.toBeNull()
    card.querySelector("[data-thr-open]").click()
    const m = card.querySelector('.thr-mount[data-anchor="adr:AD1"]')
    expect(m.hidden).toBe(false)
    m.querySelector("textarea.thr-in").value = "Why not the server? It is closer to the data."
    m.querySelector('[data-act="discuss"]').click()
    const entry = m.querySelector(".thr-e")
    expect(entry.querySelector(".thr-ans").textContent).toContain("the browser keeps them per reader")
    // the component's answer stays under the component's own thread, never under the decision's
    expect(m.textContent).not.toContain("five minutes")
    expect(w.brainstormAnswers()).toContain("## Discuss with me\n\n- **AD1 Where the cache lives**: Why not the server?")
    expect(w.brainstormItems().map((i: any) => i.key)[0]).toMatch(/^t:adr:AD1:/)
    // components and interfaces have their thread too, in the spec the panel shows
    expect(w.document.querySelector('#c-cache .thr-mount[data-anchor="c:cache"]')).not.toBeNull()
    expect(w.document.querySelector('.iface[data-iface="I1"] .thr-mount[data-anchor="if:I1"]')).not.toBeNull()
  })

  test("a component's and an interface's answers land under their own threads", async () => {
    const src2 = CHANGES.replace("```board-threads\n", "```board-threads\n- on: if:I1\n  to: is it sync\n  text: Yes, it never awaits.\n")
    const w = await runPage(buildArchitecture(src2, { out: join(tmpdir(), "chg-ci.html"), source: "chg.md", noDiagrams: true }))
    const send = (sel: string, text: string) => {
      const box = w.document.querySelector(sel)
      box.parentNode.querySelector("[data-thr-open]").click()
      box.querySelector("textarea.thr-in").value = text
      box.querySelector('[data-act="discuss"]').click()
      return box
    }
    const c = send('#c-cache .thr-mount[data-anchor="c:cache"]', "How big does it get?")
    expect(c.querySelector(".thr-ans").textContent).toContain("five minutes")
    const i = send('.iface[data-iface="I1"] .thr-mount[data-anchor="if:I1"]', "Is it sync?")
    expect(i.querySelector(".thr-ans").textContent).toContain("never awaits")
    expect(i.textContent).not.toContain("five minutes")
    expect(w.brainstormAnswers()).toContain("- **I1 (function of Query cache)**: Is it sync?")
  })

  test("a thread entry and a pin on the same decision both leave with Send", async () => {
    const w = await runPage(buildArchitecture(CHANGES, { out: join(tmpdir(), "chg-both.html"), source: "chg.md", noDiagrams: true }))
    const card = w.document.getElementById("AD1")
    card.querySelector("[data-thr-open]").click()
    const m = card.querySelector('.thr-mount[data-anchor="adr:AD1"]')
    m.querySelector("textarea.thr-in").value = "Why not the server?"
    m.querySelector('[data-act="discuss"]').click()
    const press = (key: string) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
    press("c"); card.querySelector(".adr-head").dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const box = w.document.querySelector("#pinpop textarea"); box.value = "and the cost?"; box.dispatchEvent(new w.Event("input", { bubbles: true }))
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    const keys = w.brainstormItems().map((i: any) => i.key)
    expect(keys.some((k: string) => k.startsWith("t:adr:AD1:"))).toBe(true)
    expect(keys.some((k: string) => k.startsWith("p:"))).toBe(true)
    const md = w.brainstormAnswers()
    expect(md).toContain("- **AD1 Where the cache lives**: Why not the server?")
    expect(md).toContain("and the cost?")
  })

  test("an entry sent from the panel opens the same thread on the page, with the answer under it", async () => {
    const w = await runPage(buildArchitecture(CHANGES, { out: join(tmpdir(), "chg-pan.html"), source: "chg.md", noDiagrams: true }))
    w.document.querySelector('a[data-open="cache"]').click()
    const p = w.document.getElementById("panel")
    p.querySelector('[data-thr-open="c:cache"]').click()
    const m = p.querySelector('.thr-mount[data-anchor="c:cache"]')
    m.querySelector("textarea.thr-in").value = "How big does it get?"
    m.querySelector('[data-act="discuss"]').click()
    const page = w.document.querySelector('#c-cache .thr-mount[data-anchor="c:cache"]')
    expect(page.hidden).toBe(false)
    expect(page.querySelector(".thr-ans").textContent).toContain("five minutes")
  })
})

// the user, 2026-11-15 20:10 and 20:12: the architecture diagrams show their entry points, and a button rings them
describe("entry points", () => {
  const ENTRY = FIXTURE.replace("  kind: person\n", "  kind: person\n  entry: adoptant\n").replace("  tech: SvelteKit\n", "  tech: SvelteKit\n  entry: true\n")
  const build = (f: string, name: string) => buildArchitecture(f, { out: join(tmpdir(), name), source: "arch.md", noDiagrams: true })

  test("entry is true or a short text naming who enters there; any other value fails the build with block, line and field", () => {
    const d = parseArchitecture(ENTRY)
    expect(Object.fromEntries(d.components.map((c) => [c.id, c.entry ?? null]))).toEqual({ user: "adoptant", app: null, web: true, db: null, guard: null })
    expect(parseArchitecture(src(SYS + "\n  entry: false")).components[0]!.entry).toBeUndefined()
    expect(() => parseArchitecture(src(SYS + "\n  entry: 3"))).toThrow(ArchitectureError)
    expect(() => parseArchitecture(src(SYS + "\n  entry: 3"))).toThrow(/board-components at line \d+: app: entry must be true or a short text naming who enters there/)
    expect(() => parseArchitecture(src(SYS + "\n  entry: [a]"))).toThrow(/app: entry must be/)
  })

  test("an entry box carries ▶ before its name on every level that draws it", () => {
    const d = parseArchitecture(ENTRY)
    expect(contextDiagram(d).source).toContain(`user(["<b>▶ User</b>`)
    expect(containerDiagram(d, "app")!.source).toContain(`web["<b>▶ Web server</b>`)
    expect(containerDiagram(d, "app")!.source).not.toContain("▶ Database")
  })

  test("the button sits in every map's head beside the change switch, in the page's language, naming every entry point", async () => {
    const w = await runPage(build(ENTRY, "entry.html"))
    const maps = [...w.document.querySelectorAll("section[data-map]")]
    expect(maps.length).toBeGreaterThan(1)
    for (const m of maps) {
      const b = m.querySelector(".maphead > [data-entry]")
      expect(b.textContent).toBe("▶ entry points")
      expect(b.dataset.entry).toBe("user,web")
      expect(b.nextElementSibling.classList.contains("mapctl")).toBe(true)
    }
    const fr = await runPage(build(ENTRY.replace("template: architecture", "template: architecture\nlang: fr"), "entry-fr.html"))
    expect(fr.document.querySelector("[data-entry]").textContent).toBe("▶ points d'entrée")
  })

  test("the spec of an entry point says so, with who enters there when the source names it", () => {
    const html = build(ENTRY, "entry-spec.html")
    expect(html).toContain(`<dt>Entry point</dt><dd class="entryline">▶ the system is entered here: adoptant</dd>`)
    expect(html).toContain(`<dt>Entry point</dt><dd class="entryline">▶ the system is entered here</dd>`)
    expect(html.match(/<dt>Entry point<\/dt>/g)).toHaveLength(2)
  })

  test("a click rings every entry point through ⊙, a second clears them, opening a component lets the button go", async () => {
    const w = await runPage(build(ENTRY, "entry-ring.html"))
    const sel = () => [...w.document.querySelectorAll("svg g.sel")].map((g: any) => /-flowchart-(\w+)-\d+$/.exec(g.id)![1]).filter((x, i, a) => a.indexOf(x) === i).sort()
    const btn = () => w.document.querySelector("#context [data-entry]")
    btn().click()
    expect(w.document.getElementById("toast").textContent).toMatch(/^Ringed [12] of 2 on /)
    expect(sel().length).toBeGreaterThan(0)
    expect(sel().every((x: string) => ["user", "web"].includes(x))).toBe(true)
    for (const b of w.document.querySelectorAll("[data-entry]")) { expect(b.classList.contains("on")).toBe(true); expect(b.getAttribute("aria-pressed")).toBe("true") }
    btn().click()
    expect(sel()).toEqual([])
    expect(btn().getAttribute("aria-pressed")).toBe("false")
    btn().click()
    w.document.querySelector('#AD1 [data-open="db"]').click()
    expect(btn().getAttribute("aria-pressed")).toBe("false")
    expect(sel()).toEqual(["db"])
  })

  test("a page with no entry point draws no button, no marker, no spec line and ships no entry runtime", () => {
    const html = build(FIXTURE, "no-entry.html")
    for (const s of ["data-entry", "entry points", "Entry point", "▶ ", "entryOn"]) expect(html).not.toContain(s)
    for (const d of diagramsOf(parseArchitecture(FIXTURE))) expect(d.source).not.toContain("▶")
    // the runtime block is cut whole: the code on either side of it stays as it was
    const { entryRuntime } = require("./Architecture.ts") as typeof import("./Architecture.ts")
    const js = readFileSync(join(import.meta.dir, "architecture.js"), "utf8")
    expect(entryRuntime(js, true)).toBe(js)
    const cut = entryRuntime(js, false)
    expect(cut).not.toContain("entry points")
    expect(js.length - cut.length).toBe(/^[ \t]*\/\* entry points: \*\/\n[\s\S]*?^[ \t]*\/\* :entry points \*\/\n/m.exec(js)![0].length)
  })
})

describe("a board renames a change status's visible label (change-new, change-modified, change-removed)", () => {
  const CHANGES = readFileSync(join(import.meta.dir, "fixtures/changes.md"), "utf8")
  const planned = CHANGES.replace("template: architecture\n", "template: architecture\nchange-new: planified\n")
  const build = (s: string, name: string) => buildArchitecture(s, { out: join(tmpdir(), name), source: "labels.md", noDiagrams: true })

  test("unset keys: the tag, the legend, the chip and the filter say what they always said", () => {
    const html = build(CHANGES, "labels-default.html")
    expect(html).toContain("New in this design")
    expect(html).toContain("nothing new, no marks")
    expect(html).toContain('<span class="chg ch-new" title="new: this design adds it">new</span>')
    expect(html).not.toContain("planified")
    expect(containerDiagram(parseArchitecture(CHANGES), "app")!.source).toContain("<span class='c4ch'>new</span><br/><b>Query cache</b>")
  })

  test("change-new: planified reads planified in the box tag, the arrow tag, the legend, the filter, the chip and the Change line", () => {
    const d = parseArchitecture(planned)
    const { changeLabelsOf } = require("./parse.ts") as typeof import("./parse.ts")
    const fig = containerDiagram({ ...d, changeLabels: changeLabelsOf(d.frontmatter) }, "app")!
    expect(fig.source).toContain("<span class='c4ch'>planified</span><br/><b>Query cache</b>")
    expect(fig.source).toContain(`web -->|"reads through <span class='c4ch'>planified</span>"| cache`)
    expect(fig.source).not.toContain("c4ch'>new<")
    // the stored status never moves: the class and the changes list still say new
    expect(fig.source).toContain("  class cache ch_new")
    expect(fig.changes).toEqual(["new", "modified", "removed"])
    const html = build(planned, "labels-planified.html")
    expect(html).toContain("Planified</span>")
    expect(html).not.toContain("New in this design")
    expect(html).toContain("nothing planified, no marks")
    expect(html).toContain('<span class="chg ch-new" title="planified: this design adds it">planified</span>')
    expect(html).toContain('<dt>Change</dt><dd class="chgline">planified: this design adds it</dd>')
    // the other two statuses keep their words
    expect(html).toContain("Modified by this design")
    expect(html).toContain('<span class="chg ch-modified" title="modified: this design changes it">modified</span>')
  })

  test("the drawn map carries the label inside the box (a build with diagrams)", () => {
    const html = buildArchitecture(planned, { out: join(tmpdir(), "labels-drawn.html"), source: "labels.md" })
    expect(html).toMatch(/c4ch[^>]*>planified</)
    expect(html).not.toMatch(/c4ch[^>]*>new</)
  }, 60000)

  test("all three keys rename, a blank one is ignored, and the label is escaped", () => {
    const s = CHANGES.replace("template: architecture\n", 'template: architecture\nchange-new: proposed\nchange-modified: "reworked <b>"\nchange-removed: ""\n')
    const html = build(s, "labels-three.html")
    expect(html).toContain("Proposed</span>")
    expect(html).toContain("Reworked &lt;b&gt;</span>")
    expect(html).toContain("Removed by this design")
    expect(html).not.toContain("<b>reworked")
  })

  test("the CodeExplain maps keep their output when no label is given", () => {
    const m = parseArchitecture(CHANGES)
    const a = drawMaps({ components: m.components, relations: m.relations }, true)
    const b = drawMaps({ components: m.components, relations: m.relations, changeLabels: {} }, true)
    // the figure counters tick on every draw: they are the only difference between two draws of one model
    const same = (s: string) => s.replace(/nb-f\d+|data-fig="\d+"|~\d+/g, "#")
    expect(same(a.fig(a.context))).toBe(same(b.fig(b.context)))
    // each level and its legend is drawn once, in the level store, not in the map that shows it
    expect(same(a.store)).toBe(same(b.store))
    expect(a.store).toContain("New in this design")
  })

  test("the label reaches the level store and the phase layers: each level's legend and box tag, the map's filter", () => {
    const phased = readFileSync(join(import.meta.dir, "fixtures/phases.md"), "utf8").replace("template: architecture\n", "template: architecture\nchange-new: planified\n")
    const d = parseArchitecture(phased)
    const { changeLabelsOf } = require("./parse.ts") as typeof import("./parse.ts")
    const m = drawMaps({ ...d, changeLabels: changeLabelsOf(d.frontmatter) }, true)
    // the phase bar still rides on every map, and the stored status still drives the phase marks
    expect(m.bar).toContain('class="phbar"')
    const store = m.store
    expect(store).toContain('<template class="lvlsrc"')
    expect(store).toContain("Planified</span>")
    expect(store).not.toContain("New in this design")
    expect(m.fig(m.context)).toContain("nothing planified, no marks")
    expect(containerDiagram({ ...d, changeLabels: changeLabelsOf(d.frontmatter) }, "app")!.source).toContain("<span class='c4ch'>planified</span><br/><b>Query cache</b>")
    const html = build(phased, "labels-phases.html")
    expect(html).toMatch(/data-spec="cache" data-ph="1" data-pc="new"/)
    expect(html).toContain('<span class="chg ch-new" title="planified: this design adds it">planified</span>')
  })

  test("a drawn phased board carries the label inside the stored boxes, beside their phase marks", () => {
    const phased = readFileSync(join(import.meta.dir, "fixtures/phases.md"), "utf8").replace("template: architecture\n", "template: architecture\nchange-new: planified\n")
    const html = buildArchitecture(phased, { out: join(tmpdir(), "labels-phases-drawn.html"), source: "labels.md" })
    const at = html.indexOf('<div class="lvlstore"')
    expect(at).toBeGreaterThan(-1)
    const store = html.slice(at, html.indexOf("</template></div>", at))
    expect(store).toMatch(/c4ch[^>]*>planified</)
    expect(store).not.toMatch(/c4ch[^>]*>new</)
    expect(store).toMatch(/data-ph="\d" data-pc="new"/)
  }, 60000)
})

describe("a board with no decision to settle drops the decision furniture", () => {
  const build = (s: string, name: string) => buildArchitecture(s, { out: join(tmpdir(), name), source: "explore.md", noDiagrams: true })
  const none = src(SYS)
  const withAdr = FIXTURE

  test("no board-adrs block: no Decisions rail entry or section, no decision hint, no Traceability tab, link or section", () => {
    const html = build(none, "explore-none.html")
    for (const s of ['href="#decisions"', 'id="decisions"', "Pick on each decision card", 'data-view="trace"', 'data-view-link="trace"', 'id="trace"', "switch between the architecture and the traceability tab", "class=\"prog "]) expect(html).not.toContain(s)
    expect(html).toContain('<p class="hint">💬 thread on a component or an interface')
    expect(html).toContain('href="#specification"')
  })

  test("the page still runs: the runtime tolerates a missing traceability section", () => {
    const js = readFileSync(join(import.meta.dir, "architecture.js"), "utf8")
    expect(js).toContain('var tr = $("#trace")')
    expect(js).toContain('if (tr) tr.hidden')
  })

  test("a named requirements source keeps Traceability, with the matrix hint", () => {
    const html = build(none.replace("template: architecture\n", "template: architecture\nrequirements: docs/none.md\n"), "explore-reqs.html")
    expect(html).toContain('data-view="trace"')
    expect(html).toContain('id="trace"')
    expect(html).toContain("the matrix shows what carries each requirement")
    expect(html).not.toContain('id="decisions"')
    expect(html).not.toContain("Pick on each decision card")
  })

  test("a board with decisions keeps all of it", () => {
    const html = build(withAdr, "explore-adr.html")
    for (const s of ['href="#decisions"', 'id="decisions"', "Pick on each decision card", 'data-view="trace"', 'data-view-link="trace"', 'id="trace"']) expect(html).toContain(s)
  })

  test("order: naming decisions on a board without any draws no empty part", () => {
    const html = build(none.replace("template: architecture\n", "template: architecture\norder: decisions, specification\n"), "explore-order.html")
    expect(html).not.toContain('id="decisions"')
    expect(html).toContain('id="specification"')
  })
})

// the user, 2026-12-03 03:05: a decision settled in the source (`picked`) folds into the archive and is never an open answer
describe("a decided decision in the runtime", () => {
  const decided = () => runPage(buildArchitecture(FIXTURE.replace("touches: [db]", "touches: [db]\n  picked: 0"), { out: join(tmpdir(), "decided.html"), source: "arch.md", noDiagrams: true }), { pre: (w: any) => w.localStorage.setItem("brainstorm:decided.html:v1", JSON.stringify({ pick: { AD1: 1 }, note: { AD1: "kept in the browser" } })), url: "http://localhost/decided.html" })
  test("it never leaves in copy my answers, even with a pick and a note the browser kept from before", async () => {
    // control: the same browser state on the open card does leave, so the empty export below is the rule and not a missed key
    const open = await runPage(buildArchitecture(FIXTURE, { out: join(tmpdir(), "decided.html"), source: "arch.md", noDiagrams: true }), { pre: (w: any) => w.localStorage.setItem("brainstorm:decided.html:v1", JSON.stringify({ pick: { AD1: 1 }, note: { AD1: "kept in the browser" } })), url: "http://localhost/decided.html" })
    expect(open.brainstormAnswers()).toContain("kept in the browser")
    const w = await decided()
    expect(w.brainstormAnswers()).toBe("")
    expect(w.brainstormAnswers(true)).not.toContain("kept in the browser")
  })
  test("a click on its line unfolds it, its options stay unpickable, and the rail counts it decided", async () => {
    const w = await decided()
    const card = w.document.getElementById("AD1")
    expect(card.tagName).toBe("DETAILS")
    expect(card.open).toBe(false)
    card.open = true
    expect(card.querySelectorAll("button[data-opt]").length).toBe(0)
    expect(w.document.getElementById("adrProg").textContent).toBe("1/1 decided")
  })
  test("a link to the folded card unfolds it", async () => {
    const w = await decided()
    const a = w.document.createElement("a"); a.href = "#AD1"; w.document.body.appendChild(a)
    a.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(w.document.getElementById("AD1").open).toBe(true)
  })
})
