import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { Window } from "happy-dom"
import { gatherLocal, type ForgeDeps } from "./Gather.ts"
import { ledgerFor, planOf, recordsOf, resultFor, resultsOf } from "./Plan.ts"
import { checkoutRoots } from "../shared/lifecycle.ts"
import { buildPR, PRBoardError } from "./PR.ts"

// The plan step of the Implementation board: a branch where each seed sits at a different status, so every status is
// asserted from fixture data rather than typed.
const root = mkdtempSync(join(tmpdir(), "plan-board-"))
const repo = join(root, "repo"), dir = join(root, "board")
const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" })
  if (r.exitCode !== 0) throw new Error(r.stderr.toString())
  return r.stdout.toString().trim()
}
const put = (p: string, text: string) => { mkdirSync(join(repo, p, ".."), { recursive: true }); writeFileSync(join(repo, p), text) }
mkdirSync(repo)
git("init", "-q", "-b", "main")
put("src/old.ts", "export const old = 1\n")
git("add", ".")
git("commit", "-q", "-m", "base")
git("checkout", "-q", "-b", "feat/plan")
put("src/branch.ts", "export const b = 1\n")
put("src/tested.ts", "export const t = 1\n")
put("tests/tested.test.ts", "// tested\n")
put("src/pass.ts", "export const p = 1\n")
put("tests/pass.test.ts", "// pass\n")
put("src/fail.ts", "export const f = 1\n")
put("tests/fail.test.ts", "// fail\n")
git("add", ".")
git("commit", "-q", "-m", "work")

const seed = (path: string, test: string, iface: string) => ({ title: `Implement ${path}`, path, test, interface: iface, requirements: ["S1"], lang: "typescript" })
const SEEDS = { source: "x-interfaces.md", seeds: [
  seed("src/absent.ts", "tests/absent.test.ts", "IF1"), // not at the head
  seed("src/old.ts", "tests/old.test.ts", "IF2"), // at the head, unchanged since the base
  seed("src/branch.ts", "tests/branch.test.ts", "IF3"), // changed, no test yet
  seed("src/tested.ts", "tests/tested.test.ts", "IF4"), // changed, test present, no result
  seed("src/pass.ts", "tests/pass.test.ts", "IF5"),
  seed("src/fail.ts", "tests/fail.test.ts", "IF6"),
] }
const noForge: ForgeDeps = { gh: () => { throw new Error("gh") }, gitea: () => { throw new Error("gitea") }, viewed: () => { throw new Error("viewed") } }

afterAll(() => rmSync(root, { recursive: true, force: true }))

const setup = async () => {
  const { data } = await gatherLocal("feat/plan", "main", repo, dir, false, false, noForge)
  writeFileSync(join(dir, "x.board.issues.json"), JSON.stringify(SEEDS))
  writeFileSync(join(dir, "report.json"), JSON.stringify({ testResults: [{ name: join(repo, "tests/pass.test.ts"), status: "passed" }, { name: join(repo, "tests/fail.test.ts"), status: "failed" }] }))
  mkdirSync(join(dir, "cov", "chains"), { recursive: true })
  writeFileSync(join(dir, "cov", "chains", "builder.jsonl"), [
    { seq: 1, agent: "builder", type: "join", ts: "2026-10-27T01:00:00Z", body: { note: "src/branch.ts" } },
    { seq: 2, agent: "builder", type: "event", ts: "2026-10-27T01:10:00Z", body: { what: "U5 started on src/branch.ts" } },
    { seq: 3, agent: "builder", type: "event", ts: "2026-10-27T01:20:00Z", body: { what: "U5 pushed src/branch.ts at abc" } },
  ].map((r) => JSON.stringify(r)).join("\n") + "\n")
  return data
}
const SRC = "---\ntemplate: pr\ndata: feat-plan.pr.json\nplan: x.board.issues.json\ntests: report.json\ncovenant: cov\nlifecycle: implementation\nlifecycle-interfaces: http://127.0.0.1:4396/x-interfaces.html\n---\n\nReading.\n"

