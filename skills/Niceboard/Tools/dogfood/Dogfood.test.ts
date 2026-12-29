/**
 * dogfood/Dogfood.ts: the Dogfooding board (`template: dogfood`), where a Dogfooding run is read and triaged. Owned
 * by the skill that drives the runs. A run is data: results.json, findings.new.json, delta.json and the
 * scenarios file; the board renders them, states the release answer from them and never takes it from the source.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { Window } from "happy-dom"
import { buildDogfood, DogfoodError, loadRun, parseDogfood, readinessOf } from "./Dogfood.ts"

const root = mkdtempSync(join(tmpdir(), "dogfood-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const RUN = "20261102-120000"
const runDir = join(root, "runs", RUN)
mkdirSync(join(runDir, "shots"), { recursive: true })
writeFileSync(join(runDir, "shots", "a-0.png"), "png")

const scenario = (id: string, verdict: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Scenario ${id}`, verdict, elapsedMs: 1200,
  assertions: [{ kind: "exists", selector: "#x", pass: verdict === "pass", actual: "1 match(es)", expected: "at least 1" }],
  shots: [{ label: `${id} shot`, kind: "full", file: `${id}-0.png`, width: 800, height: 600, buildTag: "abc123" }], ...extra,
})
function writeRun(over: { results?: any; findings?: any[]; delta?: any | null; scenarios?: any[] } = {}) {
  const results = over.results ?? {
    runId: RUN, appName: "The app", baseUrl: "http://localhost:8880", startedAt: "2026-11-02T12:00:00Z", finishedAt: "2026-11-02T12:30:00Z",
    harness: "real Chrome", identityStart: { capturedAt: "x", assets: { "/": "deadbeef" }, tag: "abc123" }, identityEnd: { capturedAt: "y", assets: { "/": "deadbeef" }, tag: "abc123" },
    buildMoved: false, consoleCoverage: "post-injection-only",
    scenarios: [scenario("a", "pass"), scenario("b", "fail", { stepError: { index: 2, op: "clickSel", message: "no #send" } }), scenario("c", "partial"), scenario("d", "blocked")],
  }
  writeFileSync(join(runDir, "results.json"), JSON.stringify(results))
  const findings = over.findings ?? [
    { id: "b/send-dead", scenarioId: "b", kind: "functional", tier: "blocker", title: "Send does nothing", mechanism: "#send is covered", evidence: "elementFromPoint(1,2) returned <div class=footer>", status: "new", firstSeen: RUN, lastSeen: RUN, shots: ["b shot"] },
    { id: "c/contrast", scenarioId: "c", kind: "design", tier: "minor", title: "Grey on grey", mechanism: ".muted colour", evidence: "color rgb(1,1,1) on rgb(1,1,1)", status: "new", firstSeen: RUN, lastSeen: RUN },
  ]
  writeFileSync(join(runDir, "findings.new.json"), JSON.stringify({ version: 1, findings }))
  const delta = over.delta === undefined ? { runId: RUN, baselineRunId: "20261101-000000", findings: { new: ["b/send-dead"], regressed: [], fixed: ["old/gone"], open: ["c/contrast"] }, coverage: { added: [], retired: [] }, verdicts: [] } : over.delta
  if (delta) writeFileSync(join(runDir, "delta.json"), JSON.stringify(delta)); else rmSync(join(runDir, "delta.json"), { force: true })
  writeFileSync(join(root, "findings.json"), JSON.stringify({ version: 1, findings: [...findings, { id: "old/gone", scenarioId: "a", kind: "functional", tier: "major", title: "Old one", mechanism: "m", evidence: "e", status: "fixed", firstSeen: "1", lastSeen: "2" }] }))
  writeFileSync(join(root, "scenarios.json"), JSON.stringify({ version: 1, scenarios: over.scenarios ?? [
    { id: "a", title: "A", anchor: { kind: "enum", file: "ui/src/lib/types.ts", symbol: "Status", member: "open" }, shape: "crud", driver: "pm" },
    { id: "b", title: "B", anchor: { kind: "readme", note: "README § Send" }, shape: "peer", driver: "builder" },
    { id: "c", title: "C", anchor: { kind: "generic" }, shape: "crud", driver: "builder-2" },
    { id: "d", title: "D", anchor: { kind: "generic" }, shape: "auth", driver: "pm" },
  ] }))
}
const SRC = `---\ntemplate: dogfood\nrun: .\n---\n\n# The app, the *final* dogfood\n\nThree lanes drove the app.\n`
const build = (src = SRC) => buildDogfood(src, { out: join(runDir, "board.html"), source: "board.md", sourcePath: join(runDir, "board.md"), drawer: false })

function page(html: string) {
  const w = new Window({ url: "http://localhost/board.html", width: 1300, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS", "matchMedia"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x }, w.matchMedia)
  return { w, $: (s: string) => w.document.querySelector(s), $$: (s: string) => Array.from(w.document.querySelectorAll(s)) as any[] }
}
const click = (p: any, el: any) => el.dispatchEvent(new p.w.MouseEvent("click", { bubbles: true, cancelable: true }))

describe("the release answer is computed from the run, never authored", () => {
  test("a failing, erroring or blocked scenario, or an unresolved blocker finding, says not ready and names each", () => {
    writeRun()
    const r = readinessOf(loadRun(runDir, root))
    expect(r.ready).toBe(false)
    expect(r.blocking.map((b) => b.id)).toEqual(["b", "d", "b/send-dead"])
  })
  test("every scenario passing or partial with no open blocker says ready, and counts the open majors", () => {
    writeRun({ results: undefined, findings: [{ id: "a/x", scenarioId: "a", kind: "design", tier: "major", title: "T", mechanism: "m", evidence: "e", status: "new", firstSeen: RUN, lastSeen: RUN }], delta: { runId: RUN, baselineRunId: null, findings: { new: ["a/x"], regressed: [], fixed: [], open: [] }, coverage: { added: [], retired: [] }, verdicts: [] } })
    const m = loadRun(runDir, root)
    m.scenarios = m.scenarios.filter((s) => s.verdict === "pass" || s.verdict === "partial")
    const r = readinessOf(m)
    expect(r.ready).toBe(true)
    expect(r.majors).toBe(1)
  })
  test("a run that drove nothing is never ready", () => {
    writeRun()
    const m = loadRun(runDir, root); m.scenarios = []
    expect(readinessOf(m).ready).toBe(false)
  })
  test("a source that writes its own verdict is refused", () => {
    writeRun()
    expect(() => build(SRC.replace("run: .", "run: .\nverdict: ready"))).toThrow(/verdict.*computed/)
  })
})

describe("the Dogfooding board", () => {
  test("build identity, run coordinates and the answer lead; the tally counts scenarios, tiers and the delta", () => {
    writeRun()
    const p = page(build())
    expect(p.$("#answer").textContent).toContain("Not ready")
    expect(p.$("#answer a[href='#sc-b']")).not.toBeNull()
    expect(p.$("#answer a[href='#f-b/send-dead']")).not.toBeNull()
    const id = p.$("#identity").textContent
    for (const s of ["abc123", RUN, "http://localhost:8880", "real Chrome", "20261101-000000"]) expect(id).toContain(s)
    const tally = p.$$(".tally > div").map((d) => d.textContent)
    expect(tally.some((t) => /^1\s*passed/.test(t))).toBe(true)
    expect(tally.some((t) => /^1\s*failed/.test(t))).toBe(true)
    expect(tally.some((t) => /^1\s*blocked/.test(t))).toBe(true)
    expect(tally.some((t) => /^1\s*blocker/.test(t))).toBe(true)
    expect(tally.some((t) => /^1\s*new/.test(t))).toBe(true)
    expect(tally.some((t) => /^1\s*fixed/.test(t))).toBe(true)
  })

  test("the matrix has one row per scenario with its area and driver, and filters by status, area and driver", () => {
    writeRun()
    const p = page(build())
    expect(p.$$("#matrix tr[data-sc]").map((r) => [r.dataset.sc, r.dataset.verdict, r.dataset.area, r.dataset.driver])).toEqual([
      ["b", "fail", "peer", "builder"], ["d", "blocked", "auth", "pm"], ["c", "partial", "crud", "builder-2"], ["a", "pass", "crud", "pm"],
    ])
    const shown = () => p.$$("#matrix tr[data-sc]").filter((r) => !r.hidden).map((r) => r.dataset.sc)
    click(p, p.$('[data-filter="verdict"][data-v="fail"]'))
    expect(shown()).toEqual(["b"])
    click(p, p.$('[data-filter="verdict"][data-v="fail"]'))
    click(p, p.$('[data-filter="driver"][data-v="pm"]'))
    expect(shown()).toEqual(["d", "a"])
    click(p, p.$('[data-filter="area"][data-v="crud"]'))
    expect(shown()).toEqual(["a"])
    expect(p.$('#sc-b').textContent).toContain("no #send")
  })

  test("each finding is a card with its zoomable shot, verbatim evidence, source anchor, status and driver", () => {
    writeRun()
    const p = page(build())
    const f = p.$('.finding[data-id="b/send-dead"]')
    expect(f.dataset.tier).toBe("blocker")
    expect(f.dataset.status).toBe("new")
    expect(f.querySelector(".evidence").textContent).toContain("elementFromPoint(1,2) returned <div class=footer>")
    expect(f.querySelector(".anchor").textContent).toContain("README § Send")
    expect(f.querySelector(".driver").textContent).toContain("builder")
    const fig = f.querySelector("figure.shot [data-zoom][data-zoom-html]")
    expect(fig.querySelector("img").getAttribute("src")).toBe("shots/b-0.png")
    expect(p.$("#dv")).not.toBeNull()
    // a design finding sits in the design critique column, with the anchor of its scenario's source
    expect(p.$('#design .finding[data-id="c/contrast"]')).not.toBeNull()
    expect(p.$('#functional .finding[data-id="c/contrast"]')).toBeNull()
    expect(p.$('.finding[data-id="old/gone"]')).toBeNull()
    expect(p.$("#fixed").textContent).toContain("Old one")
  })

  test("a finding names the lane that wrote it when it carries one, else its scenario's driver", () => {
    writeRun({ findings: [{ id: "a/lane", scenarioId: "a", kind: "functional", tier: "minor", title: "T", mechanism: "m", evidence: "e", status: "new", firstSeen: RUN, lastSeen: RUN, lane: "builder-2" }], delta: null })
    const p = page(build())
    expect(p.$('.finding[data-id="a/lane"] .driver').textContent).toContain("builder-2")
    expect(p.$("#identity").textContent).toContain("no diff")
  })

  test("the triage picks leave as a work order grouped by pick, with copy my answers", () => {
    writeRun()
    const p = page(build())
    expect(p.w.brainstormAnswers()).toBe("")
    click(p, p.$('.finding[data-id="b/send-dead"] [data-pick="issue"]'))
    click(p, p.$('.finding[data-id="c/contrast"] [data-pick="notbug"]'))
    const t = p.$('.finding[data-id="c/contrast"] textarea[data-note]')
    t.value = "intended"; t.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    const md = p.w.brainstormAnswers()
    expect(md).toContain("## File an issue")
    expect(md).toContain("- **b/send-dead** (blocker, functional, builder): Send does nothing")
    expect(md).toContain("## Not a bug")
    expect(md).toContain("intended")
    // clicking the pick again clears it
    click(p, p.$('.finding[data-id="b/send-dead"] [data-pick="issue"]'))
    expect(p.w.brainstormAnswers()).not.toContain("## File an issue")
  })

  test("a missing run file or a malformed results.json stops the build", () => {
    writeRun()
    expect(() => build(SRC.replace("run: .", "run: ./nope"))).toThrow(DogfoodError)
    writeFileSync(join(runDir, "results.json"), "{")
    expect(() => build()).toThrow(/results.json is not valid JSON/)
  })

  test("parseDogfood reads the frontmatter and the title", () => {
    expect(parseDogfood(SRC)).toMatchObject({ run: ".", title: "The app, the *final* dogfood" })
  })

  test("Board.ts compiles a template: dogfood source beside it", () => {
    writeRun()
    writeFileSync(join(runDir, "board.md"), SRC)
    const r = spawnSync("bun", [join(import.meta.dir, "..", "Board.ts"), join(runDir, "board.md"), "--no-drawer"], { encoding: "utf8" })
    expect(r.stderr).toBe("")
    expect(r.status).toBe(0)
    expect(r.stdout.trim()).toBe(join(runDir, "board.html"))
  })
})
