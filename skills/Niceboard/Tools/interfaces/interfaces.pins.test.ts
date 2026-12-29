// #232: pins on the interfaces board, by the steps every template runs (shared/pintest.ts), then the rule that
// belongs to this board: a click on a code line in pin mode makes no pin, since the lines take their own comments.
import { describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { pinCases } from "../shared/pintest.ts"
import { buildInterfaces } from "./Interfaces.ts"

// the fixtures name each other by repo-relative paths, so they are built from a copy in a git repo of their own
const REPO = mkdtempSync(join(tmpdir(), "iface-pins-"))
Bun.spawnSync(["git", "init", "-q", REPO])
cpSync(join(import.meta.dir, "fixtures"), join(REPO, "fixtures"), { recursive: true })
const FIX = join(REPO, "fixtures/sample.md")
const SRC = readFileSync(FIX, "utf8")
const build = (src: string, out: string) => buildInterfaces(src, { out, source: "sample.md", sourcePath: FIX, drawer: false })

pinCases({
  name: "interfaces",
  build,
  src: SRC,
  target: "#intro p",
  key: "p:",
})

describe("pins and the code view (#232)", () => {
  test("a file's row and header take their own comment, never a pin, and c on a focused row opens it rather than picking (pm#48)", async () => {
    const html = build(SRC, join(tmpdir(), "pins-interfaces-file.html"))
    const w = new Window({ url: "http://localhost/pins-interfaces-file.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
    for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
    const row = w.document.querySelector("#side button.file[data-open]")
    row.dispatchEvent(new w.KeyboardEvent("keydown", { key: "c", bubbles: true, cancelable: true }))
    expect(w.document.body.classList.contains("picking")).toBe(false)
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "c", bubbles: true, cancelable: true }))
    expect(w.document.body.classList.contains("picking")).toBe(true)
    for (const el of [row, w.document.querySelector("#view header.fh")]) {
      el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
      expect(w.document.getElementById("pinpop").classList.contains("on")).toBe(false)
    }
    // the click on a never-picked part ended picking
    expect(w.document.body.classList.contains("picking")).toBe(false)
    await w.happyDOM.close()
  })

  test("a click on a code line in pin mode makes no pin", async () => {
    const html = build(SRC, join(tmpdir(), "pins-interfaces-code.html"))
    const w = new Window({ url: "http://localhost/pins-interfaces-code.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
    for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "c", bubbles: true, cancelable: true }))
    const line = w.document.querySelector("#view table.nb-code td.code")
    expect(line === null).toBe(false)
    line.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(w.document.getElementById("pinpop").classList.contains("on")).toBe(false)
    const saved = w.localStorage.getItem("brainstorm:pins-interfaces-code.html:v1")
    expect(saved ? JSON.parse(saved).pins : []).toHaveLength(0)
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(0)
    // and it ended picking, so the line's own comment is the only thing that answers the click
    expect(w.document.body.classList.contains("picking")).toBe(false)
    await w.happyDOM.close()
  })
})
