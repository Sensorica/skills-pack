// The issues template's changes to what exists: board-milestones, board-edits and board-project. Parsed and refused
// like the rest of the source, drawn as rows with the forge's current state beside the proposal, exported in plan.json.
import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildIssues, IssuesError, parseIssues } from "./Issues.ts"
import { type ForgeRead, forgeState } from "./forge.ts"

// eslint-disable-next-line @typescript-eslint/no-require-imports
const diff = require("./diff.js") as { proposed: (c: string, ch: unknown) => { body: string; missing: string[]; twice: string[] }; lines: (a: string, b: string) => { t: string; s: string }[]; hunks: (d: unknown[], k?: number) => { t: string; s: string }[] }

const FM = "---\ntemplate: issues\nrepo: acme/widgets\nboard: 3\n---\n# T\n\nIntro.\n"
const EPICS = "```board-epics\n- id: E1\n  title: First\n```\n"
const ISSUES = "```board-issues\n- id: I1\n  title: Issue one\n  epic: E1\n  kind: feature\n  size: S\n  milestone: v1\n  body: Body one.\n```\n"
const EDITS = `\`\`\`board-edits
- id: X-1
  issue: 1
  epic: E1
  why: The title says the old plan.
  title: New title
  replace:
    - from: old line
      to: new line
  labels_add: [docs]
  comment: Retitled after the decision.
- id: X-2
  issue: 2
  close: not planned
  close_comment: Out of scope now.
- id: X-3
  issue: 3
  transfer: acme/fleet
  comment: Moving to the fleet.
\`\`\`
`
const PROJECT = "```board-project\n- id: B1\n  op: add\n  pull: 76\n  set:\n    Status: In Review\n- id: B2\n  op: archive\n  issue: 3\n```\n"
const MILESTONES = "```board-milestones\n- id: M1\n  milestone: v1\n  title: v1 community\n  description: The first community release.\n```\n"
const SRC = [FM, EPICS, ISSUES, EDITS, PROJECT, MILESTONES].join("\n")

const ISSUE = (n: number, over: Record<string, unknown> = {}) => ({ number: n, kind: "issue" as const, title: `Old title ${n}`, body: "line a\nold line\nline c", state: "open", stateReason: null, url: `https://github.com/acme/widgets/issues/${n}`, repo: "acme/widgets", labels: ["bug"], assignees: [], milestone: "v1", ...over })
const READ: ForgeRead = {
  at: "2026-11-15T22:50:00-05:00",
  issues: { 1: ISSUE(1), 2: ISSUE(2), 3: ISSUE(3), 76: ISSUE(76, { kind: "pull", title: "A pull", url: "https://github.com/acme/widgets/pull/76" }) },
  milestones: [{ title: "v1", description: "The pilot.", state: "open" }],
  project: [{ id: "ITEM3", number: 3, repo: "acme/widgets", type: "Issue", fields: { status: "Backlog" } }],
}
const reader = (r: ForgeRead | null = READ) => { let calls = 0; const f = () => { calls++; return r }; return { f, calls: () => calls } }

