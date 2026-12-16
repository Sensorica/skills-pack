import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildIssues, graphSource, isIssuesSource, IssuesError, parseIssues } from "./Issues.ts"
import { topoOrder } from "./parse.ts"
import { drawnCounts, survivingMermaidColours } from "../shared/mermaidColours.ts"

const FIXTURE = readFileSync(join(import.meta.dir, "fixtures/widgets.md"), "utf8")
// eslint-disable-next-line @typescript-eslint/no-require-imports
const plan = require("./plan.js") as { build: (m: unknown, s: unknown) => any }

const FM = "---\ntemplate: issues\nrepo: acme/widgets\nboard: 3\nparent: 10\n---\n# T\n\nIntro.\n"
const EPICS = "```board-epics\n- id: E1\n  title: First\n  why: Because.\n- id: E2\n  title: Second\n```\n"
const issue = (id: string, extra = "", epic = "E1") => `- id: ${id}\n  title: Issue ${id}\n  epic: ${epic}\n  kind: feature\n  size: S\n  depends_on: []\n  body: |\n    **Problem.** Body of ${id}.\n${extra}`
const src = (issues: string, epics = EPICS) => `${FM}\n${epics}\n\`\`\`board-issues\n${issues}\`\`\`\n`
// I2 is written before I1 on purpose: the page must still show I1 first
const GOOD = src(issue("I3", "", "E2").replace("depends_on: []", "depends_on: [I2]") + issue("I2").replace("depends_on: []", "depends_on: [I1]") + issue("I1")) + "\n```board-questions\n- id: Q1\n  q: Which one?\n  options:\n    - Alpha\n    - Beta\n  lean: 1\n```\n"

describe("parse", () => {
  test("reads the fixture source: 3 epics, 8 issues, 1 question, the frontmatter passed through", () => {
    const d = parseIssues(FIXTURE)
    expect(d.epics.map((e) => e.id)).toEqual(["E1", "E2", "E3"])
    expect(d.issues.map((i) => i.id)).toEqual(["WI1", "WI2", "WI3", "WI4", "WI5", "WI6", "WI7", "WI8"])
    expect(d.questions.map((q) => q.id)).toEqual(["Q1"])
    expect([d.repo, d.board, d.parent]).toEqual(["acme/widgets", 4, 42])
    expect(d.frontmatter.lifecycle).toBe("project-management")
    expect(d.issues[3]).toMatchObject({ id: "WI4", epic: "E2", kind: "security", size: "L", depends_on: ["WI1", "WI3"] })
    expect(isIssuesSource(FIXTURE)).toBe(true)
  })

  test("reads milestone, refines and replaces when they are given", () => {
    const d = parseIssues(src(issue("I1", "  milestone: v1\n  refines: [12, 13]\n", "E1") + issue("I2", "", "E2"), EPICS.replace("why: Because.", "why: Because.\n  replaces: [7]")))
    expect(d.issues[0]).toMatchObject({ milestone: "v1", refines: [12, 13] })
    expect(d.epics[0]!.replaces).toEqual([7])
  })

  test("reads the assignees of an issue as logins, dropping a leading @, and none when absent", () => {
    const d = parseIssues(src(issue("I1", "  assignees: [Alice, \"@bob\"]\n", "E1") + issue("I2", "", "E2")))
    expect(d.issues[0]!.assignees).toEqual(["Alice", "bob"])
    expect(d.issues[1]!.assignees).toEqual([])
  })

  test("removes a duplicate login, case-insensitively, keeping the first", () => {
    const d = parseIssues(src(issue("I1", "  assignees: [Alice, \"@alice\", bob, ALICE]\n", "E1") + issue("I2", "", "E2")))
    expect(d.issues[0]!.assignees).toEqual(["Alice", "bob"])
  })

  const refuses: [string, string, RegExp][] = [
    ["a login that is not one", src(issue("I1", "  assignees: [bob.smith]\n") + issue("I2", "", "E2")), /board-issues at line \d+: I1: assignees has "bob.smith", which is not a GitHub login/],
    ["assignees that are not a list", src(issue("I1", "  assignees: me\n") + issue("I2", "", "E2")), /board-issues at line \d+: I1: assignees must be a list of GitHub logins/],
    ["an assignee that is not text", src(issue("I1", "  assignees: [me, 7]\n") + issue("I2", "", "E2")), /board-issues at line \d+: I1: assignees must be a list of GitHub logins/],
    ["an unknown field", src(issue("I1", "  owner: me\n") + issue("I2", "", "E2")), /board-issues at line \d+: item 1: unknown field `owner`/],
    ["an unknown kind", src((issue("I1") + issue("I2", "", "E2")).replace("kind: feature", "kind: rumour")), /board-issues at line \d+: I1: kind must be one of feature, security/],
    ["an unknown size", src((issue("I1") + issue("I2", "", "E2")).replace("size: S", "size: XL")), /board-issues at line \d+: I1: size must be one of S, M, L/],
    ["an id used twice", src(issue("I1") + issue("I1", "", "E2")), /board-issues at line \d+: I1 is used twice on this page/],
    ["an id shared by an epic and an issue", src(issue("E1") + issue("I2", "", "E2")), /E1 is used twice on this page/],
    ["an issue naming an epic the page does not have", src(issue("I1") + issue("I2", "", "E2") + issue("I3", "", "E9")), /board-issues at line \d+: I3: epic E9 is not an epic on this page/],
    ["a dependency naming an id the page does not have", src(issue("I1").replace("depends_on: []", "depends_on: [ghost]") + issue("I2", "", "E2")), /board-issues at line \d+: I1: depends_on ghost, which is not an issue on this page/],
    ["a dependency cycle, naming the cycle", src(issue("I1").replace("depends_on: []", "depends_on: [I2]") + issue("I2", "", "E2").replace("depends_on: []", "depends_on: [I1]")), /dependency cycle: I1 → I2 → I1/],
    ["an issue depending on itself", src(issue("I1").replace("depends_on: []", "depends_on: [I1]") + issue("I2", "", "E2")), /dependency cycle: I1 → I1/],
    ["an epic with no issue", src(issue("I1") + issue("I2", "", "E2"), EPICS + "\n```board-epics\n- id: E3\n  title: Empty\n```\n"), /board-epics at line \d+: E3: an epic holds at least one issue/],
    ["a block of another template", src(issue("I1") + issue("I2", "", "E2")) + "\n```board-stickies\n- title: x\n```\n", /board-stickies at line \d+: not used on an issues page/],
    ["a bad question lean", GOOD.replace("lean: 1", "lean: 5"), /board-questions at line \d+: Q1: lean must be an option index/],
  ]
  for (const [what, source, why] of refuses) test(`refuses ${what}, naming the block and line`, () => {
    expect(() => parseIssues(source)).toThrow(IssuesError)
    expect(() => parseIssues(source)).toThrow(why)
  })

  test("refuses a source with no repo or no board", () => {
    expect(() => parseIssues(GOOD.replace("repo: acme/widgets\n", ""))).toThrow(/repo is required/)
    expect(() => parseIssues(GOOD.replace("board: 3\n", ""))).toThrow(/board is required/)
  })
})

