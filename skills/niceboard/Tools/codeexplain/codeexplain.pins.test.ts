// #232: pins on the CodeExplain board, by the steps every template runs (shared/pintest.ts)
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { pinCases } from "../shared/pintest.ts"
import { buildCodeExplain } from "./CodeExplain.ts"

// the fixture repository committed in a fresh directory, the source naming that commit (as codeexplain.test.ts does)
const FIX = join(import.meta.dir, "fixtures")
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
const dir = mkdtempSync(join(tmpdir(), "cx-pins-"))
cpSync(join(FIX, "repo"), dir, { recursive: true })
git(dir, "init", "-q"); git(dir, "add", "."); git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "fixture")
const sha = git(dir, "rev-parse", "HEAD")
mkdirSync(join(dir, ".local"))
const SRC = readFileSync(join(FIX, "sample.md"), "utf8").replace("sha: SHA", `sha: ${sha}`)

pinCases({
  name: "codeexplain",
  build: (src, out) => { writeFileSync(join(dir, ".local", "cx.md"), src); return buildCodeExplain(src, { out, source: "cx.md", sourcePath: join(dir, ".local", "cx.md"), noDiagrams: true, drawer: false, lookup: { roots: [], knowledgeDir: join(dir, "no-archive") } }) },
  src: SRC,
  target: "article.wiki[data-page-id] h3",
  key: "pg:",
  prose: { target: "section.sect .prose p, header .prose p", key: /^p:[^:]+:[0-9a-z]+$/ },
  diagram: true,
})

describe("a step's pin waits with its trace (pm#57)", () => {
  test("a pin on a step of a trace that is not shown hides, never goes to the tray, and Send does not call it gone", async () => {
    const { runPage } = await import("../shared/pintest.ts")
    const out = join(dir, "cx-off.html"), KEY = "brainstorm:cx-off.html:v1"
    writeFileSync(join(dir, ".local", "cx.md"), SRC)
    const html = buildCodeExplain(SRC, { out, source: "cx.md", sourcePath: join(dir, ".local", "cx.md"), noDiagrams: true, drawer: false, lookup: { roots: [], knowledgeDir: join(dir, "no-archive") } })
    const stored = { pins: [{ id: "x1", a: { z: "page", key: "s:another:1" }, where: "Trace: another", label: "a step", text: "is this the right order?" }], taken: {} }
    const w = await runPage(html, "http://localhost/cx-off.html", (x: any) => x.localStorage.setItem(KEY, JSON.stringify(stored)))
    w.document.dispatchEvent(new w.Event("scroll"))
    const pins = JSON.parse(w.localStorage.getItem(KEY) || JSON.stringify(stored)).pins
    expect(pins[0].moved).toBeUndefined()
    const md = w.brainstormAnswers()
    expect(md).toContain("is this the right order?")
    expect(md).not.toContain("no longer on the board")
  })
})

describe("a map box takes a comment (box:<id>)", () => {
  test("in pin mode a click on a box of the map opens the comment box and saves a pin keyed box:<component id>", async () => {
    const { runPage } = await import("../shared/pintest.ts")
    const out = join(dir, "cx-box.html"), KEY = "brainstorm:cx-box.html:v1"
    writeFileSync(join(dir, ".local", "cx.md"), SRC)
    // the build without diagrams draws no map, so the page gains the shape Mermaid draws for one: a box <g id="…-flowchart-<id>-<n>"> in section.map
    const html = buildCodeExplain(SRC, { out, source: "cx.md", sourcePath: join(dir, ".local", "cx.md"), noDiagrams: true, drawer: false })
      .replace(/<main([^>]*)>/, '<main$1><section class="map"><svg><g class="node" id="cx-flowchart-api-0"><text>API</text></g></svg></section>')
    const w = await runPage(html, "http://localhost/cx-box.html")
    const box = w.document.querySelector("section.map svg g.node")
    const key = (k: string) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }))
    key("Escape"); key("c")
    box.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const pop = w.document.getElementById("pinpop")
    expect(pop.classList.contains("on")).toBe(true)
    expect(pop.querySelector(".pp-where").textContent).toContain("Map")
    const b = pop.querySelector("textarea"); b.value = "why is this a box?"; b.dispatchEvent(new w.Event("input", { bubbles: true }))
    b.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    const pins = JSON.parse(w.localStorage.getItem(KEY) || "{}").pins
    expect(pins.map((p: any) => p.a.key)).toContain("box:api")
  }, 120000)
})
