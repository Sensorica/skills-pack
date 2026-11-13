// What a source can do to the page and to the disk (pm#104): a hostile path stays text everywhere it is shown, the
// guarded read refuses what resolves outside the repository and reads nothing on a public build, and the page's
// ⬇ issue seeds downloads exactly the file the build writes.
import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildInterfaces } from "./Interfaces.ts"

const made: string[] = []
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })))
const temp = (p: string) => { const d = mkdtempSync(join(tmpdir(), p)); made.push(d); return d }
function fixtureRepo(): string {
  const repo = temp("iface-sec-")
  Bun.spawnSync(["git", "init", "-q", repo])
  cpSync(join(import.meta.dir, "fixtures"), join(repo, "fixtures"), { recursive: true })
  return repo
}
const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "eval", "globalThis"])
function page(html: string) {
  const w = new Window({ url: "http://localhost/s.html?ephemeral", width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  return w
}

describe("a hostile path stays text", () => {
  const evil = 'ui/a"onmouseover="alert(1)<b>x.ts'
  test("on the coverage chip, the file header and the tree row, no attribute or element is injected", () => {
    const repo = fixtureRepo(), fix = join(repo, "fixtures/sample.md")
    const src = readFileSync(fix, "utf8").replace("path: ui/src/lib/server/enforce.ts", `path: '${evil}'`).replace(/```board-threads[\s\S]*?```\n/, "")
    const out = join(temp("iface-out-"), "s.html")
    const html = buildInterfaces(src, { out, source: "s.md", sourcePath: fix, drawer: false })
    const w = page(html)
    ;[...w.document.querySelectorAll("#side [data-open]")].find((b: any) => b.getAttribute("data-open") === evil).click()
    expect(w.document.querySelectorAll("[onmouseover]").length).toBe(0)
    expect([...w.document.querySelectorAll("b")].filter((b: any) => b.textContent.startsWith("x.ts")).length).toBe(0)
    expect([...w.document.querySelectorAll(".cv")].some((c: any) => c.getAttribute("title").includes(evil))).toBe(true)
    expect(w.document.querySelector(".fh .fp").textContent).toBe(evil)
    expect(w.document.querySelector(`#side [data-open]`) && [...w.document.querySelectorAll("#side [data-open]")].some((b: any) => b.getAttribute("title") === evil)).toBe(true)
  })
})

describe("the guarded read of the architecture source", () => {
  test("a source whose architecture resolves outside the repository through a symlink is refused", () => {
    const repo = fixtureRepo(), outside = temp("iface-outside-")
    writeFileSync(join(outside, "arch.md"), readFileSync(join(repo, "fixtures/architecture.md"), "utf8"))
    symlinkSync(join(outside, "arch.md"), join(repo, "fixtures/escape.md"))
    const fix = join(repo, "fixtures/sample.md")
    const src = readFileSync(fix, "utf8").replace("architecture: fixtures/architecture.md", "architecture: fixtures/escape.md")
    expect(() => buildInterfaces(src, { out: join(temp("iface-out-"), "e.html"), source: "s.md", sourcePath: fix })).toThrow(/resolves outside the repository/)
  })
  test("a public build reads nothing: a missing architecture file is never opened, while a private build refuses it", () => {
    const repo = fixtureRepo(), fix = join(repo, "fixtures/sample.md")
    const src = readFileSync(fix, "utf8").replace("architecture: fixtures/architecture.md", "architecture: fixtures/missing.md")
    expect(() => buildInterfaces(src, { out: join(temp("iface-out-"), "p.html"), source: "s.md", sourcePath: fix })).toThrow(/is not a file/)
    expect(() => buildInterfaces(src, { out: join(temp("iface-out-"), "p.html"), source: "s.md", sourcePath: fix, public: true })).not.toThrow()
  })
})

describe("⬇ issue seeds downloads the file the build writes", () => {
  test("with the reader's verdicts matching the source, the download equals <board>.issues.json", async () => {
    const repo = fixtureRepo(), fix = join(repo, "fixtures/sample.md"), outDir = temp("iface-out-"), out = join(outDir, "d.html")
    const w = page(buildInterfaces(readFileSync(fix, "utf8"), { out, source: "s.md", sourcePath: fix, drawer: false }))
    let blob: any = null
    // happy-dom shares its element classes across windows in one process: a prototype stub left in place silences
    // every later test that clicks an <a>, so both stubs are put back however this test ends
    const anchor = w.HTMLAnchorElement.prototype, click = anchor.click, create = w.URL.createObjectURL
    w.URL.createObjectURL = (b: any) => { blob = b; return "blob:x" }
    anchor.click = function () {}
    try { w.document.querySelector("#seeds").click() } finally { anchor.click = click; w.URL.createObjectURL = create }
    expect(blob).not.toBeNull()
    expect(JSON.parse(await blob.text())).toEqual(JSON.parse(readFileSync(join(outDir, "d.issues.json"), "utf8")))
  })
})