describe("dependency order", () => {
  test("every issue comes after what it depends on, ties in source order", () => {
    const order = topoOrder([
      { id: "C", depends_on: ["B"] },
      { id: "A", depends_on: [] },
      { id: "B", depends_on: ["A"] },
      { id: "D", depends_on: [] },
    ])
    expect(order).toEqual(["A", "B", "C", "D"])
  })

  test("an independent issue keeps its source place before a later chain", () => {
    expect(topoOrder([{ id: "X", depends_on: [] }, { id: "B", depends_on: ["A"] }, { id: "A", depends_on: [] }])).toEqual(["X", "A", "B"])
  })

  test("a three-issue cycle is named whole", () => {
    expect(() => topoOrder([{ id: "A", depends_on: ["C"] }, { id: "B", depends_on: ["A"] }, { id: "C", depends_on: ["B"] }])).toThrow(/dependency cycle: A → C → B → A/)
  })

  test("the fixture orders every issue after its dependencies", () => {
    const d = parseIssues(FIXTURE)
    const order = topoOrder(d.issues)
    for (const i of d.issues) for (const dep of i.depends_on) expect(order.indexOf(dep)).toBeLessThan(order.indexOf(i.id))
  })
})

describe("the graph source", () => {
  test("a node is named by its index, labelled with its id, and an arrow runs from what comes first", () => {
    const g = graphSource(parseIssues(GOOD).epics, parseIssues(GOOD).issues)
    // GOOD lists I3, I2, I1: nodes are named by that index, never by the issue id
    expect(g).toContain("n_2 --> n_1")
    expect(g).toContain("n_1 --> n_0")
    expect(g).toMatch(/^\s+n_2\["<b>I1<\/b><br\/>Issue I1"\]$/m)
    expect(g).toMatch(/subgraph ep_0\["First"\]/)
    expect(graphSource([{ id: "E1", title: 'A "q" <b>' }], [{ ...parseIssues(GOOD).issues[0]!, epic: "E1", title: 'T "x" <i>' }])).toContain('"<b>I3</b><br/>T #quot;x#quot; #lt;i#gt;"')
  })
})

// The page in a DOM with its inline scripts run, and a stand-in SVG per diagram that carries the node ids
// Mermaid gives (`…-flowchart-<id>-<n>`), so the click is tested without the renderer.
async function runPage(html: string) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url: "http://localhost/page.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  for (const pre of [...w.document.querySelectorAll(".fig pre.m-src")]) {
    const ids = [...pre.textContent.matchAll(/^\s+([A-Za-z][A-Za-z0-9_]*)[\[(]/gm)].map((m: any) => m[1])
    pre.outerHTML = `<div class="m-light"><svg>${ids.map((id: string, i: number) => `<g id="bsvg-1-default-flowchart-${id}-${i}"><rect></rect></g>`).join("")}</svg></div>`
  }
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}
const build = (s: string) => buildIssues(s, { out: join(tmpdir(), "issues.html"), source: "issues.md", noDiagrams: true })
const page = (s = GOOD) => runPage(build(s))
/** a page whose milestone list was read from a stand-in GitHub holding these milestones */
// each call reads its own milestones: a page of its own, so the minute-long milestones cache of another call never stands in
const withMilestones = (titles: string[], s = GOOD) => runPage(buildIssues(s, { out: join(mkdtempSync(join(tmpdir(), "issues-ms-")), "issues.html"), source: "issues.md", noDiagrams: true, forge: () => ({ at: new Date().toISOString(), issues: {}, milestones: titles.map((title) => ({ title, description: "", state: "open" })), project: null }) }))
/** an issue's graph node: Issues.ts names it n_<k> after its index in the model */
const nodeOf = (w: any, id: string) => w.document.querySelector(`#graph g[id*="-flowchart-n_${w.ISSUES_MODEL.issues.findIndex((i: any) => i.id === id)}-"]`)
const click = (w: any, sel: string) => w.document.querySelector(sel).dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
const verdict = (w: any, id: string, v: string) => click(w, `#iss-${id} .verdict [data-v="${v}"]`)
const type = (w: any, el: any, value: string) => { el.value = value; el.dispatchEvent(new w.Event("input", { bubbles: true })) }

