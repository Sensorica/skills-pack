// The Interfaces Niceboard, built from its fixtures and driven in a DOM: what the build refuses (every file traces
// up to the architecture and the requirements), the coverage strip, the issue seeds, and the page as the reader
// drives it (tree by component, comments under lines, verdicts, what leaves).
import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildInterfaces, coverageOf, InterfacesError } from "./Interfaces.ts"
import { lifecycleHtml, lifecycleOf } from "../shared/lifecycle.ts"

// the fixtures name each other by repo-relative paths (fixtures/architecture.md), so they are copied into a git repo of
// their own: the guarded read resolves against that repo's root, and no path in the shipped fixtures names this repo
function fixtureRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "iface-repo-"))
  Bun.spawnSync(["git", "init", "-q", repo])
  cpSync(join(import.meta.dir, "fixtures"), join(repo, "fixtures"), { recursive: true })
  return repo
}
const REPO = fixtureRepo()
const FIX = join(REPO, "fixtures/sample.md")
const SRC = readFileSync(FIX, "utf8")
const dir = mkdtempSync(join(tmpdir(), "iface-"))
afterAll(() => { rmSync(dir, { recursive: true, force: true }); rmSync(REPO, { recursive: true, force: true }) })
const build = (src = SRC, name = "b.html") => buildInterfaces(src, { out: join(dir, name), source: "sample.md", sourcePath: FIX, drawer: false })

describe("the build traces every file up", () => {
  test("a file realising an interface the architecture lacks stops the build", () => {
    expect(() => build(SRC.replace("interface: I2", "interface: I9"))).toThrow(/interface I9 is not in the architecture source \(it has I1, I2\)/)
  })
  test("a requirement the requirements source lacks stops the build", () => {
    expect(() => build(SRC.replace("satisfies: [R3]", "satisfies: [R99]"))).toThrow(/requirement R99 is not in the requirements source/)
  })
  test("an architecture path outside the repository is refused, never read", () => {
    expect(() => build(SRC.replace(/^architecture: .*$/m, "architecture: ../../etc/passwd.md"))).toThrow(/must be a repo-relative \.md path with no \.\./)
  })
  test("a thread answer on a line the file does not have stops the build", () => {
    expect(() => build(SRC.replace("enforce.ts#R2", "enforce.ts#R40"))).toThrow(InterfacesError)
  })
})

describe("coverage", () => {
  test("every interface and every accepted Must is realised; R4 (proposed) and R3 (should) are not counted", () => {
    const html = build()
    expect(html).toContain("all 2 realised")
    expect(html).toContain("all 2 carried")
    expect(html).not.toContain(`data-cv="R4"`)
    expect(html).toContain(`data-cv="R1"`)
  })
  test("a file removed leaves its interface and the Must it carried as gaps, tinted and counted", () => {
    const one = SRC.replace(/- path: ui\/src\/lib\/server\/enforce\.ts[\s\S]*?(?=- path: ui\/src\/lib\/server\/log\.ts)/, "").replace(/```board-threads[\s\S]*?```\n/, "")
    const html = build(one, "gap.html")
    expect(html).toContain("1 of 2 not realised")
    expect(html).toContain("1 of 2 carried by no file")
    expect(html).toMatch(/class="cv gap"[^>]*><span class="cvi"[^>]*><\/span>I2</)
    expect(html).toMatch(/class="cv gap"[^>]*><span class="cvi"[^>]*><\/span>R2</)
  })
  test("a dropped file realises nothing", () => {
    const c = coverageOf([{ path: "a.ts", lang: "ts", interface: "I1", satisfies: [], test: "a.test.ts", status: "dropped", code: "", line: 1 }], [{ id: "I1", component: "m", kind: "config", lang: "yaml", signature: "", satisfies: [] }], null)
    expect(c.interfaces[0]!.files).toEqual([])
  })
})

