// An issues board that spans repositories: one project board, each item filed, read and changed in its own repository.
// A source with no per-item `repo:` is covered by the other issues tests, which stay as they were.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildIssues, IssuesError, parseIssues } from "./Issues.ts"
import { type ForgeRead } from "./forge.ts"

// eslint-disable-next-line @typescript-eslint/no-require-imports
const plan = require("./plan.js") as { build: (m: unknown, s: unknown) => any }

const FIXTURE = readFileSync(join(import.meta.dir, "fixtures/multirepo.md"), "utf8")
const outIn = () => join(mkdtempSync(join(tmpdir(), "issues-multi-")), "board.html")
const click = (w: any, sel: string) => w.document.querySelector(sel).dispatchEvent(new w.MouseEvent("click", { bubbles: true }))

async function runPage(html: string) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url: "http://localhost/page.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}
const modelOf = (html: string) => JSON.parse(/window\.ISSUES_MODEL=(\{[\s\S]*?\});(?:window|<\/script>)/.exec(html)![1]!)

const issue = (repo: string, n: number, title: string) => ({ number: n, kind: "issue" as const, title, body: "old", state: "open", stateReason: null, url: `https://github.com/${repo}/issues/${n}`, repo, labels: [], assignees: [], milestone: null })
const READS: Record<string, ForgeRead> = {
  "acme/widgets": { at: "2026-11-24T10:00:00-05:00", issues: { 5: issue("acme/widgets", 5, "Widgets five") }, milestones: [{ title: "v1", description: "", state: "open" }], project: null },
  "acme/gadgets": { at: "2026-11-24T10:00:00-05:00", issues: { 5: issue("acme/gadgets", 5, "Gadgets five") }, milestones: [{ title: "g1", description: "", state: "open" }, { title: "g0", description: "", state: "closed" }], project: null },
}
/** a reader that answers per repository and remembers what it was asked */
const reader = () => {
  const asked: [string, number[]][] = []
  return { asked, f: (repo: string, numbers: number[]) => { asked.push([repo, numbers]); return READS[repo] ?? null } }
}

const FM = "---\ntemplate: issues\nrepo: acme/widgets\nboard: 3\n---\n# T\n\nIntro.\n"
const EPICS = "```board-epics\n- id: E1\n  title: First\n```\n"
const issueSrc = (extra: string) => [FM, EPICS, `\`\`\`board-issues\n- id: I1\n  title: One\n  epic: E1\n  kind: feature\n  size: S\n${extra}  body: Body.\n\`\`\`\n`].join("\n")
const editSrc = (body: string) => [FM, "```board-edits\n- id: X-1\n  issue: 1\n" + body + "```\n"].join("\n")