describe("the plan step", () => {
  test("one card per seed, each status read off the branch and the test report", async () => {
    const d = await setup()
    const plan = planOf({ plan: "x.board.issues.json", tests: "report.json" }, d, join(dir, "feat-plan.md"))!
    expect(plan.cards.map((c) => [c.path, c.status])).toEqual([
      ["src/absent.ts", "not-started"],
      ["src/old.ts", "not-started"],
      ["src/branch.ts", "in-branch"],
      ["src/tested.ts", "tested"],
      ["src/pass.ts", "passing"],
      ["src/fail.ts", "failing"],
    ])
    expect(plan.report).toBe(true)
  })

  test("without a test report nothing is passing: a tested file stays tested", async () => {
    const d = await setup()
    const plan = planOf({ plan: "x.board.issues.json" }, d, join(dir, "feat-plan.md"))!
    expect(plan.cards.find((c) => c.path === "src/pass.ts")!.status).toBe("tested")
    expect(plan.report).toBe(false)
  })

  test("a missing seeds file fails the build with its path named", async () => {
    await setup()
    const src = SRC.replace("plan: x.board.issues.json", "plan: missing.board.issues.json")
    expect(() => buildPR(src, { sourcePath: join(dir, "feat-plan.md"), out: join(dir, "feat-plan.html"), source: "feat-plan.md", drawer: false })).toThrow(PRBoardError)
    expect(() => buildPR(src, { sourcePath: join(dir, "feat-plan.md"), out: join(dir, "feat-plan.html"), source: "feat-plan.md", drawer: false })).toThrow(join(dir, "missing.board.issues.json"))
  })

  test("a card shows the latest ledger record naming its path, joins ignored", async () => {
    const d = await setup()
    const plan = planOf({ plan: "x.board.issues.json", covenant: "cov" }, d, join(dir, "feat-plan.md"))!
    expect(plan.cards.find((c) => c.path === "src/branch.ts")!.ledger).toEqual({ agent: "builder", seq: 3, type: "event", ts: "2026-10-27T01:20:00Z", what: "U5 pushed src/branch.ts at abc" })
    expect(plan.cards.find((c) => c.path === "src/old.ts")!.ledger).toBeUndefined()
  })

  test("the board opens on the plan; a card links its contract and opens its file in the editor", async () => {
    await setup()
    const html = buildPR(SRC, { sourcePath: join(dir, "feat-plan.md"), out: join(dir, "feat-plan.html"), source: "feat-plan.md", drawer: false })
    // as board-dom.test.ts does: scripts inert in happy-dom, executed one by one in Bun's realm with the window as their scope
    const w = new Window({ url: "http://localhost/feat-plan.html?ephemeral", width: 1400, height: 900 }) as any
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    w.document.write(html)
    const keep = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "Promise", "Symbol", "Map", "Set", "WeakMap", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "Uint8Array", "globalThis"])
    const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !keep.has(k) && k in t })
    for (const sc of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + sc.textContent + "\n}")(w, scope)
    const $ = (s: string) => w.document.querySelector(s)
    expect(Array.from(w.document.querySelectorAll("#tabs [data-tab]")).map((t: any) => t.dataset.tab)).toEqual(["plan", "overview"])
    expect($("#view .plan h1").textContent).toBe("Plan")
    expect(Array.from(w.document.querySelectorAll("#view .pc")).map((c: any) => c.className)).toEqual(["pc ps-not-started", "pc ps-not-started", "pc ps-in-branch", "pc ps-tested", "pc ps-passing", "pc ps-failing"])
    expect($('#view [data-plan="src/branch.ts"] a.iface').getAttribute("href")).toBe("http://127.0.0.1:4396/x-interfaces.html#f=src%2Fbranch.ts")
    expect($('#view [data-plan="src/absent.ts"] button.pc-path')).toBeNull()
    expect($('#view [data-plan="src/branch.ts"] .pc-ledger').textContent).toContain("builder#3 event")
    $('#view [data-plan="src/tested.ts"] button.pc-path').click()
    expect($("#tabs .tab.on").dataset.tab).toBe("file:src/tested.ts")
    expect(Array.from(w.document.querySelectorAll("#tabs [data-close]")).map((t: any) => t.dataset.close)).toEqual(["file:src/tested.ts"])
  })

  test("the Overview has its own address on a plan board, so Back, Forward and reload keep it", async () => {
    await setup()
    const html = buildPR(SRC, { sourcePath: join(dir, "feat-plan.md"), out: join(dir, "feat-plan.html"), source: "feat-plan.md", drawer: false })
    const w = new Window({ url: "http://localhost/feat-plan.html?ephemeral#overview", width: 1400, height: 900 }) as any
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    w.document.write(html)
    const keep = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "Promise", "Symbol", "Map", "Set", "WeakMap", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "Uint8Array", "globalThis"])
    const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !keep.has(k) && k in t })
    for (const sc of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + sc.textContent + "\n}")(w, scope)
    expect(w.document.querySelector("#tabs .tab.on").dataset.tab).toBe("overview")
  })

  test("a public build reads no plan file and carries no plan", async () => {
    await setup()
    const src = SRC.replace("plan: x.board.issues.json", "plan: missing.board.issues.json")
    const html = buildPR(src, { sourcePath: join(dir, "feat-plan.md"), out: join(dir, "pub.html"), source: "feat-plan.md", drawer: false, public: true })
    expect(html).not.toContain("missing.board.issues.json")
    expect(html).toContain('"plan":null')
  })
})