describe("parse", () => {
  test("reads the three blocks: milestones, edits and project changes, an epic holding only edits allowed", () => {
    const d = parseIssues(SRC)
    expect(d.milestones).toEqual([{ id: "M1", milestone: "v1", title: "v1 community", description: "The first community release.", why: undefined }])
    expect(d.edits.map((e) => e.id)).toEqual(["X-1", "X-2", "X-3"])
    expect(d.edits[0]).toMatchObject({ issue: 1, epic: "E1", title: "New title", replace: [{ from: "old line", to: "new line" }], labels_add: ["docs"], comment: "Retitled after the decision." })
    expect(d.edits[1]).toMatchObject({ close: "not planned", close_comment: "Out of scope now." })
    expect(d.project).toEqual([{ id: "B1", op: "add", issue: undefined, pull: 76, set: { Status: "In Review" }, why: undefined }, { id: "B2", op: "archive", issue: 3, pull: undefined, set: {}, why: undefined }])
    const onlyEdits = parseIssues([FM, EPICS, EDITS].join("\n"))
    expect([onlyEdits.issues.length, onlyEdits.edits.length]).toEqual([0, 3])
    expect(parseIssues([FM, "```board-edits\n- id: X-9\n  issue: 9\n  milestone: none\n```\n"].join("\n")).edits[0]!.milestone).toBeNull()
  })

  const edit = (body: string) => [FM, "```board-edits\n- id: X-1\n  issue: 1\n" + body + "```\n"].join("\n")
  const refuses: [string, string, RegExp][] = [
    ["an unknown field, listing the fields allowed", edit("  title: x\n  owner: me\n"), /board-edits at line \d+: item 1: unknown field `owner` \(fields: id, issue, epic, why, title, body, append, replace, labels_add/],
    ["an edit with no change", edit("  why: nothing\n"), /board-edits at line \d+: X-1: an edit needs at least one change/],
    ["an edit with no issue", [FM, "```board-edits\n- id: X-1\n  title: x\n```\n"].join("\n"), /X-1: issue is required/],
    ["a whole body with a replace", edit("  body: all\n  replace:\n    - from: a\n      to: b\n"), /X-1: body replaces the whole text, so it goes alone/],
    ["a replace item with an unknown field", edit("  replace:\n    - from: a\n      with: b\n"), /replace item 1: unknown field `with` \(fields: from, to\)/],
    ["a close comment without a close", edit("  title: x\n  close_comment: bye\n"), /X-1: close_comment needs close/],
    ["a close reason GitHub does not have", edit("  close: duplicate\n"), /X-1: close must be one of completed, not planned/],
    ["a transfer to the same repository", edit("  transfer: acme/widgets\n"), /X-1: transfer names the repository the issue is already in/],
    ["a transfer that is not owner/name", edit("  transfer: fleet\n"), /X-1: transfer must name the destination as owner\/name/],
    ["a transfer and a close together", edit("  transfer: acme/fleet\n  close: completed\n"), /X-1: an issue is either transferred or closed here, not both/],
    ["a label both added and removed", edit("  labels_add: [a]\n  labels_remove: [a]\n"), /X-1: label a is both added and removed/],
    ["an edit naming an epic the page does not have", edit("  epic: E9\n  title: x\n"), /board-edits at line \d+: X-1: epic E9 is not an epic on this page/],
    ["two edits of one issue", [FM, "```board-edits\n- id: X-1\n  issue: 1\n  title: a\n- id: X-2\n  issue: 1\n  title: b\n```\n"].join("\n"), /X-2: issue #1 is already changed by X-1/],
    ["a project op GitHub does not have", [FM, "```board-project\n- id: B1\n  op: delete\n  issue: 1\n```\n"].join("\n"), /board-project at line \d+: B1: op must be one of add, set, archive/],
    ["a project op naming an issue and a pull", [FM, "```board-project\n- id: B1\n  op: add\n  issue: 1\n  pull: 2\n```\n"].join("\n"), /B1: name exactly one item/],
    ["a set with no fields", [FM, "```board-project\n- id: B1\n  op: set\n  issue: 1\n```\n"].join("\n"), /B1: op set needs set/],
    ["an archive with fields", [FM, "```board-project\n- id: B1\n  op: archive\n  issue: 1\n  set:\n    Status: Done\n```\n"].join("\n"), /B1: an archived item takes no field values/],
    ["a project field that comes from the issue", [FM, "```board-project\n- id: B1\n  op: set\n  issue: 1\n  set:\n    Milestone: v2\n```\n"].join("\n"), /B1: Milestone comes from the issue itself; change it with a board-edits item/],
    ["an unknown project field key", [FM, "```board-project\n- id: B1\n  op: add\n  issue: 1\n  status: Ready\n```\n"].join("\n"), /board-project at line \d+: item 1: unknown field `status` \(fields: id, op, issue, pull, set, why\)/],
    ["a milestone change with nothing to change", [FM, "```board-milestones\n- id: M1\n  milestone: v1\n```\n"].join("\n"), /board-milestones at line \d+: M1: a milestone change needs a title or a description/],
    ["an id shared by an edit and an issue", [FM, EPICS, ISSUES, "```board-edits\n- id: I1\n  issue: 1\n  title: x\n```\n"].join("\n"), /I1 is used twice on this page/],
  ]
  for (const [what, source, why] of refuses) test(`refuses ${what}`, () => {
    expect(() => parseIssues(source)).toThrow(IssuesError)
    expect(() => parseIssues(source)).toThrow(why)
  })

  test("a page with no block at all is still refused, naming every block it may hold", () => {
    expect(() => parseIssues(FM)).toThrow(/needs at least one board-issues, board-edits, board-project or board-milestones block/)
  })
})

describe("the body arithmetic (diff.js)", () => {
  test("a passage found once is replaced, then the section is appended; a whole body wins alone", () => {
    expect(diff.proposed("a\nold\nc\n", { replace: [{ from: "old", to: "new" }], append: "## Added\nText." })).toEqual({ body: "a\nnew\nc\n\n## Added\nText.\n", missing: [], twice: [] })
    expect(diff.proposed("anything", { body: "All new." }).body).toBe("All new.")
  })

  test("a passage missing or found twice is reported and never guessed at", () => {
    const r = diff.proposed("x y x", { replace: [{ from: "x", to: "z" }, { from: "nope", to: "z" }] })
    expect(r).toEqual({ body: "x y x", missing: ["nope"], twice: ["x"] })
  })

  test("the line diff keeps the common lines and marks what goes and what comes; hunks fold the rest", () => {
    expect(diff.lines("a\nb\nc", "a\nB\nc").map((d) => d.t + d.s)).toEqual([" a", "-b", "+B", " c"])
    const long = Array.from({ length: 20 }, (_, i) => `l${i}`)
    const changed = long.map((l, i) => (i === 10 ? "CHANGED" : l))
    expect(diff.hunks(diff.lines(long.join("\n"), changed.join("\n")), 1).map((d) => d.t + d.s)).toEqual([" l9", "-l10", "+CHANGED", " l11"])
  })
})

// The page in a DOM with its inline scripts run (as issues.test.ts runs it).
async function runPage(html: string) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url: "http://localhost/page.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}
const outIn = () => join(mkdtempSync(join(tmpdir(), "issues-ops-")), "board.html")
const click = (w: any, sel: string) => w.document.querySelector(sel).dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
const type = (w: any, el: any, value: string) => { el.value = value; el.dispatchEvent(new w.Event("input", { bubbles: true })) }

describe("the page: each change beside what is there today", () => {
  test("a build reads the forge once, caches it beside the page and says when it read it", () => {
    const out = outIn(), r = reader()
    const html = buildIssues(SRC, { out, source: "board.md", noDiagrams: true, forge: r.f })
    expect(r.calls()).toBe(1)
    expect(existsSync(out.replace(/\.html$/, ".forge.json"))).toBe(true)
    expect(html).toMatch(/class="forge-state f-live"[^>]*>Current state read from GitHub at 2026-11-1\d \d\d:\d\d\./)
  })

  test("a source of new issues alone reads the forge once, for its milestone list, and asks for no issue", () => {
    let asked: number[] | null = null
    buildIssues([FM, EPICS, ISSUES].join("\n"), { out: outIn(), source: "b.md", noDiagrams: true, forge: (_r, numbers) => { asked = numbers; return READ } })
    expect(asked).toEqual([])
  })

  test("--no-gh shows the cache and says from when; with no cache it says the state was not read; a failing gh falls back to the cache", () => {
    const out = outIn()
    buildIssues(SRC, { out, source: "b.md", noDiagrams: true, forge: reader().f })
    const off = reader()
    const cached = buildIssues(SRC, { out, source: "b.md", noDiagrams: true, noGh: true, forge: off.f })
    expect(off.calls()).toBe(0)
    expect(cached).toMatch(/f-cache[^>]*>Current state from the cache of [^(]+\(built with --no-gh\), not read from GitHub again\./)
    expect(cached).toContain("Old title 1")
    expect(buildIssues(SRC, { out: outIn(), source: "b.md", noDiagrams: true, noGh: true })).toContain("Current state not read (built with --no-gh, no cache)")
    expect(buildIssues(SRC, { out, source: "b.md", noDiagrams: true, forge: reader(null).f })).toContain("(gh could not answer)")
    expect(buildIssues(SRC.replace("board: 3", "board: 3\ngh: off"), { out: outIn(), source: "b.md", noDiagrams: true, forge: reader().f })).toContain("(gh: off in the source, no cache)")
    expect(() => buildIssues(SRC.replace("board: 3", "board: 3\ngh: maybe"), { out: outIn(), source: "b.md", noDiagrams: true, forge: reader().f })).toThrow(/gh must be off/)
  })

  test("the cache of another repository is never shown as this one's", () => {
    const out = outIn()
    buildIssues(SRC, { out, source: "b.md", noDiagrams: true, forge: reader().f })
    expect(buildIssues(SRC.replace("repo: acme/widgets", "repo: acme/other"), { out, source: "b.md", noDiagrams: true, noGh: true })).toContain("no cache")
    expect(forgeState({ repo: "acme/other", numbers: [1], board: null, cacheFile: out.replace(/\.html$/, ".forge.json"), live: false }).mode).toBe("none")
  })

  test("each change is a row with an apply, later or skip verdict, the current title struck beside the new one, its state and its writes", async () => {
    const w = await runPage(buildIssues(SRC, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader().f }))
    const row = w.document.getElementById("op-X-1")
    expect(row.closest(".epic").dataset.epic).toBe("E1")
    expect(row.querySelector(".was").textContent).toBe("Old title 1")
    expect(row.querySelector(".now").textContent).toBe("New title")
    expect([...row.querySelectorAll(".chip")].map((c: any) => c.textContent)).toEqual(["#1", "open", "retitle", "replace 1", "+docs", "comment"])
    expect([...row.querySelectorAll(".verdict button")].map((b: any) => b.dataset.v)).toEqual(["apply", "later", "skip"])
    expect([...w.document.querySelectorAll(".epic.ops")].map((s: any) => [s.dataset.epic, [...s.querySelectorAll(".row")].map((r: any) => r.dataset.op)])).toEqual([["_milestones", ["M1"]], ["_edits", ["X-2", "X-3"]], ["_project", ["B1", "B2"]]])
    expect(w.document.querySelector("#op-B1 .chip.cur").textContent).toBe("not on the board")
    expect(w.document.querySelector("#op-B2 .chip.cur").textContent).toBe("on the board, status: Backlog")
    expect(w.document.querySelector("#op-M1 .was").textContent).toBe("v1")
    expect(w.document.getElementById("issProg").textContent.trim()).toBe("0/7 decided")
    click(w, '#op-X-1 .verdict [data-v="apply"]')
    expect(w.document.getElementById("issProg").textContent.trim()).toBe("1/7 decided")
    expect(w.document.querySelector("[data-count='E1']").textContent).toBe("1/2")
  })

  test("the panel shows the body as a diff against today's, and a rewrite redraws it and marks the row as yours", async () => {
    const w = await runPage(buildIssues(SRC, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader().f }))
    click(w, "#op-X-1")
    const p = w.document.getElementById("panel")
    expect(p.querySelector(".d-del").textContent).toBe("- old line")
    expect(p.querySelector(".d-add").textContent).toBe("+ new line")
    expect([...p.querySelectorAll(".cmp")].map((c: any) => c.textContent)).toEqual(["TitleOld title 1→ New title", "Labelsbug→ bug, docs"])
    type(w, p.querySelector('[data-field="replace_0"]'), "my own line")
    expect(p.querySelector(".d-add").textContent).toBe("+ my own line")
    expect(w.document.querySelector("#op-X-1 .mine").hidden).toBe(false)
    click(w, "#op-X-2")
    expect([...p.querySelectorAll(".cmp")].map((c: any) => c.textContent)).toEqual(["Stateopen→ closed (not planned)"])
  })

  test("plan.json carries only the changes marked apply, rewrites in, the disclosure on a drafted comment only", async () => {
    const w = await runPage(buildIssues(SRC, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader().f }))
    w.ISSUES_MODEL.disclosure = "> D."
    for (const [id, v] of [["X-1", "apply"], ["X-2", "later"], ["X-3", "apply"], ["B1", "apply"], ["B2", "skip"], ["M1", "apply"]]) click(w, `#op-${id} .verdict [data-v="${v}"]`)
    click(w, "#op-X-3")
    type(w, w.document.querySelector('#panel [data-field="comment"]'), "My words.")
    const plan = w.__issuesPlan()
    expect(plan.milestones).toEqual([{ id: "M1", milestone: "v1", title: "v1 community", description: "The first community release.", reworded: false }])
    expect(plan.edits).toEqual([
      { id: "X-1", issue: 1, title: "New title", replace: [{ from: "old line", to: "new line" }], labels_add: ["docs"], comment: "> D.\n\nRetitled after the decision.", reworded: false },
      { id: "X-3", issue: 3, transfer: "acme/fleet", comment: "My words.", reworded: true },
    ])
    expect(plan.project).toEqual([{ id: "B1", op: "add", pull: 76, set: { Status: "In Review" } }])
    expect(w.brainstormAnswers()).toContain("## Changes to what exists")
    expect(w.brainstormAnswers()).toContain("- **X-2** #2 Old title 2: later")
  })

  test("an issue already transferred shows where it lives now", async () => {
    const moved: ForgeRead = { ...READ, issues: { ...READ.issues, 3: ISSUE(3, { repo: "acme/fleet", url: "https://github.com/acme/fleet/issues/4" }) } }
    const html = buildIssues(SRC, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader(moved).f })
    expect(html).toContain("open · now in acme/fleet")
    expect(html).toContain('href="https://github.com/acme/fleet/issues/4"')
  })
})