describe("the page", () => {
  test("speaks the Live contract, shows no error, and answers with an empty string before anything changed", async () => {
    const w = await page()
    expect(!!w.document.querySelector(".bar #copyAll") && !!w.document.getElementById("saved")).toBe(true)
    expect(w.BRAINSTORM_KEY).toBe("brainstorm:issues.html")
    expect(typeof w.brainstormAnswers).toBe("function")
    expect(w.brainstormAnswers()).toBe("")
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
    expect(w.document.querySelector(".bar button.name[data-top]").textContent).toBe("T")
  })

  test("three views in the bar, Backlog by default; the others switch", async () => {
    const w = await page()
    expect([...w.document.querySelectorAll(".views button")].map((b: any) => b.dataset.view)).toEqual(["backlog", "graph", "questions"])
    expect(w.document.getElementById("backlog").hidden).toBe(false)
    expect(w.document.getElementById("graph").hidden).toBe(true)
    click(w, '.views [data-view="graph"]')
    expect([w.document.getElementById("backlog").hidden, w.document.getElementById("graph").hidden, w.document.getElementById("questions").hidden]).toEqual([true, false, true])
    click(w, '.views [data-view="questions"]')
    expect(w.document.getElementById("questions").hidden).toBe(false)
  })

  test("rows are grouped by epic and every issue comes after what it depends on", async () => {
    const w = await page()
    const groups = [...w.document.querySelectorAll(".epic")].map((e: any) => [e.dataset.epic, [...e.querySelectorAll(".row")].map((r: any) => r.dataset.id)])
    expect(groups).toEqual([["E1", ["I1", "I2"]], ["E2", ["I3"]]])
    const row = w.document.getElementById("iss-I2")
    expect([...row.querySelectorAll(".chip")].map((c: any) => c.textContent)).toEqual(expect.arrayContaining(["feature", "S", "after I1"]))
    expect(w.document.querySelector("[data-count='E1']").textContent).toBe("0/2")
  })

  test("a verdict is unset until picked, and the same one again clears it", async () => {
    const w = await page()
    const on = () => [...w.document.querySelectorAll("#iss-I1 .verdict button.on")].map((b: any) => b.dataset.v)
    expect(on()).toEqual([])
    verdict(w, "I1", "create")
    expect(on()).toEqual(["create"])
    verdict(w, "I1", "later")
    expect(on()).toEqual(["later"])
    verdict(w, "I1", "later")
    expect(on()).toEqual([])
  })

  test("the rail counter is tinted warn until every issue has a verdict, ok after", async () => {
    const w = await page()
    const b = w.document.getElementById("issProg")
    expect([b.textContent.trim(), b.classList.contains("warn"), b.classList.contains("ok")]).toEqual(["0/3 decided", true, false])
    verdict(w, "I1", "create"); verdict(w, "I2", "later")
    expect([b.textContent.trim(), b.classList.contains("warn")]).toEqual(["2/3 decided", true])
    expect(w.document.querySelector("[data-count='E1']").textContent).toBe("2/2")
    verdict(w, "I3", "skip")
    expect([b.textContent.trim(), b.classList.contains("warn"), b.classList.contains("ok")]).toEqual(["3/3 decided", false, true])
    verdict(w, "I3", "skip")
    expect(b.classList.contains("warn")).toBe(true)
  })

  test("the counter says tranchées on a French page", async () => {
    const w = await page(GOOD.replace("board: 3", "board: 3\nlang: fr"))
    expect(w.document.getElementById("issProg").textContent).toContain("tranchées")
  })

  // 2026-11-23: a 1196px screenshot in a step body overflowed the ~480px panel, uncropped only by its natural size, and
  // no click opened it: the page carried no `.md-img` rules and the viewer armed only the figures present at load.
  test("an image in a body opens in the panel wrapped as on a board, fitted by the page's CSS, and zooms on a click", async () => {
    const html = build(GOOD.replace("Body of I1.", "Body of I1.\n\n    ![the capture](shot.png)"))
    expect(html).toMatch(/\.md-img img\{display:block;max-width:100%;height:auto/)
    expect(html).toMatch(/\.md-img\{display:inline-block;max-width:100%/)
    const w = await runPage(html)
    click(w, "#iss-I1")
    const span = w.document.querySelector("#panel .pbody .md-img")
    expect(span).not.toBeNull()
    expect(span.hasAttribute("data-zoom")).toBe(true)
    expect(span.querySelector('img[src="shot.png"]')).not.toBeNull()
    // armed by the shared viewer although the panel drew it after load
    await new Promise((r) => setTimeout(r, 0))
    expect(span.getAttribute("role")).toBe("button")
    span.dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.getElementById("dv").classList.contains("on")).toBe(true)
    expect(w.document.querySelector("#dv .dv-cam img[src='shot.png']")).not.toBeNull()
  })

  test("a click on a row opens the panel with the body rendered and raw HTML escaped", async () => {
    const w = await page(GOOD.replace("Body of I1.", "Body of I1 <script>alert(1)</script> and `code`."))
    expect(w.document.getElementById("panel").hidden).toBe(true)
    click(w, "#iss-I1")
    const p = w.document.getElementById("panel")
    expect(p.hidden).toBe(false)
    expect(p.querySelector("h3").textContent).toContain("Issue I1")
    expect(p.querySelector(".pbody strong").textContent).toBe("Problem.")
    expect(p.querySelector(".pbody script")).toBeNull()
    expect(p.querySelector(".pbody").innerHTML).toContain("&lt;script&gt;")
    expect(p.querySelector(".pbody code").textContent).toBe("code")
    expect(p.querySelector('.thr-mount[data-anchor="i:I1"] textarea.thr-in')).not.toBeNull()
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(p.hidden).toBe(true)
  })

  test("a dependency chip opens the issue it names", async () => {
    const w = await page()
    click(w, '#iss-I2 [data-dep="I1"]')
    expect(w.document.querySelector("#panel h3").textContent).toContain("Issue I1")
  })

  test("a rewrite appears as your wording in the row and the panel, and leaves in the answers", async () => {
    const w = await page()
    click(w, "#iss-I1")
    click(w, "#panel [data-edit]")
    expect(w.document.querySelector("#panel .editor").hidden).toBe(false)
    expect(w.document.querySelector("#panel .ed-body").value).toContain("Body of I1.")
    type(w, w.document.querySelector("#panel .ed-title"), "My own title")
    type(w, w.document.querySelector("#panel .ed-body"), "My own words.")
    expect(w.document.querySelector("#iss-I1 .rtitle").textContent).toBe("My own title")
    expect(w.document.querySelector("#iss-I1 .mine").hidden).toBe(false)
    expect(w.document.querySelector("#panel .mine-label").textContent).toBe("your wording")
    expect(w.document.querySelector("#panel .yours").textContent).toBe("My own words.")
    const a = w.brainstormAnswers()
    expect(a).toContain("## Rewordings")
    expect(a).toContain("- **I1** reworded\n  title: My own title\n  text:\n  > My own words.")
    // writing the draft back clears the rewording
    type(w, w.document.querySelector("#panel .ed-title"), "Issue I1")
    type(w, w.document.querySelector("#panel .ed-body"), "**Problem.** Body of I1.")
    expect(w.document.querySelector("#iss-I1 .mine").hidden).toBe(true)
    expect(w.brainstormAnswers()).toBe("")
  })

  test("a milestone picked in the panel's list shows on the row and leaves in the answers", async () => {
    const w = await withMilestones(["v1", "v2"])
    click(w, "#iss-I2")
    type(w, w.document.querySelector("#panel .ms-in"), "v2")
    expect(w.document.querySelector("#iss-I2 .ms").textContent).toBe("v2")
    expect(w.brainstormAnswers()).toContain("- **I2** Issue I2: milestone v2")
  })

  test("assignees typed in the panel show on the row, reach the plan and leave in the answers", async () => {
    const w = await page()
    click(w, "#iss-I2")
    type(w, w.document.querySelector("#panel .as-in"), "Alice, @bob")
    expect(w.document.querySelector("#iss-I2 .as-chip").textContent).toBe("@Alice@bob")
    expect(w.brainstormAnswers()).toContain("- **I2** Issue I2: assignees @Alice, @bob")
    verdict(w, "I2", "create")
    expect(w.__issuesPlan().issues[0].assignees).toEqual(["Alice", "bob"])
  })

  test("emptying the box of an issue whose source has assignees exports an empty list", async () => {
    const w = await page(src(issue("I1", "  assignees: [bob]\n") + issue("I2", "", "E2")))
    click(w, "#iss-I1")
    expect(w.document.querySelector("#panel .as-in").value).toBe("bob")
    type(w, w.document.querySelector("#panel .as-in"), "")
    verdict(w, "I1", "create")
    expect(w.__issuesPlan().issues[0].assignees).toEqual([])
    expect(w.brainstormAnswers()).toContain("- **I1** Issue I1: assignees none")
  })

  test("retyping a source login in another case is no change: nothing leaves in the answers", async () => {
    const w = await page(src(issue("I1", "  assignees: [Alice]\n") + issue("I2", "", "E2")))
    click(w, "#iss-I1")
    type(w, w.document.querySelector("#panel .as-in"), "alice")
    expect(w.brainstormAnswers()).not.toContain("assignees")
    verdict(w, "I1", "create")
    expect(w.__issuesPlan().issues[0].assignees).toEqual(["Alice"])
  })

  test("a kept issue depending on a skipped one is flagged on its row and its graph node", async () => {
    const w = await page()
    click(w, '.views [data-view="graph"]')
    const node = (id: string) => nodeOf(w, id)
    verdict(w, "I3", "create")
    expect(w.document.querySelector("#iss-I3 .flag").hidden).toBe(true)
    verdict(w, "I2", "skip")
    expect(w.document.querySelector("#iss-I3 .flag").hidden).toBe(false)
    expect(w.document.querySelector("#iss-I3 .flag").textContent).toContain("I2")
    expect(w.document.getElementById("iss-I3").classList.contains("flagged")).toBe(true)
    expect(node("I3").classList.contains("flag")).toBe(true)
    expect(node("I3").classList.contains("v-create")).toBe(true)
    expect(node("I2").classList.contains("v-skip")).toBe(true)
    expect(node("I2").classList.contains("flag")).toBe(false)
    // a later issue on top of a skipped one is filed too, so it is flagged as well (pm#112)
    verdict(w, "I3", "later")
    expect(w.document.getElementById("iss-I3").classList.contains("flagged")).toBe(true)
    expect(node("I3").classList.contains("flag")).toBe(true)
    // skipping it clears the flag: nothing it waits on matters any more
    verdict(w, "I3", "skip")
    expect(w.document.getElementById("iss-I3").classList.contains("flagged")).toBe(false)
  })

  test("a click on a graph node opens its panel and never the viewer", async () => {
    const w = await page()
    let reached = 0
    nodeOf(w, "I2").closest(".fig").addEventListener("click", () => reached++)
    nodeOf(w, "I2").querySelector("rect").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.getElementById("panel").hidden).toBe(false)
    expect(w.document.querySelector("#panel h3").textContent).toContain("Issue I2")
    expect(w.document.body.classList.contains("dv-open")).toBe(false)
    expect(reached).toBe(0)
  })

  test("the questions are cards with one pick and a thread each; only a pick leaves in the answers", async () => {
    const w = await page()
    expect(w.document.querySelectorAll(".q")).toHaveLength(1)
    expect(w.document.querySelector('.q .thr-mount[data-anchor="q:Q1"] textarea.thr-in')).not.toBeNull()
    click(w, '#q-Q1 .opts button[data-opt="0"]')
    expect(w.brainstormAnswers()).toContain("- **Q1** Which one?\n  pick: Alpha (my lean was Beta)")
    click(w, '#q-Q1 .opts button[data-opt="0"]')
    expect(w.brainstormAnswers()).toBe("")
  })

  test("the answers carry only what changed: verdicts, and a thread note", async () => {
    const w = await page()
    verdict(w, "I1", "create")
    click(w, "#iss-I1")
    const box = w.document.querySelector("#panel textarea.thr-in")
    type(w, box, "Why is this an L and not an M?")
    click(w, "#panel .thr-btn")
    const a = w.brainstormAnswers()
    expect(a).toContain("## Verdicts\n\n- **I1** Issue I1: create")
    expect(a).not.toContain("I2")
    expect(a).toContain("Why is this an L and not an M?")
  })

  test("Ctrl+Shift+Enter in a thread box reaches the page's copy my answers, and sends no thread action (#282)", async () => {
    const w = await page()
    const copied: string[] = []
    Object.defineProperty(w.navigator, "clipboard", { value: { writeText: (t: string) => { copied.push(t); return Promise.resolve() } }, configurable: true })
    verdict(w, "I1", "create")
    click(w, "#iss-I1")
    const box = w.document.querySelector("#panel textarea.thr-in")
    type(w, box, "kept as a draft")
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    expect(copied).toHaveLength(1)
    expect(copied[0]).toContain("- **I1** Issue I1: create")
    expect(copied[0]).not.toContain("kept as a draft")
    expect(box.value).toBe("kept as a draft")
    // Cmd+Shift+Enter, on macOS, copies too
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    expect(copied).toHaveLength(2)
    expect(copied[1]).not.toContain("kept as a draft")
  })
})