describe("a test result speaks only for work the branch did", () => {
  test("a test written first, passing against an absent or untouched file, leaves it not started; entries from another checkout too", async () => {
    const d = await setup()
    put("tests/tdd.test.ts", "// written first\n")
    put("tests/old.test.ts", "// for the untouched file\n")
    git("add", ".")
    git("commit", "-q", "-m", "tests first")
    const { data } = await gatherLocal("feat/plan", "main", repo, dir, false, false, noForge)
    writeFileSync(join(dir, "tdd.board.issues.json"), JSON.stringify({ seeds: [
      { title: "tdd", path: "src/tdd.ts", test: "tests/tdd.test.ts" }, // the file absent, its test present and passing
      { title: "old", path: "src/old.ts", test: "tests/old.test.ts" }, // the file untouched since the base
      { title: "pass", path: "src/pass.ts", test: "tests/pass.test.ts" }, // real work: still passing
    ] }))
    writeFileSync(join(dir, "tdd-report.json"), JSON.stringify({ testResults: ["tests/tdd.test.ts", "tests/old.test.ts", "tests/pass.test.ts"].map((t) => ({ name: "/elsewhere/checkout/" + t, status: "passed" })) }))
    const cards = planOf({ plan: "tdd.board.issues.json", tests: "tdd-report.json" }, data, join(dir, "feat-plan.md"))!.cards
    expect(cards.map((c) => [c.path, c.status])).toEqual([["src/tdd.ts", "not-started"], ["src/old.ts", "not-started"], ["src/pass.ts", "passing"]])
    expect(d.headSha).not.toBe(data.headSha)
  })

  test("a file whose tests were all skipped is neither passing nor failing", () => {
    const f = join(root, "skipped-report.json")
    writeFileSync(f, JSON.stringify({ testResults: [{ name: "/r/tests/s.test.ts", status: "skipped" }, { name: "/r/tests/p.test.ts", status: "passed" }] }))
    const r = resultsOf(f)
    expect(resultFor(r, "tests/s.test.ts")).toBeUndefined()
    expect(resultFor(r, "tests/p.test.ts")).toBe("passed")
  })
})