describe("write safety on the page (review of #488)", () => {
  const BODY = [FM, "```board-edits\n- id: X-5\n  issue: 5\n  body: The new body.\n```\n"].join("\n")
  const R5: ForgeRead = { ...READ, issues: { 5: ISSUE(5) } }

  test("the body the panel previews is the body plan.json files, disclosure included, also when the reader types the draft back", async () => {
    const w = await runPage(buildIssues(BODY, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader(R5).f }))
    w.ISSUES_MODEL.disclosure = "> D."
    click(w, '#op-X-5 .verdict [data-v="apply"]')
    click(w, "#op-X-5")
    const shown = () => [...w.document.querySelectorAll("#panel .d-add")].map((d: any) => d.textContent.slice(2)).join("\n")
    const filed = () => w.__issuesPlan().edits[0].body
    expect(filed()).toBe("> D.\n\nThe new body.")
    expect(shown()).toBe(filed())
    const ta = w.document.querySelector('#panel [data-field="body"]')
    type(w, ta, "Mine.")
    expect([shown(), filed()]).toEqual(["Mine.", "Mine."])
    // back to the draft, with stray spaces: the draft's words again, so the disclosure comes back in both
    type(w, ta, "  The new body.  ")
    expect(filed()).toBe("> D.\n\nThe new body.")
    expect(shown()).toBe(filed())
    // a stale saved state holding the draft's words is read the same way by both
    w.NB_ISSUES.state().opword["X-5"] = { body: "The new body." }
    expect(w.IssuesPlan.filed(w.ISSUES_MODEL, w.NB_ISSUES.state(), "X-5", "body", "The new body.", true).text).toBe(filed())
  })

  test("a board item of another repository, or with none, is not shown as the source's item", () => {
    const multi: ForgeRead = { ...READ, project: [{ id: "OTHER3", number: 3, repo: "acme/other", type: "Issue", fields: { status: "Done" } }, { id: "D3", number: 3, repo: null, type: "DraftIssue", fields: { status: "Done" } }] }
    const html = buildIssues(SRC, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader(multi).f })
    expect(/id="op-B2"[\s\S]*?<span class="chip cur">([^<]*)</.exec(html)![1]).toBe("not on the board")
    expect(JSON.parse(/window\.ISSUES_MODEL=(\{[\s\S]*?\});(?:window|<\/script>)/.exec(html)![1]!).forge.project).toEqual([])
  })

  test("a repository with a segment starting with a hyphen, or . or .., is refused in the frontmatter and in a transfer", () => {
    for (const bad of ["-acme/widgets", "acme/..", "./x"]) {
      expect(() => parseIssues(SRC.replace("repo: acme/widgets", `repo: ${bad}`))).toThrow(/repo is required, as owner\/name/)
      expect(() => parseIssues(SRC.replace("transfer: acme/fleet", `transfer: ${bad}`))).toThrow(/transfer must name the destination as owner\/name/)
    }
  })
})