describe("parse: an optional repo on an issue and on an edit", () => {
  test("reads the repo of an item in another repository, and none for an item in the page's", () => {
    const d = parseIssues(FIXTURE)
    expect(d.issues.map((i) => [i.id, i.repo])).toEqual([["WI1", undefined], ["GA1", "acme/gadgets"], ["WI2", undefined]])
    expect(d.edits.map((e) => [e.id, e.issue, e.repo])).toEqual([["X-1", 5, "acme/gadgets"], ["X-2", 5, undefined]])
    expect(d.repo).toBe("acme/widgets")
  })

  test("a repo that is the page's own, in any case, reads as no repo", () => {
    expect(parseIssues(issueSrc("  repo: ACME/Widgets\n")).issues[0]!.repo).toBeUndefined()
    expect(parseIssues(editSrc("  repo: acme/widgets\n  title: x\n")).edits[0]!.repo).toBeUndefined()
  })

  const refuses: [string, string, RegExp][] = [
    ["a malformed repo on an issue", issueSrc("  repo: gadgets\n"), /board-issues at line \d+: I1: repo must be owner\/name, got "gadgets"/],
    ["a repo with a path traversal on an issue", issueSrc("  repo: acme/..\n"), /I1: repo must be owner\/name/],
    ["a malformed repo on an edit", editSrc("  repo: -acme/gadgets\n  title: x\n"), /board-edits at line \d+: X-1: repo must be owner\/name, got "-acme\/gadgets"/],
    ["a transfer to the repository the edit's own issue is already in", editSrc("  repo: acme/gadgets\n  transfer: acme/gadgets\n"), /X-1: transfer names the repository the issue is already in/],
    ["two edits of one issue in one other repository", [FM, "```board-edits\n- id: X-1\n  issue: 1\n  repo: acme/gadgets\n  title: a\n- id: X-2\n  issue: 1\n  repo: acme/gadgets\n  title: b\n```\n"].join("\n"), /X-2: issue acme\/gadgets#1 is already changed by X-1/],
  ]
  for (const [what, source, why] of refuses) test(`refuses ${what}`, () => {
    expect(() => parseIssues(source)).toThrow(IssuesError)
    expect(() => parseIssues(source)).toThrow(why)
  })

  test("the same number in two repositories is two issues, so two edits of it are allowed", () => {
    expect(parseIssues(FIXTURE).edits.map((e) => e.id)).toEqual(["X-1", "X-2"])
    // and a transfer to the page's repository is a real move for an edit that lives elsewhere
    expect(parseIssues(editSrc("  repo: acme/gadgets\n  transfer: acme/widgets\n")).edits[0]!.transfer).toBe("acme/widgets")
  })
})

describe("build: every repository the source names is read, each with its own numbers and milestones", () => {
  test("the forge is read once per repository, each asked only for the issues changed in it", () => {
    const r = reader()
    buildIssues(FIXTURE, { out: outIn(), source: "m.md", noDiagrams: true, forge: r.f })
    expect(r.asked.map(([repo, n]) => [repo, n]).sort()).toEqual([["acme/gadgets", [5]], ["acme/widgets", [5]]])
  })

  test("the model keeps each repository's reads apart and offers each item its own repository's milestones", () => {
    const m = modelOf(buildIssues(FIXTURE, { out: outIn(), source: "m.md", noDiagrams: true, forge: reader().f }))
    expect(m.forge.issues[5].title).toBe("Widgets five")
    expect(m.forge.others["acme/gadgets"].issues[5].title).toBe("Gadgets five")
    expect(m.milestoneChoices.options.map((o: any) => o.title)).toEqual(["v1"])
    expect(m.milestoneChoicesByRepo["acme/gadgets"].options.map((o: any) => [o.title, o.state])).toEqual([["g1", "open"], ["g0", "closed"]])
    expect(m.issues.map((i: any) => i.repo)).toEqual([undefined, "acme/gadgets", undefined])
  })

  test("a source with no per-item repo reads the one repository and adds nothing to the model", () => {
    const r = reader()
    const m = modelOf(buildIssues(issueSrc(""), { out: outIn(), source: "m.md", noDiagrams: true, forge: r.f }))
    expect(r.asked.map(([repo]) => repo)).toEqual(["acme/widgets"])
    expect(m.milestoneChoicesByRepo).toBeUndefined()
    expect(m.forge?.others).toBeUndefined()
  })

  test("each other repository caches beside the page under its own name, and a cache is never shown for the wrong one", () => {
    const out = outIn()
    buildIssues(FIXTURE, { out, source: "m.md", noDiagrams: true, forge: reader().f })
    expect(existsSync(out.replace(/\.html$/, ".forge.acme__gadgets.json"))).toBe(true)
    const cached = modelOf(buildIssues(FIXTURE, { out, source: "m.md", noDiagrams: true, noGh: true }))
    expect(cached.forge.others["acme/gadgets"].issues[5].title).toBe("Gadgets five")
  })
})

describe("the page shows the repo when it differs, and reads an edit in its own repository", () => {
  test("a row and the panel show the repo of an issue in another repository, and none for the page's own", async () => {
    const w = await runPage(buildIssues(FIXTURE, { out: outIn(), source: "m.md", noDiagrams: true, forge: reader().f }))
    expect(w.document.querySelector("#iss-GA1 .chip.repo").textContent).toBe("acme/gadgets")
    expect(w.document.querySelector("#iss-WI1 .chip.repo")).toBeNull()
    expect(w.document.querySelector(".target").textContent).toBe("acme/widgets + acme/gadgets · project 4 · under #42")
    click(w, "#iss-GA1")
    expect(w.document.querySelector("#panel .chip.repo").textContent).toBe("acme/gadgets")
  })

  test("a French board names the other repository in French: the target line, the chip titles of a row, an edit and the panel", async () => {
    const html = buildIssues(FIXTURE.replace("---\n", "---\nlang: fr\n"), { out: outIn(), source: "m.md", noDiagrams: true, forge: reader().f })
    expect(html).toContain("acme/widgets + acme/gadgets · projet 4 · sous #42")
    expect(html).toContain('title="publiée dans acme/gadgets"')
    expect(html).toContain('title="dans acme/gadgets"')
    expect(html).not.toContain('title="filed in ')
    const w = await runPage(html)
    click(w, "#iss-GA1")
    expect(w.document.querySelector("#panel .chip.repo").getAttribute("title")).toBe("publiée dans acme/gadgets")
  })

  test("the milestone list of an issue is its own repository's, never the page's", async () => {
    const w = await runPage(buildIssues(FIXTURE, { out: outIn(), source: "m.md", noDiagrams: true, forge: reader().f }))
    const options = () => [...w.document.querySelectorAll("#panel select.ms-in option")].map((o: any) => o.value)
    click(w, "#iss-GA1")
    expect(options()).toEqual(["", "g1", "g0"])
    click(w, "#iss-WI1")
    expect(options()).toEqual(["", "v1"])
  })

  test("an edit is read in its own repository: the same number shows each repository's title", async () => {
    const w = await runPage(buildIssues(FIXTURE, { out: outIn(), source: "m.md", noDiagrams: true, forge: reader().f }))
    const x1 = w.document.getElementById("op-X-1"), x2 = w.document.getElementById("op-X-2")
    expect(x1.querySelector(".was").textContent).toBe("Gadgets five")
    expect(x1.querySelector(".chip.repo").textContent).toBe("acme/gadgets")
    expect(x1.querySelector("a.chip.num").getAttribute("href")).toBe("https://github.com/acme/gadgets/issues/5")
    expect(x2.querySelector(".was").textContent).toBe("Widgets five")
    expect(x2.querySelector(".chip.repo")).toBeNull()
    click(w, "#op-X-1")
    const panel = w.document.getElementById("panel")
    expect(panel.textContent).toContain("In acme/gadgets, not acme/widgets")
    expect([...panel.querySelectorAll(".cmp")].map((c: any) => c.textContent)[0]).toBe("TitleGadgets five→ Kit task, renamed")
    expect([...panel.querySelectorAll("select.ms-op option")].map((o: any) => o.value)).toEqual(["", "g1", "g0"])
  })

  test("built offline with no cache, an edit in another repository says it was not read, not another repository's state", async () => {
    const w = await runPage(buildIssues(FIXTURE, { out: outIn(), source: "m.md", noDiagrams: true, noGh: true }))
    expect(w.document.querySelector("#op-X-1 .chip.cur").textContent).toBe("not read")
  })
})

describe("plan.json carries the repo of an item in another repository, and refuses a milestone its repository lacks", () => {
  const MODEL = () => modelOf(buildIssues(FIXTURE, { out: outIn(), source: "m.md", noDiagrams: true, forge: reader().f }))
  const ALL = { verdict: { WI1: "create", GA1: "create", WI2: "later", "X-1": "apply", "X-2": "apply" } }

  test("an issue or an edit elsewhere has its repo in the plan; one at home has none", () => {
    const p = plan.build(MODEL(), ALL)
    expect([p.repo, p.board]).toEqual(["acme/widgets", 4])
    expect(p.issues.map((i: any) => [i.id, i.repo])).toEqual([["WI1", undefined], ["GA1", "acme/gadgets"], ["WI2", undefined]])
    expect(p.edits.map((e: any) => [e.id, e.issue, e.repo])).toEqual([["X-1", 5, "acme/gadgets"], ["X-2", 5, undefined]])
    expect(p.issues[1].depends_on).toEqual(["WI1"])
  })

  test("a milestone the item's own repository lacks is refused, though the page's repository has it", () => {
    expect(() => plan.build(MODEL(), { ...ALL, milestone: { GA1: "v1" } })).toThrow(/GA1: milestone "v1" is not a milestone of acme\/gadgets; pick one from the list/)
    expect(() => plan.build(MODEL(), { ...ALL, milestone: { WI1: "g1" } })).toThrow(/WI1: milestone "g1" is not a milestone of acme\/widgets/)
    expect(() => plan.build(MODEL(), { ...ALL, milestone: { "X-1": "v1" } })).toThrow(/X-1: milestone "v1" is not a milestone of acme\/gadgets/)
  })
})