describe("issue seeds", () => {
  test("beside the board, one seed per file accepted in the source, with its test, interface and requirements", () => {
    build(SRC, "seeds.html")
    const j = JSON.parse(readFileSync(join(dir, "seeds.issues.json"), "utf8"))
    expect(j.seeds.map((s: any) => s.path)).toEqual(["ui/policy.yaml"])
    expect(j.seeds[0]).toMatchObject({ title: "Implement ui/policy.yaml", interface: "I1", requirements: ["R1"], test: "ui/src/lib/server/policy.test.ts" })
    expect(j.seeds[0].body).toContain("`ui/src/lib/server/policy.test.ts` runs against it and passes")
  })
  test("a public build writes no seeds file", () => {
    const pub = mkdtempSync(join(tmpdir(), "iface-pub-"))
    buildInterfaces(SRC.replace(/^architecture: .*\n/m, ""), { out: join(pub, "p.html"), source: "sample.md", public: true })
    expect(readdirSync(pub)).toEqual([])
    rmSync(pub, { recursive: true, force: true })
  })
})

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "eval", "globalThis", "URL", "Blob"])
function open(hash = "") {
  const html = build(SRC, "dom.html")
  const w = new Window({ url: "http://localhost/dom.html?ephemeral" + hash, width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const $$ = (s: string) => Array.from(w.document.querySelectorAll(s)) as any[]
  const mouse = (el: any, type: string, opts: any = {}) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, button: 0, ...opts }))
  const no = (n: number) => $(`#view td.no.R[data-line="${n}"]`)
  const openFile = (p: string) => $(`#side [data-open="${p}"]`).click()
  return { w, $, $$, mouse, no, openFile }
}

describe("the page, as the reader drives it", () => {
  test("#f=<path> opens that file, which is how the Implementation board's plan cards link to a contract", () => {
    const paths = open().$$("#side [data-open]").map((b) => b.dataset.open)
    const last = paths[paths.length - 1]
    expect(open("#f=" + encodeURIComponent(last)).$("#side .file.on").dataset.open).toBe(last)
    expect(open("#f=no%2Fsuch.ts").$("#side .file.on").dataset.open).toBe(paths[0])
    expect(open("#f=%E0%A4").$("#side .file.on").dataset.open).toBe(paths[0])
  })
  test("the tree has one row per component, each holding its files' folders; nothing starts with a verdict", () => {
    const t = open()
    expect(t.$$("#side .grp").map((g) => g.dataset.dir)).toEqual(["manifest", "enforcer", "requirements only"])
    expect(t.$$("#side [data-open]").length).toBe(3)
    expect(t.$("#verdictN").textContent).toBe("0/3 decided")
    expect(t.$$("[data-verdict].on").length).toBe(0)
  })

  test("a file opens with its header (realises, carries, proved by) and numbered, highlighted lines", () => {
    const t = open()
    t.openFile("ui/src/lib/server/enforce.ts")
    expect(t.$(".fh .fp").textContent).toBe("ui/src/lib/server/enforce.ts")
    expect(t.$(".fh-grid").textContent).toContain("I2 function of enforcer")
    expect(t.$(".fh-grid").textContent).toContain("R2 The guard runs first.")
    expect(t.$(".fh-grid").textContent).toContain("ui/src/lib/server/enforce.test.ts")
    expect(t.$("#view table").classList.contains("nb-code")).toBe(true)
    expect(t.$$("#view td.no").length).toBe(4)
  })

  test("a drag over line numbers opens one thread on the block; sent, it leaves with its file and lines", () => {
    const t = open()
    t.openFile("ui/src/lib/server/enforce.ts")
    t.mouse(t.no(2), "mousedown"); t.mouse(t.no(3), "mouseover"); t.mouse(t.no(3), "mouseup")
    const box = t.$('.thr-mount[data-anchor="f:ui/src/lib/server/enforce.ts#R3"] textarea')
    expect(box).toBeTruthy()
    box.value = "why 403 and not 404?"
    box.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    t.$('.thr-mount[data-anchor="f:ui/src/lib/server/enforce.ts#R3"] [data-act="discuss"]').click()
    const out = t.w.brainstormAnswers()
    expect(out).toContain("`ui/src/lib/server/enforce.ts:2-3`")
    expect(out).toContain("why 403 and not 404?")
    expect(t.$('#side [data-open="ui/src/lib/server/enforce.ts"] .badge.me').textContent).toBe("1")
  })

  test("a verdict marks the file in the tree and leaves with the answers; a second click takes it back", () => {
    const t = open()
    t.openFile("ui/src/lib/server/enforce.ts")
    t.$('[data-verdict="rework"]').click()
    expect(t.$('[data-verdict="rework"]').classList.contains("on")).toBe(true)
    expect(t.$('#side [data-open="ui/src/lib/server/enforce.ts"] .st').className).toContain("s-rework")
    expect(t.w.brainstormAnswers()).toContain("- `ui/src/lib/server/enforce.ts`: rework (I2)")
    t.$('[data-verdict="rework"]').click()
    expect(t.w.brainstormAnswers()).not.toContain("enforce.ts`: rework")
  })

  test("the lifecycle bar is exactly shared/lifecycle's, interfaces current: no stage name is the template's own", () => {
    const t = open()
    const lc = lifecycleOf({ lifecycle: "interfaces" }, { out: join(dir, "dom.html") })!
    const want = new t.w.DOMParser().parseFromString(lifecycleHtml(lc), "text/html").body.firstElementChild
    expect(t.$(".lifecycle").textContent).toBe(want.textContent)
    expect(t.$(".lifecycle .stage.current").dataset.stage).toBe("interfaces")
  })
})

