// The issues template's "new" badges (the requirements and architecture templates' twin, #225): every epic, issue
// row, change to what exists and question whose content moved since the last build is stamped, with the badge,
// count, list and "seen" behaviour of shared/newmarks.js. Synthetic content only.
import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildIssues, buildIssuesWith } from "./Issues.ts"
import { zIndexOf, zIndexes } from "../shared/stacking.ts"

const FM = "---\ntemplate: issues\nrepo: acme/widgets\nboard: 3\n---\n# T\n\nIntro.\n"
const EPICS = "```board-epics\n- id: E1\n  title: First\n  why: Because.\n- id: E2\n  title: Second\n```\n"
const ISSUES = "```board-issues\n- id: I1\n  title: Issue one\n  epic: E1\n  kind: feature\n  size: S\n  body: Body one.\n- id: I2\n  title: Issue two\n  epic: E2\n  kind: feature\n  size: S\n  body: Body two.\n```\n"
const EDITS = "```board-edits\n- id: X-1\n  issue: 7\n  epic: E1\n  why: Stale title.\n  title: New title\n- id: X-2\n  issue: 8\n  labels_add: [docs]\n```\n"
const MILESTONES = "```board-milestones\n- id: M-1\n  milestone: v1\n  title: v1.0\n```\n"
const PROJECT = "```board-project\n- id: P-1\n  op: set\n  issue: 9\n  set:\n    Status: Ready\n```\n"
const QUESTIONS = "```board-questions\n- id: Q1\n  q: Which one?\n  options:\n    - Alpha\n    - Beta\n  lean: 0\n```\n"
const SRC = [FM, EPICS, ISSUES, EDITS, MILESTONES, PROJECT, QUESTIONS].join("\n")

const opts = (dir = mkdtempSync(join(tmpdir(), "issues-new-"))) => ({ out: join(dir, "new.html"), source: "new.md", noDiagrams: true, noGh: true })
const stamped = (html: string) => [...html.matchAll(/data-nk="([^"]+)" data-new="/g)].map((m) => m[1]!).sort()
/** every element of the source moved by one word each, except I2, X-2, M-1 and P-1 */
const CHANGED = SRC.replace("why: Because.", "why: Because, said again.").replace("title: Issue one", "title: Issue one, reworded").replace("title: New title", "title: Another title").replace("lean: 0", "lean: 1")

async function runPage(html: string) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url: "http://localhost/page.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}