describe("the apply plan", () => {
  // the line and its scope come from the repository's own .local/state/disclosure.json (pr/PR.ts), never
  // from the built-in default, so these tests read the same in any copy of the skill
  const LINE = "> **Drafted with an assistant.** Reviewed and posted by a maintainer."
  const SMALL = (repo: string) => GOOD.replace("repo: acme/widgets", `repo: ${repo}`)
  const REPO = mkdtempSync(join(tmpdir(), "issues-disclosure-"))
  execFileSync("git", ["init", "-q", REPO])
  mkdirSync(join(REPO, ".local", "state"), { recursive: true })
  writeFileSync(join(REPO, ".local", "state", "disclosure.json"), JSON.stringify({ text: LINE, scope: ["acme"] }))
  const inRepo = (s: string) => buildIssues(s, { out: join(REPO, ".local", "d.html"), source: "d.md", noDiagrams: true })
  const M = {
    repo: "acme/widgets", board: 3, parent: 10, order: ["A", "B", "C", "D"], disclosure: LINE,
    issues: [
      { id: "C", title: "Third", body: "Body C.", epic: "E2", kind: "security", size: "L", milestone: "v1", depends_on: ["B"] },
      { id: "A", title: "First", body: "Body A.", epic: "E1", kind: "feature", size: "S", depends_on: [] },
      { id: "B", title: "Second", body: "Body B.", epic: "E1", kind: "infra", size: "M", depends_on: ["A"] },
      { id: "D", title: "Fourth", body: "Body D.", epic: "E2", kind: "design", size: "S", depends_on: [] },
    ],
  }

  test("the line comes from the model: a repository outside the disclosure scope gets bodies with no line", () => {
    const p = plan.build({ ...M, disclosure: "" }, { verdict: { A: "create" } })
    expect(p.issues[0].body).toBe("Body A.")
  })

  test("the page's model carries the repository's disclosure, and none for a repository outside its scope", () => {
    const at = (repo: string) => /window\.ISSUES_MODEL=(\{[\s\S]*?\});(?:window|<\/script>)/.exec(inRepo(SMALL(repo)))![1]!
    expect(JSON.parse(at("acme/widgets")).disclosure).toBe(LINE)
    expect(JSON.parse(at("someone-else/thing")).disclosure).toBe("")
  })

  test("has the agreed shape, only create and later in, in dependency order", () => {
    const p = plan.build(M, { verdict: { C: "create", A: "later", B: "skip" } })
    expect(Object.keys(p)).toEqual(["repo", "board", "parent", "issues"])
    expect([p.repo, p.board, p.parent]).toEqual(["acme/widgets", 3, 10])
    expect(p.issues.map((i: any) => i.id)).toEqual(["A", "C"])
    expect(Object.keys(p.issues[0])).toEqual(["id", "title", "body", "epic", "kind", "size", "milestone", "assignees", "depends_on", "verdict", "reworded"])
    expect(p.issues[1]).toMatchObject({ id: "C", epic: "E2", kind: "security", size: "L", milestone: "v1", depends_on: ["B"], verdict: "create", reworded: false })
    expect(p.issues[0]).toMatchObject({ milestone: null, verdict: "later" })
  })

  test("an empty plan when nothing is kept, and a null parent when the source has none", () => {
    expect(plan.build({ ...M, parent: undefined }, { verdict: { A: "skip" } })).toEqual({ repo: "acme/widgets", board: 3, parent: null, issues: [] })
  })

  test("a body the reader did not rewrite opens with the disclosure line", () => {
    const p = plan.build(M, { verdict: { A: "create" } })
    expect(p.issues[0].body).toBe(`${LINE}\n\nBody A.`)
    expect(p.issues[0].reworded).toBe(false)
  })

  test("a rewritten body carries no disclosure line", () => {
    const p = plan.build(M, { verdict: { A: "create", B: "create" }, reword: { A: { body: "My own words." } } })
    expect(p.issues[0].body).toBe("My own words.")
    expect(p.issues[0].reworded).toBe(true)
    // the next issue is untouched
    expect(p.issues[1].body.startsWith(LINE)).toBe(true)
  })

  test("a rewritten title alone keeps the disclosure on the draft's body", () => {
    const p = plan.build(M, { verdict: { A: "create" }, reword: { A: { title: "Mine" } } })
    expect(p.issues[0]).toMatchObject({ title: "Mine", reworded: true })
    expect(p.issues[0].body).toBe(`${LINE}\n\nBody A.`)
  })

  test("a milestone set by the reader replaces the draft's, and an empty one clears it", () => {
    const p = plan.build(M, { verdict: { C: "create", A: "create" }, milestone: { C: "v9", A: "" } })
    expect([p.issues[0].milestone, p.issues[1].milestone]).toEqual([null, "v9"])
  })

  test("assignees: the source's list rides along, and the reader's box replaces it, an empty box clearing it", () => {
    const withA = { ...M, issues: M.issues.map((i) => (i.id === "C" ? { ...i, assignees: ["bob"] } : i)) }
    const kept = plan.build(withA, { verdict: { A: "create", C: "create" } })
    expect([kept.issues[0].assignees, kept.issues[1].assignees]).toEqual([[], ["bob"]])
    const own = plan.build(withA, { verdict: { A: "create", C: "create" }, assignees: { A: "@alice, bob ,alice", C: "" } })
    expect([own.issues[0].assignees, own.issues[1].assignees]).toEqual([["alice", "bob"], []])
  })

  test("logins: strips every leading @, trims, drops blanks and duplicates (case-insensitive, first kept)", () => {
    expect(plan.logins("bob.smith, @@x, alice, Alice")).toEqual(["bob.smith", "x", "alice"])
    expect(plan.logins("  , ,")).toEqual([])
  })

  test("build refuses a login that is not one, naming the issue and the login", () => {
    expect(() => plan.build(M, { verdict: { A: "create" }, assignees: { A: "alice, bob.smith" } })).toThrow(/^A: "bob\.smith" is not a GitHub login/)
    expect(() => plan.build(M, { verdict: { A: "create" }, assignees: { A: "-x" } })).toThrow(/A: "-x" is not a GitHub login/)
  })

  test("the page builds the plan from the model and the reader's choices", async () => {
    const w = await runPage(inRepo(SMALL("acme/gadgets")))
    verdict(w, "I3", "create"); verdict(w, "I1", "later"); verdict(w, "I2", "skip")
    click(w, "#iss-I1"); click(w, "#panel [data-edit]")
    type(w, w.document.querySelector("#panel .ed-body"), "Reworded by the reader.")
    let got: { name: string; text: string } | null = null
    w.IssuesDownload = (name: string, text: string) => { got = { name, text } }
    click(w, "#planJson")
    expect(got!.name).toBe("plan.json")
    const p = JSON.parse(got!.text)
    expect(p.issues.map((i: any) => [i.id, i.verdict])).toEqual([["I1", "later"], ["I3", "create"]])
    expect(p.issues[0].body).toBe("Reworded by the reader.")
    expect(p.issues[1].body.startsWith(LINE + "\n\n")).toBe(true)
    expect(p.issues[1].depends_on).toEqual(["I2"])
    expect([p.repo, p.board, p.parent]).toEqual(["acme/gadgets", 3, 10])
  })
})

