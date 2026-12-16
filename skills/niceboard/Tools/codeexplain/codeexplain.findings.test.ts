// #1029 item 1: the agent's findings on a CodeExplain board, read and shown as the PR board shows them (shared/findings)
import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildCodeExplain, CodeExplainError, parseCodeExplain } from "./CodeExplain.ts"

const FIX = join(import.meta.dir, "fixtures")
const SAMPLE = readFileSync(join(FIX, "sample.md"), "utf8")
const FINDINGS = readFileSync(join(FIX, "findings.md"), "utf8")
const WITH = SAMPLE + FINDINGS
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "cx-f-"))
  cpSync(join(FIX, "repo"), dir, { recursive: true })
  git(dir, "init", "-q"); git(dir, "add", "."); git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "fixture")
  const sha = git(dir, "rev-parse", "HEAD")
  mkdirSync(join(dir, ".local"))
  const at = (text: string) => text.replace("sha: SHA", `sha: ${sha}`)
  const build = (text: string) => { writeFileSync(join(dir, ".local", "cx.md"), at(text)); return buildCodeExplain(at(text), { out: join(dir, ".local", "cx.html"), source: "cx.md", sourcePath: join(dir, ".local", "cx.md"), noDiagrams: true, drawer: false }) }
  return { dir, sha, build }
}
const modelOf = (html: string) => JSON.parse(/window\.CX_MODEL=(\{.*?\});(?:window|<\/script>)/s.exec(html)![1]!.replaceAll("\\u003c", "<"))

async function runPage(html: string) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url: "http://localhost/cx.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((x) => x[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}

describe("a board-findings block is read with the PR board's fields", () => {
  test("each item keeps its severity, file, line, side, status, title, body and revised; ids and defaults as on the PR board", () => {
    const d = parseCodeExplain(WITH.replace("sha: SHA", "sha: abc1234"))
    expect(d.findings.map((f) => [f.id, f.severity, f.file, f.line, f.side, f.status])).toEqual([
      ["f1", "high", "src/store.ts", 5, "new", "verified"],
      ["f2", "low", "src/server.ts", 4, "new", "plausible"],
      ["f3", "nit", "ui/app.ts", 2, "new", "verified"],
    ])
    expect(d.findings[1]!.revised).toBe("named the line the throw comes from")
    expect(d.findings[0]!.body).toContain("`src/store.ts:5`")
  })

  test("a source without findings has none", () => {
    expect(parseCodeExplain(SAMPLE.replace("sha: SHA", "sha: abc1234")).findings).toEqual([])
  })

  const refuses: [string, (s: string) => string, RegExp][] = [
    ["a field the PR board does not know", (s) => s.replace("  status: plausible\n", "  status: plausible\n  author: me\n"), /board-findings at line \d+: item 2: unknown field `author`/],
    ["a severity outside the five", (s) => s.replace("severity: nit", "severity: minor"), /"item 3.severity" must be one of critical, high, medium, low, nit/],
    ["a line that is not a positive integer", (s) => s.replace("  line: 2\n", "  line: 0\n"), /item 3: "line" must be a positive integer/],
    ["a file outside the repository", (s) => s.replace("file: ui/app.ts", "file: ../etc/passwd"), /board-findings f3: file must be a path inside the repository/],
    ["the old side, which needs a base the board does not have", (s) => s.replace("  status: plausible\n", "  status: plausible\n  side: old\n"), /board-findings f2: side old needs a base/],
    ["two findings with one id", (s) => s.replace("- severity: low\n", "- severity: low\n  id: f1\n"), /board-findings: f1 is used twice/],
  ]
  for (const [what, edit, why] of refuses) test(`refuses ${what}`, () => {
    expect(() => parseCodeExplain(edit(WITH).replace("sha: SHA", "sha: abc1234"))).toThrow(why)
    expect(() => parseCodeExplain(edit(WITH).replace("sha: SHA", "sha: abc1234"))).toThrow(CodeExplainError)
  })
})

describe("a finding resolves at the sha, as a citation does", () => {
  const r = repo()
  test("a file the commit lacks stops the build", () => {
    expect(() => r.build(WITH.replace("file: src/store.ts", "file: src/gone.ts"))).toThrow(/board-findings f1: src\/gone.ts:5 names src\/gone.ts, which is not in/)
  })
  test("a line past the end of its file stops the build", () => {
    expect(() => r.build(WITH.replace("  line: 5\n", "  line: 60\n"))).toThrow(/board-findings f1: src\/store.ts:60 goes past the end of src\/store.ts, which has 6 lines/)
  })
  test("a board without findings builds as before: no findings in the model, no Findings entry", () => {
    const html = r.build(SAMPLE)
    expect(modelOf(html).findings).toEqual([])
    expect(html).not.toContain('data-view-link="codemap">Findings')
  })
})