describe("the milestone field is a list, never free text", () => {
  const MS: ForgeRead = { ...READ, milestones: [{ title: "v0", description: "", state: "closed" }, { title: "v1", description: "The pilot.", state: "open" }, { title: "v2", description: "", state: "open" }] }
  const opts = (sel: any) => [...sel.querySelectorAll("option")].map((o: any) => [o.value, o.textContent])

  test("a new issue's panel offers none, the open milestones, the closed ones, then the title a board-milestones row renames to", async () => {
    const w = await runPage(buildIssues(SRC, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader(MS).f }))
    click(w, "#iss-I1")
    const sel = w.document.querySelector("#panel select.ms-in")
    expect(w.document.querySelector('#panel input.ms-in, #panel input[type="text"][class*="ms"]')).toBeNull()
    expect(opts(sel)).toEqual([["", "none"], ["v1", "v1"], ["v2", "v2"], ["v0", "v0 (closed)"], ["v1 community", "v1 community (renamed by M1)"]])
    expect(sel.value).toBe("v1")
    sel.value = "v1 community"
    sel.dispatchEvent(new w.Event("change", { bubbles: true }))
    expect(w.document.querySelector("#iss-I1 .ms").textContent).toBe("v1 community")
    click(w, '#iss-I1 .verdict [data-v="create"]')
    expect(w.__issuesPlan().issues[0].milestone).toBe("v1 community")
  })

  test("an edit's milestone is the same list, picked in its panel, and none clears it", async () => {
    const src = SRC.replace("  labels_add: [docs]\n", "  labels_add: [docs]\n  milestone: v2\n")
    const w = await runPage(buildIssues(src, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader(MS).f }))
    click(w, '#op-X-1 .verdict [data-v="apply"]')
    click(w, "#op-X-1")
    const sel = w.document.querySelector("#panel select.ms-op")
    expect(opts(sel).map((o) => o[0])).toEqual(["", "v1", "v2", "v0", "v1 community"])
    expect(sel.value).toBe("v2")
    sel.value = ""
    sel.dispatchEvent(new w.Event("change", { bubbles: true }))
    expect(w.__issuesPlan().edits[0].milestone).toBeNull()
    expect(w.brainstormAnswers()).toContain("milestone none")
  })

  test("a milestone GitHub does not have shows marked in the list, and the export refuses it", async () => {
    const src = SRC.replace("  milestone: v1\n  body: Body one.", "  milestone: v7\n  body: Body one.")
    const w = await runPage(buildIssues(src, { out: outIn(), source: "b.md", noDiagrams: true, forge: reader(MS).f }))
    click(w, "#iss-I1")
    const sel = w.document.querySelector("#panel select.ms-in")
    expect([sel.value, sel.selectedOptions[0].textContent]).toEqual(["v7", "v7 (not on GitHub)"])
    click(w, '#iss-I1 .verdict [data-v="create"]')
    expect(() => w.__issuesPlan()).toThrow(/I1: milestone "v7" is not a milestone of acme\/widgets nor one this plan renames to/)
  })

  test("built offline from the cache, the list is the cached milestones; with neither, the source's titles marked not read, and nothing refused", async () => {
    const out = outIn()
    buildIssues(SRC, { out, source: "b.md", noDiagrams: true, forge: reader(MS).f })
    const cached = await runPage(buildIssues(SRC, { out, source: "b.md", noDiagrams: true, noGh: true }))
    click(cached, "#iss-I1")
    expect(opts(cached.document.querySelector("#panel select.ms-in")).map((o) => o[0])).toEqual(["", "v1", "v2", "v0", "v1 community"])
    const bare = await runPage(buildIssues(SRC, { out: outIn(), source: "b.md", noDiagrams: true, noGh: true }))
    click(bare, "#iss-I1")
    expect(opts(bare.document.querySelector("#panel select.ms-in"))).toEqual([["", "none"], ["v1", "v1 (not read from GitHub)"], ["v1 community", "v1 community (renamed by M1)"]])
    click(bare, '#iss-I1 .verdict [data-v="create"]')
    expect(bare.__issuesPlan().issues[0].milestone).toBe("v1")
  })
})