describe("the fixture source", () => {
  test("builds a board of 3 epics, 8 rows and 1 question", async () => {
    const w = await runPage(buildIssues(FIXTURE, { out: join(tmpdir(), "widgets.html"), source: "widgets.md", noDiagrams: true }))
    expect(w.document.querySelectorAll(".epic")).toHaveLength(3)
    expect(w.document.querySelectorAll(".row")).toHaveLength(8)
    expect(w.document.querySelectorAll(".q")).toHaveLength(1)
    expect(w.document.getElementById("issProg").textContent.trim()).toBe("0/8 decided")
    // WI4 needs WI1 and WI3: it is listed after both, and WI7 after WI4, WI5 and WI6
    const ids = [...w.document.querySelectorAll(".row")].map((r: any) => r.dataset.id)
    expect(ids.indexOf("WI4")).toBeGreaterThan(ids.indexOf("WI3"))
    expect(ids.indexOf("WI7")).toBeGreaterThan(Math.max(ids.indexOf("WI4"), ids.indexOf("WI5"), ids.indexOf("WI6")))
    expect(w.document.querySelector(".kicker").textContent).toBe("Project Management")
  })
})

// pm#112: a source is text someone else may have written. Every place it reaches the page is escaped, and
// an item id can never become one of the page's own element ids.
describe("a hostile source", () => {
  const HOSTILE = GOOD
    .replace("title: Issue I1", 'title: "<img src=x onerror=alert(1)>"')
    .replace("  depends_on: []\n  body: |\n    **Problem.** Body of I1.", '  milestone: "\\"><img src=x onerror=alert(2)>"\n  depends_on: []\n  body: |\n    **Problem.** Body of I1.')
    .replace("  lean: 1\n", '  lean: 1\n  why: "\\" onmouseover=\\"alert(3)"\n')
  const imgs = (w: any) => w.document.querySelectorAll("img[onerror], [onmouseover]").length

  test("a title, a milestone and a lean's why reach the page as text, never as markup", async () => {
    // the served markup, before any script repaints it: a page with scripts off shows exactly this
    expect(build(HOSTILE)).not.toMatch(/<img src=x/)
    const w = await page(HOSTILE)
    expect(imgs(w)).toBe(0)
    expect(w.document.querySelector("#iss-I1 .rtitle").textContent).toContain("<img")
    expect(w.document.querySelector("#iss-I1 .ms").textContent).toContain("<img")
    expect(w.document.querySelector("#q-Q1 .lean").getAttribute("title")).toContain("onmouseover")
    click(w, "#iss-I1")
    expect(imgs(w)).toBe(0)
  })

  test("what the reader types or picks is escaped on the row and in the panel", async () => {
    const w = await withMilestones(["<u>v9</u>"])
    click(w, "#iss-I1"); click(w, "#panel [data-edit]")
    type(w, w.document.querySelector("#panel .ed-title"), "<b>bold</b>")
    type(w, w.document.querySelector("#panel .ed-body"), "<i>mine</i>")
    type(w, w.document.querySelector("#panel .ms-in"), "<u>v9</u>")
    click(w, "#iss-I1")
    expect(w.document.querySelectorAll("#iss-I1 b, #iss-I1 u, #panel b.x, #panel i, #panel u").length).toBe(0)
    expect(w.document.querySelector("#iss-I1 .ms").textContent).toBe("<u>v9</u>")
    expect(w.document.querySelector("#panel .yours").textContent).toBe("<i>mine</i>")
  })

  test("an id that is not a plain name is refused before it reaches the graph", () => {
    for (const bad of ['A"] --> B', "x<y", "a b", "trailing-", "-lead"]) {
      // quoted, so the YAML reads it and the id rule is what refuses it
      const q = JSON.stringify(bad)
      expect(() => parseIssues(GOOD.replace("- id: I1", `- id: ${q}`).replace("depends_on: [I1]", `depends_on: [${q}]`))).toThrow(/an id is a letter/)
    }
    // a hyphen inside an id is a plain name (pm#112), and the graph never sees it raw
    const d = parseIssues(GOOD.replaceAll("I1", "G-A1"))
    expect(graphSource(d.epics, d.issues)).not.toMatch(/^\s+G-A1/m)
  })

  test("issues named like the page's own parts take none of them over", async () => {
    const w = await page(GOOD.replaceAll("I1", "questions").replaceAll("I2", "comment").replaceAll("I3", "panel"))
    click(w, '.views [data-view="questions"]')
    expect(w.document.getElementById("questions").hidden).toBe(false)
    expect(w.document.getElementById("iss-questions").hidden).toBe(false)
    type(w, w.document.getElementById("comment"), "A closing word.")
    expect(w.brainstormAnswers()).toContain("A closing word.")
    click(w, "#iss-comment")
    expect(w.document.getElementById("panel").hidden).toBe(false)
  })

  test("a draft's panel shows the disclosure its filed body opens with; the reader's own text does not", async () => {
    const REPO = mkdtempSync(join(tmpdir(), "issues-disc-"))
    execFileSync("git", ["init", "-q", REPO])
    mkdirSync(join(REPO, ".local", "state"), { recursive: true })
    writeFileSync(join(REPO, ".local", "state", "disclosure.json"), JSON.stringify({ text: "> **Drafted with an assistant.**", scope: ["acme"] }))
    const w = await runPage(buildIssues(GOOD, { out: join(REPO, ".local", "d.html"), source: "d.md", noDiagrams: true }))
    click(w, "#iss-I1")
    expect(w.document.querySelector("#panel .disc").textContent).toBe("Drafted with an assistant.")
    click(w, "#panel [data-edit]")
    type(w, w.document.querySelector("#panel .ed-body"), "All mine.")
    click(w, "#iss-I1")
    expect(w.document.querySelector("#panel .disc")).toBeNull()
  })

  test("only the frontmatter names the template: a body line reading template: pr leaves a brainstorm a brainstorm", () => {
    const dir = mkdtempSync(join(tmpdir(), "issues-fm-"))
    const f = join(dir, "b.md")
    writeFileSync(f, "---\ntitle: B\n---\n# B\n\n## Z\n\ntemplate: pr\n\n```board-stickies\n- title: one\n  kind: fact\n```\n")
    execFileSync("bun", [join(import.meta.dir, "..", "Board.ts"), f, "--no-diagrams", "--no-sketch"], { stdio: "ignore" })
    expect(existsSync(join(dir, "b.board.html"))).toBe(true)
    expect(existsSync(join(dir, "b.html"))).toBe(false)
  })
})