describe("each finding is a card under its line, a badge on its file and an entry in the panel", () => {
  const html = repo().build(WITH)
  const codemap = async () => { const w = await runPage(html); w.document.querySelector('[data-view="codemap"]').click(); return w }
  const open = (w: any, path: string) => w.document.querySelector(`#side [data-file="${path}"]`).click()

  test("the model carries them worst first, title and body rendered", () => {
    const m = modelOf(html)
    expect(m.findings.map((f: any) => f.id)).toEqual(["f1", "f2", "f3"])
    expect(m.findings[0].body).toContain("<code>src/store.ts:5</code>")
    expect(html).toContain('data-view-link="codemap">Findings <b>3</b>')
  })

  test("the card sits right under its line, with the PR board's card: severity, title, status, keep, dismiss, reply", async () => {
    const w = await codemap()
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
    open(w, "src/store.ts")
    const card = w.document.querySelector('#view .ann[data-f="f1"]')
    expect(card).toBeTruthy()
    expect(card.classList.contains("high")).toBe(true)
    expect(card.closest("tr").previousElementSibling.id).toBe("L5")
    expect(card.querySelector(".ann-h b").textContent).toContain("The id is the array's length")
    expect(card.querySelector(".ann-h .who").textContent).toBe("the agent · verified")
    expect([...card.querySelectorAll(".acts-row .chip")].map((b: any) => b.textContent)).toEqual(["✓ keep", "✕ dismiss", "💬 reply"])
    open(w, "src/server.ts")
    expect(w.document.querySelector('#view .ann[data-f="f2"] .badge.rev').textContent).toBe("revised")
  })

  test("a file with findings carries a badge of the worst one, with their count", async () => {
    const w = await codemap()
    const b = w.document.querySelector('#side [data-file="src/store.ts"] .badge')
    expect(b.classList.contains("high")).toBe(true)
    expect(b.textContent).toBe("1")
    expect(w.document.querySelector('#side [data-file="ui/app.ts"] .badge').classList.contains("nit")).toBe(true)
  })

  test("the panel lists every finding; an entry opens its file on its card", async () => {
    const w = await codemap()
    const items = [...w.document.querySelectorAll("#steps .flist .fitem")]
    expect(items.map((x: any) => x.dataset.gotoF)).toEqual(["f1", "f2", "f3"])
    items[2].click()
    expect(w.document.querySelector("#pos").textContent).toContain("ui/app.ts:2")
    expect(w.document.querySelector('#view .ann[data-f="f3"]')).toBeTruthy()
    expect(w.document.querySelector("#view tr.hit").id).toBe("L2")
  })

  test("keep, dismiss and reply leave in the export as on the PR board", async () => {
    const w = await codemap()
    open(w, "src/store.ts")
    w.document.querySelector('#view .ann[data-f="f1"] [data-react="agree"]').click()
    expect(w.document.querySelector('#view .ann[data-f="f1"] [data-react="agree"]').classList.contains("on")).toBe(true)
    open(w, "src/server.ts")
    w.document.querySelector('#view .ann[data-f="f2"] [data-react="dismiss"]').click()
    expect(w.document.querySelector('#view .ann[data-f="f2"]').classList.contains("dismissed")).toBe(true)
    open(w, "ui/app.ts")
    w.document.querySelector('#view .ann[data-f="f3"] [data-reply]').click()
    const box = w.document.querySelector('#view [data-fnote="f3"]')
    box.value = "Keep it inline, there is one route."
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    const md = w.brainstormAnswers()
    expect(md).toContain("## On the agent's findings")
    expect(md).toContain("- f1 (high, `src/store.ts:5`) The id is the array's length, so it is reused once rows can be removed: keep")
    expect(md).toContain("- f2 (low, `src/server.ts:4`) A body that is not a string throws before the empty check: dismiss")
    expect(md).toContain("- f3 (nit, `ui/app.ts:2`) The endpoint is spelled inline: reply. Keep it inline, there is one route.")
    // the panel says what the reader did on each
    expect([...w.document.querySelectorAll("#steps .fitem .state")].map((x: any) => x.textContent)).toEqual(["✓ kept", "✕ dismissed", "replied"])
  })
})