describe("the plan's inputs, read defensively", () => {
  test("a ledger record names a path only as a whole path; a null or ts-less line is skipped", () => {
    const cov = join(root, "cov2")
    mkdirSync(join(cov, "chains"), { recursive: true })
    writeFileSync(join(cov, "chains", "b.jsonl"), [
      "null",
      JSON.stringify({ seq: 1, agent: "b", type: "event", body: { what: "no ts src/a.ts" } }),
      JSON.stringify({ seq: 2, agent: "b", type: "event", ts: "2026-10-27T01:00:00Z", body: { what: "edited src/a.ts" } }),
      JSON.stringify({ seq: 3, agent: "b", type: "event", ts: "2026-10-27T02:00:00Z", body: { what: "edited src/a.tsx and lib/src/a.ts" } }),
    ].join("\n") + "\n")
    const recs = recordsOf(cov)
    expect(recs.map((r) => r.seq)).toEqual([2, 3])
    expect(ledgerFor(recs, "src/a.ts")?.seq).toBe(2)
    expect(ledgerFor(recs, "a.ts")).toBeUndefined()
    // a path that ends a sentence is still the path
    const dot = [{ agent: "b", seq: 9, type: "event", ts: "2026-10-27T03:00:00Z", body: { did: "Fixed src/a.ts." } }]
    expect(ledgerFor(dot, "src/a.ts")?.seq).toBe(9)
    expect(ledgerFor([{ ...dot[0]!, body: { did: "Kept src/a.ts.bak" } }], "src/a.ts")).toBeUndefined()
  })

  test("an event's line is its own words: the did field, not the record type", () => {
    const recs = [{ agent: "builder-2", seq: 19, type: "event", ts: "2026-10-27T01:00:00Z", body: { epistemic: "observed", fulfils: "pm#34", did: "U9 done on src/a.ts, local commit ba0018a" } }]
    expect(ledgerFor(recs, "src/a.ts")?.what).toBe("U9 done on src/a.ts, local commit ba0018a")
  })

  test("a test's result is the only report entry for it: two packages' a.test.ts are never guessed between", () => {
    const r = new Map<string, "passed" | "failed">([["/x/packages/one/src/a.test.ts", "passed"], ["/x/packages/two/src/a.test.ts", "failed"], ["/x/tests/b.test.ts", "passed"]])
    expect(resultFor(r, "src/a.test.ts")).toBeUndefined()
    expect(resultFor(r, "packages/two/src/a.test.ts")).toBe("failed")
    expect(resultFor(r, "tests/b.test.ts")).toBe("passed")
  })

  test("a malformed report fails the build with its path named; an entry with no name is skipped", () => {
    const bad = join(root, "bad-report.json")
    writeFileSync(bad, "{ truncated")
    expect(() => resultsOf(bad)).toThrow(bad)
    writeFileSync(bad, JSON.stringify({ testResults: [{ status: "passed" }, { name: "/r/t.test.ts", status: "passed" }] }))
    expect([...resultsOf(bad).keys()]).toEqual(["/r/t.test.ts"])
  })

  test("a stale report cannot mark a seed passing when its test is not at the head; odd seed fields are normalised", async () => {
    const d = await setup()
    writeFileSync(join(dir, "odd.board.issues.json"), JSON.stringify({ seeds: [{ title: "x", path: "src/absent.ts", test: "tests/absent.test.ts", requirements: "S1" }] }))
    writeFileSync(join(dir, "stale.json"), JSON.stringify({ testResults: [{ name: join(repo, "tests/absent.test.ts"), status: "passed" }] }))
    const c = planOf({ plan: "odd.board.issues.json", tests: "stale.json" }, d, join(dir, "feat-plan.md"))!.cards[0]!
    expect(c.status).toBe("not-started")
    expect(c.requirements).toEqual([])
  })
})

// What a reader of a real Implementation board tripped on, each kept as a test.
const domOf = (html: string, url: string) => {
  const w = new Window({ url, width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const keep = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "Promise", "Symbol", "Map", "Set", "WeakMap", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "Uint8Array", "globalThis"])
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !keep.has(k) && k in t })
  for (const sc of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + sc.textContent + "\n}")(w, scope)
  return w
}