// The graph is drawn by Mermaid, whose themes paint nodes, edges and arrowheads in their own colours (#333,
// #ECECFF, #9370DB in the light theme), by stylesheet and by attribute on the hand-drawn paths. A board on a
// dark project theme then drew #333 on rgb(36,44,70). The claim is universal: every colour Mermaid
// gives a drawn element is overridden by an issues.css rule that matches it, and what it is overridden with
// reads in both default palettes.
describe("the graph's colours come from the board's theme, never from Mermaid's", () => {
  const CSS = readFileSync(join(import.meta.dir, "issues.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")
  const RULES = [...CSS.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), decls: m[2]! }))

  test("every colour Mermaid paints on a node, an edge or a marker is overridden, in the light and the dark SVG", async () => {
    const html = buildIssues(FIXTURE, { out: join(tmpdir(), "issues-graph.html"), source: "widgets.md" })
    const { Window } = await import("happy-dom")
    const drawn = drawnCounts(html, Window)
    expect([drawn.nodes > 0, drawn.links > 0, drawn.markers > 0]).toEqual([true, true, true])
    expect(survivingMermaidColours(html, [readFileSync(join(import.meta.dir, "issues.css"), "utf8")], Window)).toEqual([])
  }, 60_000)

  test("a shape's hatch (rough.js draws a fill as strokes, its first path) takes the fill on a node and vanishes on a cluster", async () => {
    const html = buildIssues(FIXTURE, { out: join(tmpdir(), "issues-hatch.html"), source: "widgets.md" })
    const { Window } = await import("happy-dom")
    const w = new Window() as any
    const svg = /<div class="m-dark">(<svg[\s\S]*?<\/svg>)/.exec(html)![1]!
    w.document.body.innerHTML = `<div class="fig"></div>`
    w.document.querySelector(".fig").appendChild(w.document.importNode(new w.DOMParser().parseFromString(svg, "image/svg+xml").documentElement, true))
    // the rules that set a stroke here share one specificity (0,2,2), so the last in the file is the one painted
    const stroke = (el: any) => RULES.filter((r) => /stroke\s*:[^;]*!important/.test(r.decls) && !/\.v-|\.flag/.test(r.sel) && (() => { try { return el.matches(r.sel) } catch { return false } })()).map((r) => /stroke\s*:\s*([^;!]+)/.exec(r.decls)![1]!.trim()).at(-1)
    const hatch = (g: any) => { const p = [...g.querySelectorAll(":scope > g > path, :scope > path")]; return p.length === 2 ? p[0] : null }
    const nodes = [...w.document.querySelectorAll(".fig svg .rough-node")].map(hatch).filter(Boolean)
    const clusters = [...w.document.querySelectorAll(".fig svg .cluster")].map(hatch).filter(Boolean)
    expect([nodes.length > 0, clusters.length > 0]).toEqual([true, true])
    const fill = /fill\s*:\s*([^;!]+)/.exec(RULES.find((r) => /:is\(\.node,\.rough-node\) :is\(/.test(r.sel))!.decls)![1]!.trim()
    expect([...new Set(nodes.map(stroke))]).toEqual([fill])
    expect([...new Set(clusters.map(stroke))]).toEqual(["transparent"])
  }, 60_000)

  // The zoom viewer clones the visible SVG into .dv-cam, outside .fig, so rules scoped to .fig alone left the zoomed
  // graph in Mermaid's own dark theme (#1f2020 nodes, #ccc strokes, a thick hatch across every cluster title) with
  // no verdict colour and no flag ring (seen in a pixel capture, 2026-11-03: "Graph still not readable in dark mode").
  test("the zoomed graph is themed like the page's: every graph rule reaches an SVG inside the viewer too", async () => {
    const html = buildIssues(FIXTURE, { out: join(tmpdir(), "issues-zoom.html"), source: "widgets.md" })
    const { Window } = await import("happy-dom")
    for (const variant of ["light", "dark"]) {
      const w = new Window() as any
      const svg = new RegExp(`<div class="m-${variant}">(<svg[\\s\\S]*?<\\/svg>)`).exec(html)![1]!
      w.document.body.innerHTML = `<div class="dv-cam"></div>`
      w.document.querySelector(".dv-cam").appendChild(w.document.importNode(new w.DOMParser().parseFromString(svg, "image/svg+xml").documentElement, true))
      const root = w.document.querySelector(".dv-cam svg")
      root.querySelector(".rough-node").classList.add("v-create")
      root.querySelector(".rough-node").classList.add("flag")
      const painted = (el: any, prop: string) => RULES.some((r) => new RegExp(`(^|;)\\s*${prop}\\s*:[^;]*!important`).test(r.decls) && (() => { try { return el.matches(r.sel) } catch { return false } })())
      const hatchOf = (g: any) => g.querySelector(":scope > g > path, :scope > path")
      const probes: [string, any, string][] = [
        ["a node's fill", root.querySelector(".rough-node path:last-child"), "fill"],
        ["a node's outline", root.querySelector(".rough-node path:last-child"), "stroke"],
        ["a node's hatch", hatchOf(root.querySelector(".rough-node")), "stroke"],
        ["a node's label", root.querySelector(".rough-node .nodeLabel"), "color"],
        ["an edge", root.querySelector(".flowchart-link"), "stroke"],
        ["an arrowhead", root.querySelector(".marker path, .marker polygon"), "fill"],
        ["a cluster's frame", root.querySelector(".cluster path:last-child"), "stroke"],
        ["a cluster's hatch", hatchOf(root.querySelector(".cluster")), "stroke"],
        ["a cluster's title", root.querySelector(".cluster-label .nodeLabel"), "color"],
        ["a verdict's fill", root.querySelector(".rough-node.v-create path:last-child"), "fill"],
        ["a flag's ring", root.querySelector(".rough-node.flag path:last-child"), "stroke-width"],
      ]
      for (const [what, el, prop] of probes) {
        expect(el, `${what} in the ${variant} SVG`).not.toBeNull()
        expect(painted(el, prop), `${what} (${prop}) in the ${variant} SVG inside .dv-cam`).toBe(true)
      }
    }
  }, 60_000)

  test("what the graph is painted with reads in both default palettes: AA for node text, 3:1 for strokes", async () => {
    const { DEFAULT_LIGHT, DEFAULT_DARK } = await import("../render/theme.ts")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { contrast, parseColor } = require("../shared/pins.js") as { contrast: (a: number[], b: number[]) => number; parseColor: (c: string) => number[] }
    const value = (prop: string, sel: RegExp) => {
      const r = RULES.find((x) => sel.test(x.sel) && new RegExp(`${prop}\\s*:[^;]*!important`).test(x.decls))
      expect(r, `${prop} on ${sel}`).toBeDefined()
      return new RegExp(`${prop}\\s*:\\s*([^;!]+)`).exec(r!.decls)![1]!.trim()
    }
    const resolve = (v: string, p: Record<string, string>): number[] => {
      const mix = /^color-mix\(in srgb,\s*var\(--(\w+)\)\s+(\d+)%,\s*var\(--(\w+)\)\)$/.exec(v)
      if (mix) { const a = parseColor(p[mix[1]!]!), b = parseColor(p[mix[3]!]!), k = +mix[2]! / 100; return a.map((x, i) => x * k + b[i]! * (1 - k)) }
      const one = /^var\(--(\w+)\)$/.exec(v)
      expect(one, `a theme variable, not a literal: ${v}`).not.toBeNull()
      return parseColor(p[one![1]!]!)
    }
    const nodeFill = value("fill", /\.dv-cam\) svg :is\(\.node,\.rough-node\)/)
    const nodeStroke = value("stroke", /\.dv-cam\) svg :is\(\.node,\.rough-node\)/)
    const edge = value("stroke", /\.flowchart-link/)
    const marker = value("fill", /\.marker/)
    const text = value("color", /\.nodeLabel/)
    for (const p of [DEFAULT_LIGHT, DEFAULT_DARK] as unknown as Record<string, string>[]) {
      const panel = parseColor(p.panel!)
      expect(contrast(resolve(text, p), resolve(nodeFill, p))).toBeGreaterThanOrEqual(4.5)
      for (const s of [nodeStroke, edge, marker]) expect(contrast(resolve(s, p), panel)).toBeGreaterThanOrEqual(3)
    }
  })
})