describe("no copy of a shared piece", () => {
  test("the interfaces template draws no lifecycle bar, tree builder or gutter of its own", () => {
    const own = ["Interfaces.ts", "interfaces.js", "interfaces.css"].map((f) => readFileSync(join(import.meta.dir, f), "utf8")).join("\n")
    expect(own).not.toMatch(/class="lifecycle"|\.lifecycle\s*\{|function treeOf|function blockEnd|function rowsBetween|td\.selc/)
  })
})

describe("Board.ts routes template: interfaces", () => {
  test("--check reports the files by status, and a build writes the interfaces page and its seeds", () => {
    const board = join(import.meta.dir, "../Board.ts")
    const check = Bun.spawnSync(["bun", board, FIX, "--check"], { stdout: "pipe", stderr: "pipe" })
    expect(JSON.parse(check.stdout.toString())).toMatchObject({ template: "interfaces", files: 3, statuses: { draft: 1, accepted: 1, dropped: 1 } })
    const out = join(dir, "via-board.html")
    const run = Bun.spawnSync(["bun", board, FIX, "--out", out], { stdout: "pipe", stderr: "pipe" })
    expect(run.exitCode).toBe(0)
    expect(readFileSync(out, "utf8")).toContain("<!-- template: interfaces")
    expect(readdirSync(dir)).toContain("via-board.issues.json")
  })
  test("--template interfaces is a known template", () => {
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "../Board.ts"), FIX, "--template", "interfaces", "--check"], { stdout: "pipe", stderr: "pipe" })
    expect(r.exitCode).toBe(0)
  })
})

describe("the title goes back to the top (pm#97)", () => {
  test("a focusable button that scrolls the page, the editor and the tree to the top and clears the hash; a jump under reduced motion", () => {
    for (const reduced of [false, true]) {
      const t = open()
      expect(t.$("#toTop").tagName).toBe("BUTTON")
      t.w.matchMedia = (q: string) => ({ matches: reduced && /reduce/.test(q), addEventListener() {}, removeEventListener() {} })
      const calls: any[] = []
      for (const el of [t.w.document.scrollingElement || t.w.document.documentElement, t.$(".ed"), t.$("#side")]) el.scrollTo = (o: any) => calls.push([o.top, o.behavior])
      t.w.history.replaceState(null, "", "/dom.html?ephemeral#f:ui/policy.yaml")
      t.$("#toTop").click()
      expect(calls).toEqual([0, 1, 2].map(() => [0, reduced ? "auto" : "smooth"]))
      expect(t.w.location.hash).toBe("")
    }
  })
})