describe("dogfood trips", () => {
  test("a card whose seed realises no IF still links its file on the interfaces board", async () => {
    await setup()
    writeFileSync(join(dir, "noif.board.issues.json"), JSON.stringify({ seeds: [{ title: "x", path: "src/branch.ts", test: "tests/branch.test.ts" }] }))
    const html = buildPR(SRC.replace("plan: x.board.issues.json", "plan: noif.board.issues.json"), { sourcePath: join(dir, "feat-plan.md"), out: join(dir, "feat-plan.html"), source: "feat-plan.md", drawer: false })
    const a = domOf(html, "http://localhost/feat-plan.html?ephemeral").document.querySelector('#view [data-plan="src/branch.ts"] a.iface')
    expect(a.getAttribute("href")).toBe("http://127.0.0.1:4396/x-interfaces.html#f=src%2Fbranch.ts")
    expect(a.textContent).toBe("contract ↗")
  })

  test("served live with no head worktree, the Repo tab names the gather, not the server", async () => {
    await setup()
    const html = buildPR(SRC, { sourcePath: join(dir, "feat-plan.md"), out: join(dir, "feat-plan.html"), source: "feat-plan.md", drawer: false })
    const w = domOf(html, "http://localhost/feat-plan.html?ephemeral#r=src/old.ts")
    const text = w.document.querySelector("#view").textContent
    expect(text).toContain("--no-code")
    expect(text).not.toContain("when the board is served live")
  })

  test("a board built in a linked worktree finds the interfaces board and its seeds in the main checkout", async () => {
    await setup()
    // the interfaces board and its seeds live in the main checkout's .local, the usual layout
    mkdirSync(join(repo, ".local", "interfaces"), { recursive: true })
    writeFileSync(join(repo, ".local", "interfaces", "x.md"), "# interfaces\n")
    writeFileSync(join(repo, ".local", "interfaces", "x.board.html"), "<!doctype html><title>interfaces</title>")
    writeFileSync(join(repo, ".local", "interfaces", "x.board.issues.json"), JSON.stringify(SEEDS))
    const wt = join(root, "wt")
    git("worktree", "add", "-q", "--detach", wt, "feat/plan")
    try {
      const out = join(wt, ".local", "forge", "feat-plan")
      const { data } = await gatherLocal("feat/plan", "main", wt, out, false, false, noForge)
      const src = "---\ntemplate: pr\ndata: feat-plan.pr.json\nplan: .local/interfaces/x.board.issues.json\nlifecycle: implementation\nlifecycle-interfaces: .local/interfaces/x.md\n---\n\nReading.\n"
      writeFileSync(join(out, "feat-plan.md"), src)
      expect(planOf({ plan: ".local/interfaces/x.board.issues.json" }, data, join(out, "feat-plan.md"))!.cards).toHaveLength(6)
      const html = buildPR(src, { sourcePath: join(out, "feat-plan.md"), out: join(out, "feat-plan.html"), source: "feat-plan.md", drawer: false })
      const crumb = domOf(html, "file:///x/feat-plan.html").document.querySelector('.lifecycle a.stage[data-stage="interfaces"]')
      expect(crumb.getAttribute("href")).toBe(relative(out, join(repo, ".local", "interfaces", "x.board.html")))
      // a test report is this branch's own output: the main checkout's is never borrowed
      writeFileSync(join(repo, ".local", "interfaces", "report.json"), JSON.stringify({ testResults: [] }))
      expect(() => planOf({ plan: ".local/interfaces/x.board.issues.json", tests: ".local/interfaces/report.json" }, data, join(out, "feat-plan.md"))).toThrow(join(out, ".local/interfaces/report.json"))
    } finally { git("worktree", "remove", "--force", wt) }
  })

  test("a repository with a separate git dir is one checkout, not a worktree of an unrelated folder", () => {
    const sep = join(root, "sep"), other = join(root, "unrelated")
    mkdirSync(other)
    const r = Bun.spawnSync(["git", "init", "-q", "--separate-git-dir", join(other, ".git"), sep], { stdout: "pipe", stderr: "pipe" })
    expect(r.exitCode).toBe(0)
    expect(checkoutRoots(sep)).toEqual([sep])
    expect(checkoutRoots(repo)).toEqual([repo])
  })
})