describe("the page's own layout", () => {
  const CSS = readFileSync(join(import.meta.dir, "issues.css"), "utf8")
  test("a cluster title keeps the weight Mermaid measured it with, so it fits its frame", () => {
    const rule = /\.dv-cam\) svg \.cluster-label[^{]*\{([^}]*)\}/.exec(CSS)![1]!
    expect(rule).not.toMatch(/font-weight/)
  })
  test("an epic's count in the rail sits on its own row, never floated onto the next epic's line", () => {
    expect(CSS).not.toMatch(/\.rail nav a b\{[^}]*float/)
    expect(CSS).toMatch(/\.rail nav a\{[^}]*display:flex/)
  })
})

// the user, 2026-11-10 02:15 (translated): "the text inputs should be collapsed by default and shown when the
// rewrite button is clicked". The editor carries `hidden`, but `.editor{display:grid}` beats the browser's `[hidden]{display:none}`,
// so the fields always showed; happy-dom applies no stylesheet, which is why the attribute test above stayed green.
describe("the rewrite fields are folded until rewrite is clicked", () => {
  test("every rule that gives .editor a display has a [hidden] rule that wins", () => {
    const css = readFileSync(join(import.meta.dir, "issues.css"), "utf8")
    expect(css).toMatch(/\.editor\{[^}]*display:/)
    expect(css).toMatch(/\.editor\[hidden\]\{display:none\}/)
  })
})

// the milestone select sat unthemed on the dark theme (white field, black text, a light native list): it takes the inputs' tokens and the board's colour scheme
describe("the milestone select is themed like the inputs beside it", () => {
  const css = readFileSync(join(import.meta.dir, "issues.css"), "utf8")
  test("it takes background, text and border from the theme tokens", () => {
    const rule = /\.mslab select\{([^}]*)\}/.exec(css)![1]!
    expect(rule).toMatch(/color:var\(--ink\)/)
    expect(rule).toMatch(/background:var\(--bg\)/)
    expect(rule).toMatch(/border:1px solid var\(--line\)/)
    expect(rule).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i)
  })
  test("its native list follows the board's theme, light by default and dark under html.dark", () => {
    expect(/\.mslab select\{[^}]*color-scheme:light/.test(css)).toBe(true)
    expect(css).toMatch(/html\.dark \.mslab select\{color-scheme:dark\}/)
  })
})
