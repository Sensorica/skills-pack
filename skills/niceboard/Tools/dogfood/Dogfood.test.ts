/**
 * dogfood/Dogfood.ts: the Dogfooding board (`template: dogfood`), where a Dogfooding run is read and triaged. Owned
 * by the skill that drives the runs. A run is data: results.json, findings.new.json, delta.json and the
 * scenarios file; the board renders them, states the release answer from them and never takes it from the source.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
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
// a valid 1x1 PNG, so a shot the board links really displays
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
// the scenarios that carry findings have their capture on disk; d (blocked, no finding) has none, which is a caveat
for (const id of ["a", "b", "c"]) writeFileSync(join(runDir, "shots", `${id}-0.png`), PNG)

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
    expect(p.$("#triage-fixed").textContent).toContain("Old one")
  })

  test("a critique written to the contract (no status, firstSeen or lastSeen) takes those fields from the ledger", () => {
    writeRun({ delta: null })
    const bare = { id: "b/send-dead", scenarioId: "b", kind: "functional", tier: "blocker", title: "Send does nothing", mechanism: "#send is covered", evidence: "elementFromPoint(1,2) returned <div class=footer>" }
    writeFileSync(join(runDir, "findings.new.json"), JSON.stringify({ findings: [bare] }))
    const p = page(build())
    expect(p.$('.finding[data-id="b/send-dead"] .seen').textContent).toContain(`first seen ${RUN}`)
  })

  test("a finding no ledger has yet, on a run with no diff, is first and last seen in this run", () => {
    writeRun({ findings: [], delta: null })
    const fresh = { id: "b/brand-new", scenarioId: "b", kind: "functional", tier: "minor", title: "Brand new", mechanism: "m", evidence: "e" }
    writeFileSync(join(runDir, "findings.new.json"), JSON.stringify({ findings: [fresh] }))
    const p = page(build())
    expect(p.$('.finding[data-id="b/brand-new"] .seen').textContent).toContain(`first seen ${RUN}`)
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

// One board per run: the board is a run's only
// report, so everything e2e.html and design.html carried is here, and every verdict on it comes from run data.
describe("the one board replaces e2e.html and design.html", () => {
  const BASE = "20261101-000000"
  const delta = (findings: Record<string, string[]>, coverage = { added: [] as string[], retired: [] as string[] }) =>
    ({ runId: RUN, baselineRunId: BASE, findings: { new: [], regressed: [], fixed: [], open: [], ...findings }, coverage, verdicts: [] })

  test("a finding without a measurement is refused, and the refusal names it", () => {
    for (const evidence of ["", "   ", undefined]) {
      writeRun({ findings: [{ id: "b/unmeasured", scenarioId: "b", kind: "design", tier: "minor", title: "Looks off", mechanism: "m", ...(evidence === undefined ? {} : { evidence }) }], delta: null })
      expect(() => build()).toThrow(DogfoodError)
      expect(() => build()).toThrow(/b\/unmeasured.*measurement/)
    }
  })

  test("both finding families carry their verbatim measurement and their screenshot path", () => {
    writeRun()
    const p = page(build())
    const fn = p.$('#functional .finding[data-id="b/send-dead"]'), ds = p.$('#design .finding[data-id="c/contrast"]')
    expect(fn.querySelector(".evidence").textContent).toContain("elementFromPoint(1,2) returned <div class=footer>")
    expect(ds.querySelector(".evidence").textContent).toContain("color rgb(1,1,1) on rgb(1,1,1)")
    expect(fn.querySelector("figure.shot img").getAttribute("src")).toBe("shots/b-0.png")
    // a design finding naming no shot shows its scenario's
    expect(ds.querySelector("figure.shot img").getAttribute("src")).toBe("shots/c-0.png")
  })

  test("a shot label another scenario captured resolves; a label no scenario captured is refused", () => {
    writeRun({ findings: [{ id: "c/cross", scenarioId: "c", kind: "design", tier: "minor", title: "T", mechanism: "m", evidence: "e", shots: ["a shot"] }], delta: null })
    expect(page(build()).$('.finding[data-id="c/cross"] figure.shot img').getAttribute("src")).toBe("shots/a-0.png")
    writeRun({ findings: [{ id: "c/ghost", scenarioId: "c", kind: "design", tier: "minor", title: "T", mechanism: "m", evidence: "e", shots: ["never taken"] }], delta: null })
    expect(() => build()).toThrow(/c\/ghost.*never taken/)
  })

  test("a finding's capture whose bytes are not an image is refused, naming the finding and the file; PNG, JPEG and WebP pass", () => {
    const shotFile = join(runDir, "shots", "c-0.png")
    const finding = { id: "c/capture", scenarioId: "c", kind: "design", tier: "minor", title: "T", mechanism: "m", evidence: "e", shots: ["c shot"] }
    try {
      for (const bytes of [Buffer.from('{"not":"an image"}'), Buffer.from("png"), Buffer.alloc(0)]) {
        writeRun({ findings: [finding], delta: null })
        writeFileSync(shotFile, bytes)
        expect(() => build()).toThrow(DogfoodError)
        expect(() => build()).toThrow(/c\/capture.*c-0\.png.*not an image/)
      }
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])
      const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x1a, 0, 0, 0]), Buffer.from("WEBPVP8 ")])
      for (const bytes of [PNG, jpeg, webp]) {
        writeRun({ findings: [finding], delta: null })
        writeFileSync(shotFile, bytes)
        expect(page(build()).$('.finding[data-id="c/capture"] figure.shot img').getAttribute("src")).toBe("shots/c-0.png")
      }
    } finally { writeFileSync(shotFile, PNG) }
  })

  test("a finding's capture that is missing from shots/ is refused, naming the finding and the file", () => {
    const shotFile = join(runDir, "shots", "c-0.png")
    try {
      writeRun({ findings: [{ id: "c/gone", scenarioId: "c", kind: "design", tier: "minor", title: "T", mechanism: "m", evidence: "e", shots: ["c shot"] }], delta: null })
      rmSync(shotFile, { force: true })
      expect(() => build()).toThrow(DogfoodError)
      expect(() => build()).toThrow(/c\/gone.*c-0\.png.*missing/)
      // a finding naming no shot shows its scenario's, and those must be on disk too
      writeRun({ findings: [{ id: "c/gone2", scenarioId: "c", kind: "design", tier: "minor", title: "T", mechanism: "m", evidence: "e" }], delta: null })
      expect(() => build()).toThrow(/c\/gone2.*c-0\.png.*missing/)
    } finally { writeFileSync(shotFile, PNG) }
  })

  test("a label not on the finding's own scenario that matches in more than one scenario is refused as ambiguous", () => {
    const res = (labels: Record<string, string>) => ({
      runId: RUN, appName: "The app", baseUrl: "http://localhost:8880", startedAt: "2026-11-02T12:00:00Z", finishedAt: "2026-11-02T12:30:00Z", harness: "real Chrome", buildMoved: false, consoleCoverage: "post-injection-only",
      scenarios: ["a", "b", "c"].map((id) => scenario(id, "pass", { shots: [{ label: labels[id] ?? `${id} shot`, kind: "full", file: `${id}-0.png`, width: 1, height: 1 }] })),
    })
    const f = { id: "c/which", scenarioId: "c", kind: "design", tier: "minor", title: "T", mechanism: "m", evidence: "e", shots: ["the composer"] }
    writeRun({ results: res({ a: "the composer", b: "the composer" }), findings: [f], delta: null })
    expect(() => build()).toThrow(DogfoodError)
    expect(() => build()).toThrow(/c\/which.*"the composer".*ambiguous.*a.*b/)
    // the same label on the finding's own scenario wins, with no ambiguity
    writeRun({ results: res({ a: "the composer", b: "the composer", c: "the composer" }), findings: [f], delta: null })
    expect(page(build()).$('.finding[data-id="c/which"] figure.shot img').getAttribute("src")).toBe("shots/c-0.png")
    // a label found on exactly one other scenario still resolves
    writeRun({ results: res({ a: "the composer" }), findings: [f], delta: null })
    expect(page(build()).$('.finding[data-id="c/which"] figure.shot img').getAttribute("src")).toBe("shots/a-0.png")
  })

  test("the triage groups regressed, new and fixed since the baseline from delta.json, with the coverage delta", () => {
    writeRun({ delta: delta({ new: ["b/send-dead"], regressed: ["c/contrast"], fixed: ["old/gone"] }, { added: ["e"], retired: ["z"] }) })
    const p = page(build())
    expect(p.$("#triage-regressed").textContent).toContain("Grey on grey")
    expect(p.$("#triage-regressed a[href='#f-c/contrast']")).not.toBeNull()
    expect(p.$("#triage-new").textContent).toContain("Send does nothing")
    expect(p.$("#triage-new").textContent).not.toContain("Grey on grey")
    expect(p.$("#triage-fixed").textContent).toContain("Old one")
    const cov = p.$("#triage-coverage").textContent
    expect(cov).toContain("added e")
    expect(cov).toContain("retired z")
    expect(p.$('.finding[data-id="c/contrast"]').dataset.status).toBe("regressed")
  })

  test("without a diff the triage says so instead of reading everything as a change", () => {
    writeRun({ delta: null })
    expect(page(build()).$("#triage").textContent).toContain("No diff")
  })

  test("the user's calls are decision cards: a pick group on every finding, and the baseline call for the run", () => {
    writeRun()
    const p = page(build())
    expect(p.$$(".finding .picks.decision").length).toBe(p.$$(".finding").length)
    const card = p.$("#decisions #decide-baseline.decision")
    expect(card).not.toBeNull()
    expect(card.querySelector('[data-run-pick="promote"]')).not.toBeNull()
    expect(card.querySelector('[data-run-pick="keep"]')).not.toBeNull()
    // the lean is computed: a run that is not ready leans to keeping the current baseline
    expect(card.querySelector('[data-run-pick="keep"]').classList.contains("lean")).toBe(true)
    click(p, card.querySelector('[data-run-pick="promote"]'))
    const md = p.w.brainstormAnswers()
    expect(md).toContain("## Baseline")
    expect(md).toContain(`--run-id ${RUN} --promote-baseline`)
    click(p, card.querySelector('[data-run-pick="promote"]'))
    expect(p.w.brainstormAnswers()).not.toContain("## Baseline")
  })

  test("a ready run leans to promoting itself as the baseline", () => {
    writeRun({ findings: [], delta: delta({}) })
    const res = JSON.parse(readFileSync(join(runDir, "results.json"), "utf8"))
    res.scenarios = [scenario("a", "pass")]
    writeFileSync(join(runDir, "results.json"), JSON.stringify(res))
    const p = page(build())
    expect(p.$("#answer").textContent).toContain("Ready")
    expect(p.$('#decide-baseline [data-run-pick="promote"]').classList.contains("lean")).toBe(true)
  })

  test("the screenshot record shows every shot grouped by scenario, and what already works carries its expectation", () => {
    writeRun({ scenarios: [
      { id: "a", title: "A", anchor: { kind: "generic" }, shape: "crud", driver: "pm", expectation: "the list shows every request" },
      { id: "b", title: "B", anchor: { kind: "generic" }, shape: "peer", driver: "builder" },
      { id: "c", title: "C", anchor: { kind: "generic" }, shape: "crud", driver: "builder" },
      { id: "d", title: "D", anchor: { kind: "generic" }, shape: "auth", driver: "pm" },
    ] })
    const p = page(build())
    expect(p.$$("#shot-record [data-rec]").map((s) => s.dataset.rec)).toEqual(["a", "b", "c", "d"])
    expect(p.$$("#shot-record figure.shot img").map((i) => i.getAttribute("src"))).toEqual(["shots/a-0.png", "shots/b-0.png", "shots/c-0.png", "shots/d-0.png"])
    expect(p.$("#works").textContent).toContain("the list shows every request")
  })

  test("the identity states how shots are carried, and a shot missing from shots/ is a stated caveat", () => {
    writeRun()
    const p = page(build())
    expect(p.$("#identity").textContent).toContain("4 shots linked from shots/")
    // d-0.png, the capture of a scenario with no finding, is the one not on disk in this fixture
    expect(p.$("#identity .caveats").textContent).toContain("1 of 4 shots are missing from shots/")
  })

  test("the baseline links to the page that run has: its board, else its e2e.html from before the one board", () => {
    const baseDir = join(root, "runs", BASE)
    rmSync(baseDir, { recursive: true, force: true })
    writeRun()
    expect(page(build()).$("#identity a.baseline")).toBeNull()
    mkdirSync(baseDir, { recursive: true })
    writeFileSync(join(baseDir, "e2e.html"), "<!doctype html><title>old</title>")
    expect(page(build()).$("#identity a.baseline").getAttribute("href")).toBe(`../${BASE}/e2e.html`)
    writeFileSync(join(baseDir, "board.html"), "<!doctype html><title>old board</title>")
    expect(page(build()).$("#identity a.baseline").getAttribute("href")).toBe(`../${BASE}/board.html`)
    rmSync(baseDir, { recursive: true, force: true })
  })
})