describe("new badges after a rebuild", () => {
  test("a first build stamps nothing, yet registers every kind of element it will diff next time", () => {
    const { html, manifest } = buildIssuesWith(SRC, opts())
    expect(stamped(html)).toEqual([])
    expect(manifest.stamped).toEqual([])
    expect(Object.keys(manifest.elements).sort()).toEqual(["edit/X-1", "edit/X-2", "epic/E1", "epic/E2", "issue/I1", "issue/I2", "milestone/M-1", "project/P-1", "q/Q1"])
    for (const k of Object.keys(manifest.elements)) expect(html).toContain(`data-nk="${k}"`)
  })

  test("exactly the changed epic, issue row, edit row and question are stamped", () => {
    const first = buildIssuesWith(SRC, opts()).manifest
    const second = buildIssuesWith(CHANGED, { ...opts(), since: first })
    expect(stamped(second.html)).toEqual(["edit/X-1", "epic/E1", "issue/I1", "q/Q1"])
    expect(second.manifest.stamped.sort()).toEqual(["edit/X-1", "epic/E1", "issue/I1", "q/Q1"])
  })

  test("a changed milestone change and a changed project item are stamped, and nothing else", () => {
    const first = buildIssuesWith(SRC, opts()).manifest
    const moved = SRC.replace("title: v1.0", "title: v1.1").replace("Status: Ready", "Status: In Review")
    expect(moved).not.toBe(SRC)
    const second = buildIssuesWith(moved, { ...opts(), since: first })
    expect(stamped(second.html)).toEqual(["milestone/M-1", "project/P-1"])
    expect(second.manifest.stamped.sort()).toEqual(["milestone/M-1", "project/P-1"])
  })

  test("a rebuild that changes nothing stamps nothing", () => {
    const first = buildIssuesWith(SRC, opts()).manifest
    expect(stamped(buildIssuesWith(SRC, { ...opts(), since: first }).html)).toEqual([])
  })

  test("a new issue row is stamped, and a stamp stands until its version changes", () => {
    const first = buildIssuesWith(SRC, opts()).manifest
    const added = SRC.replace("```\n\n```board-edits", "- id: I3\n  title: Issue three\n  epic: E1\n  kind: feature\n  size: S\n  body: Body three.\n```\n\n```board-edits")
    expect(added).not.toBe(SRC)
    const second = buildIssuesWith(added, { ...opts(), since: first })
    expect(stamped(second.html)).toEqual(["issue/I3"])
    const third = buildIssuesWith(added, { ...opts(), since: second.manifest })
    expect(stamped(third.html)).toEqual(["issue/I3"])
    const fourth = buildIssuesWith(added.replace("Body three.", "Body three, again."), { ...opts(), since: third.manifest })
    expect(fourth.manifest.elements["issue/I3"]).not.toBe(second.manifest.elements["issue/I3"])
    expect(stamped(fourth.html)).toEqual(["issue/I3"])
  })

  test("settling a question in the source stamps it, in the archive it moves to", () => {
    const first = buildIssuesWith(SRC, opts()).manifest
    const settled = SRC.replace("  lean: 0\n", "  lean: 0\n  picked: 1\n")
    expect(stamped(buildIssuesWith(settled, { ...opts(), since: first }).html)).toEqual(["q/Q1"])
  })

  test("what GitHub says today is not the source's change: a moved forge state stamps nothing", () => {
    const read = (title: string) => () => ({ at: "2026-11-23T12:00:00.000Z", issues: { "7": { number: 7, kind: "issue" as const, title, body: "", state: "open", stateReason: null, url: "https://github.com/acme/widgets/issues/7", repo: "acme/widgets", labels: [], assignees: [], milestone: null } }, milestones: null, project: null })
    const o = () => ({ ...opts(), noGh: false })
    const first = buildIssuesWith(SRC, { ...o(), forge: read("Old title") }).manifest
    expect(Object.keys(first.elements)).toContain("edit/X-1")
    expect(stamped(buildIssuesWith(SRC, { ...o(), forge: read("Renamed on GitHub"), since: first }).html)).toEqual([])
  })

  test("a template built on this board through an extension carries no stamp and no badge layer", () => {
    expect(buildIssues(SRC, opts())).toMatch(/data-nk="epic\/E1"/)
    const html = buildIssues(SRC, { ...opts(), ext: { template: "implementation", stage: "implementation" } })
    expect(html).not.toMatch(/data-nk="(epic|issue|edit|milestone|q)\//)
    expect(html).not.toContain("brainstormNew")
    expect(html).not.toContain(".newmark{")
  })

  test("the badge layer passes under the sticky bar and stays above every other layer of the page", () => {
    const page = buildIssuesWith(CHANGED, opts()).html, bar = zIndexOf(page, ".bar"), marks = zIndexOf(page, ".newmarks")
    expect(marks).toBeLessThan(bar)
    for (const z of zIndexes(page).filter((z) => z < bar && z !== marks)) expect(z).toBeLessThanOrEqual(marks)
  })

  test("the page badges each stamped element in its own layer, in its language, with a count in the bar, and a × marks one read", async () => {
    const fr = (s: string) => s.replace("template: issues", "template: issues\nlang: fr")
    const first = buildIssuesWith(fr(SRC), opts()).manifest
    const w = await runPage(buildIssuesWith(fr(CHANGED), { ...opts(), since: first }).html)
    const marks = [...w.document.querySelectorAll(".newmarks .newmark")] as any[]
    expect(marks.map((m) => m.newFor.getAttribute("data-nk")).sort()).toEqual(["edit/X-1", "epic/E1", "issue/I1", "q/Q1"])
    expect(marks[0].firstChild.textContent).toBe("nouveau")
    expect(w.document.querySelector("main .newmark")).toBeNull()
    expect(w.document.getElementById("newAll").textContent).toBe("4 nouveautés")
    marks[0].querySelector("button").click()
    expect(w.document.querySelectorAll(".newmarks .newmark")).toHaveLength(3)
    expect(w.document.getElementById("newAll").textContent).toBe("3 nouveautés")
  })

  test("an epic heading carries data-newopen while its badge shows, and loses it when the badge is dismissed", async () => {
    const first = buildIssuesWith(SRC, opts()).manifest
    const w = await runPage(buildIssuesWith(CHANGED, { ...opts(), since: first }).html)
    const h2 = w.document.querySelector('h2[data-nk="epic/E1"]')
    expect(h2.hasAttribute("data-new")).toBe(true)
    expect(h2.hasAttribute("data-newopen")).toBe(true)
    expect(w.document.querySelector('[data-nk="issue/I2"]').hasAttribute("data-newopen")).toBe(false)
    const mark = ([...w.document.querySelectorAll(".newmarks .newmark")] as any[]).find((m) => m.newFor === h2)
    mark.querySelector("button").click()
    expect(h2.hasAttribute("data-new")).toBe(true)
    expect(h2.hasAttribute("data-newopen")).toBe(false)
  })

  test("the quick list names each element by its title and its zone, and mark all read empties it", async () => {
    const first = buildIssuesWith(SRC, opts()).manifest
    const w = await runPage(buildIssuesWith(CHANGED, { ...opts(), since: first }).html)
    w.document.getElementById("newAll").click()
    const rows = [...w.document.querySelectorAll("#newList li .newgo")].map((b: any) => b.textContent.replace(/\s+/g, " ").trim())
    expect(rows.some((r: string) => r.includes("Issue one, reworded"))).toBe(true)
    expect(rows.some((r: string) => r.includes("Another title"))).toBe(true)
    w.document.getElementById("newAllRead").click()
    expect(w.document.querySelectorAll(".newmarks .newmark")).toHaveLength(0)
  })

  test("the command line keeps the manifest beside the board, so a second build badges what moved", () => {
    const d = mkdtempSync(join(tmpdir(), "issues-new-cli-"))
    const src = join(d, "i.md"), out = join(d, "i.board.html")
    writeFileSync(src, SRC)
    const build = () => execFileSync("bun", [join(import.meta.dir, "../Board.ts"), src, "--out", out, "--no-diagrams", "--no-gh"], { encoding: "utf8" })
    build()
    expect(JSON.parse(readFileSync(join(d, "i.board.manifest.json"), "utf8")).stamped).toEqual([])
    writeFileSync(src, CHANGED)
    build()
    expect(stamped(readFileSync(out, "utf8"))).toEqual(["edit/X-1", "epic/E1", "issue/I1", "q/Q1"])
  })

  test("the issues CLI keeps its manifest the same way", () => {
    const d = mkdtempSync(join(tmpdir(), "issues-new-own-"))
    const src = join(d, "i.md"), out = join(d, "i.html")
    writeFileSync(src, SRC)
    const build = () => execFileSync("bun", [join(import.meta.dir, "Issues.ts"), src, "--out", out, "--no-diagrams", "--no-gh"], { encoding: "utf8" })
    build()
    writeFileSync(src, CHANGED)
    build()
    expect(stamped(readFileSync(out, "utf8"))).toEqual(["edit/X-1", "epic/E1", "issue/I1", "q/Q1"])
  })
})
