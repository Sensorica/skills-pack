// #232: pins on the PR board, by the steps every template runs (shared/pintest.ts). Only the Overview's reading takes
// pins: the code view, the tree and the panel keep their own comments (line comments, finding notes, replies).
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { pinCases, runPage } from "../shared/pintest.ts"
import { buildPR } from "./PR.ts"

const dir = mkdtempSync(join(tmpdir(), "prpins-"))
const lines = ["fn relay(x: u32) -> u32 {", "    x + 1", "}"]
writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify({
  forge: "github", repo: "o/r", number: 7, title: "Relay", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
  base: "main", head: "feat", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "Moves the relay into its own module.", createdAt: "2026-10-26T00:00:00Z",
  commits: [], checks: [], tree: ["src/relay.rs", "NOTES.md"], gatheredAt: "2026-10-26T00:00:00Z",
  files: [
    { path: "src/relay.rs", status: "added", additions: 3, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) },
    { path: "NOTES.md", status: "added", additions: 3, deletions: 0, old: null, new: ["# Notes", "", "A paragraph of the preview."], rows: [["a", 0, 1], ["a", 0, 2], ["a", 0, 3]] },
  ],
}))

pinCases({
  name: "pr",
  build: (src, out) => buildPR(src, { sourcePath: join(dir, "pr7.md"), out, source: "pr7.md", drawer: false }),
  src: "---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# Relay\n",
  target: "#view .doc .lede",
  key: "p:",
})

describe("pins around the code on the PR board (#232)", () => {
  const build = (out: string) => buildPR("---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# Relay\n", { sourcePath: join(dir, "pr7.md"), out, source: "pr7.md", drawer: false })
  const press = (w: any, key: string) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
  const click = (w: any, el: any) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
  test("a pin on the Overview hides while a file is open, never goes to the tray, and comes back with the Overview", async () => {
    const w = await runPage(build(join(dir, "a.html")), "http://localhost/a.html")
    press(w, "c"); click(w, w.document.querySelector("#view .doc .lede"))
    const box = w.document.querySelector("#pinpop textarea"); box.value = "why a module?"; box.dispatchEvent(new w.Event("input", { bubbles: true }))
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(1)
    click(w, w.document.querySelector('#side [data-open="file:src/relay.rs"]'))
    const st = () => JSON.parse(w.localStorage.getItem("brainstorm:a.html:v1"))
    expect(st().pins[0].moved).toBeUndefined()
    expect(w.brainstormAnswers()).not.toContain("no longer on the board")
    click(w, w.document.querySelector('.acts [data-tab-go="overview"]'))
    expect(st().pins[0].moved).toBeUndefined()
    expect(w.brainstormAnswers()).toContain("why a module?")
  })
  test("a file's markdown preview is never picked: it is a .doc too, but not the Overview's reading", async () => {
    const w = await runPage(build(join(dir, "c.html")), "http://localhost/c.html")
    click(w, w.document.querySelector('#side [data-open="file:NOTES.md"]'))
    const p = w.document.querySelector("#view .md-preview p")
    expect(p === null).toBe(false)
    press(w, "c"); click(w, p)
    expect(w.document.getElementById("pinpop").classList.contains("on")).toBe(false)
    expect(w.document.body.classList.contains("picking")).toBe(false)
  })

  test("a click on a code line in pin mode makes no pin and ends picking", async () => {
    const w = await runPage(build(join(dir, "b.html")), "http://localhost/b.html")
    click(w, w.document.querySelector('#side [data-open="file:src/relay.rs"]'))
    press(w, "c")
    const line = w.document.querySelector("#view table.nb-code td.code")
    expect(line === null).toBe(false)
    click(w, line)
    expect(w.document.getElementById("pinpop").classList.contains("on")).toBe(false)
    expect(w.document.body.classList.contains("picking")).toBe(false)
  })
})

describe("a finding's pin follows the finding, not its words (pm#57)", () => {
  test("picking a severity keeps the pin on its finding", async () => {
    const src = "---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# Relay\n\n```board-findings\n- severity: low\n  file: src/relay.rs\n  line: 2\n  title: \"Off by one\"\n```\n\n```board-verdict\nlean: approve\nwhy: \"fine\"\n```\n"
    const out = join(dir, "f.html"), KEY = "brainstorm:f.html:v1"
    const w = await runPage(buildPR(src, { sourcePath: join(dir, "pr7.md"), out, source: "pr7.md", drawer: false }), "http://localhost/f.html")
    const li = w.document.querySelector("#view > .doc li[data-f]")
    expect(li === null).toBe(false)
    const press = (key: string) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
    press("c"); li.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const box = w.document.querySelector("#pinpop textarea"); box.value = "is it really low?"; box.dispatchEvent(new w.Event("input", { bubbles: true }))
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    const st = () => JSON.parse(w.localStorage.getItem(KEY))
    expect(st().pins[0].a.key).toBe("fd:" + li.dataset.f)
    // the reader picks a severity (the panel's picker, handled on the document): the Overview is drawn again with it
    const pick = w.document.createElement("span")
    pick.className = "sevp"; pick.innerHTML = '<button type="button" data-sev="f:' + li.dataset.f + '"></button><span class="sev-pop"><button type="button" data-sev-pick="high">high</button></span>'
    w.document.body.appendChild(pick)
    pick.querySelector("[data-sev-pick]").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.querySelector("#view > .doc li[data-f] .badge").textContent).toBe("high")
    expect(st().pins[0].moved).toBeUndefined()
    expect(w.brainstormAnswers()).not.toContain("no longer on the board")
  })
})
