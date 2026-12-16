/**
 * template: deployments, the last stage: the release itself, its steps measured on the forge (the tag, the assets,
 * the desktop build, the cask, the probe after release). Same data and renderer as the Proofs board, its own words:
 * the answer is Shipped, or Not shipped yet naming the step that is not done.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { buildProofs, isDeploymentsSource } from "./Proofs.ts"

const dir = mkdtempSync(join(tmpdir(), "deploys-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const steps = (states: string[]) => ({ release: "v1.0.0", measuredAt: "2026-10-27T06:00:00Z", gates: states.map((s, k) => ({ id: `s${k}`, title: `Step ${k}`, state: s })) })
const SRC = "---\ntemplate: deployments\nsteps: d.json\n---\n\n# v1.0.0, the *deployment*\n"
const build = (src = SRC) => buildProofs(src, { out: join(dir, "d.html"), source: "d.md", sourcePath: join(dir, "d.md"), drawer: false })

describe("the Deployments board", () => {
  test("its own words: kicker Deployments, Shipped when every step passed", () => {
    writeFileSync(join(dir, "d.json"), JSON.stringify(steps(["pass", "pass"])))
    const html = build()
    expect(html).toContain('<div class="kicker">Deployments</div>')
    expect(html).toMatch(/<section id="answer" class="ready"><b>Shipped<\/b>/)
    expect(html).toContain("<!-- template: deployments")
  })
  test("the header prints the measured instant in Toronto time, with no zone word", () => {
    writeFileSync(join(dir, "d.json"), JSON.stringify(steps(["pass"])))
    const head = /<p class="target">([^<]*)</.exec(build())![1]
    expect(head).toContain("measured 27 October at 02:00")
    expect(head).not.toMatch(/UTC|GMT/)
  })
  test("Not shipped yet, naming the step that is not done", () => {
    writeFileSync(join(dir, "d.json"), JSON.stringify(steps(["pass", "pending"])))
    expect(build()).toMatch(/<b>Not shipped yet<\/b>: <a href="#gate-s1">Step 1<\/a> \(pending\)/)
  })
  test("steps: names the file, and a proofs source still reads gates:", () => {
    expect(isDeploymentsSource(SRC)).toBe(true)
    expect(isDeploymentsSource(SRC.replace("deployments", "proofs"))).toBe(false)
    expect(() => build(SRC.replace("steps: d.json", "steps: nope.json"))).toThrow(/steps: nope\.json not found/)
  })
  test("Board.ts compiles a template: deployments source, and accepts --template deployments", () => {
    writeFileSync(join(dir, "d.json"), JSON.stringify(steps(["pass"])))
    writeFileSync(join(dir, "d.md"), SRC)
    const r = spawnSync("bun", [join(import.meta.dir, "..", "Board.ts"), join(dir, "d.md"), "--no-drawer"], { encoding: "utf8" })
    expect(r.status).toBe(0)
    expect(r.stdout.trim()).toBe(join(dir, "d.html"))
    writeFileSync(join(dir, "n.md"), "# no frontmatter\n")
    expect(spawnSync("bun", [join(import.meta.dir, "..", "Board.ts"), join(dir, "n.md"), "--template", "deployments"], { encoding: "utf8" }).stderr).not.toMatch(/unknown template/)
  })
})

describe("deployments, the review's findings (pm#92)", () => {
  test("a deferred step is not done: only pass ships", () => {
    writeFileSync(join(dir, "d.json"), JSON.stringify({ ...steps(["pass"]), gates: [{ id: "probe", title: "Probe", state: "deferred", detail: "later" }] }))
    expect(build()).toMatch(/<b>Not shipped yet<\/b>: <a href="#gate-probe">Probe<\/a> \(deferred\)/)
  })
  test("--template deployments on a source without a template: line reads steps:, not gates:", () => {
    writeFileSync(join(dir, "d.json"), JSON.stringify(steps(["pass"])))
    writeFileSync(join(dir, "nt.md"), "---\nsteps: d.json\n---\n\n# no template line\n")
    const r = spawnSync("bun", [join(import.meta.dir, "..", "Board.ts"), join(dir, "nt.md"), "--template", "deployments", "--no-drawer"], { encoding: "utf8" })
    expect(r.status).toBe(0)
    expect(r.stderr).toBe("")
  })
  test("errors and the export speak of steps on a steps file", () => {
    writeFileSync(join(dir, "d.json"), JSON.stringify({ ...steps(["pass"]), gates: [] }))
    expect(() => build()).toThrow(/steps: d\.json has no steps/)
    writeFileSync(join(dir, "d.json"), JSON.stringify(steps(["pass"])))
    expect(build()).toContain('"key":"steps"')
  })
})