describe("a source with no change to what exists asks the forge for its milestones at most once a minute", () => {
  const NEW = [FM, EPICS, ISSUES].join("\n")
  const fresh = (): ForgeRead => ({ ...READ, at: new Date().toISOString() })
  const counter = () => { let calls = 0; return { f: () => { calls++; return fresh() }, calls: () => calls } }

  test("a rebuild within the minute reuses the cache beside the page and does not call gh again", () => {
    const out = outIn(), r = counter()
    buildIssues(NEW, { out, source: "b.md", noDiagrams: true, forge: r.f })
    const again = buildIssues(NEW, { out, source: "b.md", noDiagrams: true, forge: r.f })
    expect(r.calls()).toBe(1)
    expect(again).toContain('data-forge="cache"')
  })

  test("a cache older than a minute is read again", () => {
    const out = outIn(), r = counter()
    buildIssues(NEW, { out, source: "b.md", noDiagrams: true, forge: () => ({ ...READ, at: new Date(Date.now() - 61_000).toISOString() }) })
    buildIssues(NEW, { out, source: "b.md", noDiagrams: true, forge: r.f })
    expect(r.calls()).toBe(1)
  })

  test("a source that renames or describes a milestone reads the forge on every build, since its row compares against today's milestone", () => {
    const out = outIn(), r = counter(), src = [FM, EPICS, ISSUES, MILESTONES].join("\n")
    buildIssues(src, { out, source: "b.md", noDiagrams: true, forge: r.f })
    buildIssues(src, { out, source: "b.md", noDiagrams: true, forge: r.f })
    expect(r.calls()).toBe(2)
  })

  test("a source that changes what exists reads the forge on every build, so the current state beside each change is today's", () => {
    const out = outIn(), r = counter()
    buildIssues(SRC, { out, source: "b.md", noDiagrams: true, forge: r.f })
    buildIssues(SRC, { out, source: "b.md", noDiagrams: true, forge: r.f })
    expect(r.calls()).toBe(2)
  })
})
