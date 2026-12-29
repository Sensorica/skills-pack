// Coverage chips carry their status live (pm#105): accepted when every file behind a chip is accepted, pending while
// one is undecided, rework when one is marked rework, dropped when no file remains, which is a gap. The counts, the
// bar's gap pill and each chip's tooltip follow the reader's verdicts as they are clicked.
import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildInterfaces } from "./Interfaces.ts"

const made: string[] = []
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })))
const temp = (p: string) => { const d = mkdtempSync(join(tmpdir(), p)); made.push(d); return d }
const REPO = temp("iface-chips-")
Bun.spawnSync(["git", "init", "-q", REPO])
cpSync(join(import.meta.dir, "fixtures"), join(REPO, "fixtures"), { recursive: true })
const FIX = join(REPO, "fixtures/sample.md")
const SRC = readFileSync(FIX, "utf8").replace(/```board-threads[\s\S]*?```\n/, "")

const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "eval", "globalThis"])
function page(src = SRC) {
  const html = buildInterfaces(src, { out: join(temp("iface-chips-out-"), "c.html"), source: "c.md", sourcePath: FIX, drawer: false })
  const w = new Window({ url: "http://localhost/c.html?ephemeral", width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  return w
}
const chip = (w: any, id: string) => w.document.querySelector(`[data-cv="${id}"]`)
const counts = (w: any) => [...w.document.querySelectorAll(".cvn")].map((n: any) => n.textContent)
function verdict(w: any, path: string, v: string) {
  ;[...w.document.querySelectorAll("#side [data-open]")].find((b: any) => b.getAttribute("data-open") === path).click()
  w.document.querySelector(`#view [data-verdict="${v}"]`).click()
}

describe("each coverage chip shows its status (pm#105)", () => {
  test("on load: a chip whose files are all accepted is accepted, one with an undecided file is pending", () => {
    const w = page()
    expect(chip(w, "I1").dataset.status).toBe("accepted")
    expect(chip(w, "I1").textContent).toContain("✓")
    expect(chip(w, "I2").dataset.status).toBe("pending")
    expect(chip(w, "I2").textContent).toContain("⋯")
    expect(counts(w)).toEqual(["all 2 realised · 1 accepted, 1 pending", "all 2 carried · 1 accepted, 1 pending"])
  })
  test("a file marked rework turns its chips rework, live", () => {
    const w = page()
    verdict(w, "ui/src/lib/server/enforce.ts", "rework")
    expect(chip(w, "I2").dataset.status).toBe("rework")
    expect(chip(w, "I2").textContent).toContain("✎")
    expect(chip(w, "R2").dataset.status).toBe("rework")
  })
  test("dropping the only file of an interface marks it dropped and adds it to the gap count", () => {
    const w = page()
    verdict(w, "ui/src/lib/server/enforce.ts", "drop")
    expect(chip(w, "I2").dataset.status).toBe("dropped")
    expect(chip(w, "I2").classList.contains("gap")).toBe(true)
    expect(chip(w, "I2").textContent).toContain("✕")
    expect(counts(w)).toEqual(["1 of 2 not realised · 1 accepted", "1 of 2 carried by no file · 1 accepted"])
    expect(w.document.querySelector("#gapN").textContent).toBe("2 gaps")
    expect(chip(w, "I2").getAttribute("title")).toContain("ui/src/lib/server/enforce.ts (dropped)")
    // and taking the verdict back restores it
    w.document.querySelector('#view [data-verdict="drop"]').click()
    expect(chip(w, "I2").dataset.status).toBe("pending")
    expect(w.document.querySelector("#gapN").textContent).toBe("no gap")
  })
  test("accepting the last undecided file makes every chip accepted", () => {
    const w = page()
    verdict(w, "ui/src/lib/server/enforce.ts", "accept")
    expect(["I1", "I2", "R1", "R2"].map((id) => chip(w, id).dataset.status)).toEqual(["accepted", "accepted", "accepted", "accepted"])
    expect(chip(w, "I2").getAttribute("title")).toBe("I2 (enforcer): ui/src/lib/server/enforce.ts (accepted)")
  })
  // a second file behind I2: log.ts, realising I2 too, undecided in one source and dropped in the other
  const two = (status: string) => SRC.replace(/(- path: ui\/src\/lib\/server\/log\.ts\n  lang: typescript\n)  satisfies: \[R3\]\n([\s\S]*?)  status: dropped/, `$1  interface: I2\n  satisfies: [R3]\n$2  status: ${status}`)
  test("rework outranks pending: one file marked rework and one undecided make the chip rework", () => {
    expect(two("draft")).toContain("interface: I2\n  satisfies: [R3]")
    const w = page(two("draft"))
    expect(w.IFACE_MODEL.cover.interfaces.find((i: any) => i.id === "I2").all).toHaveLength(2)
    expect(chip(w, "I2").dataset.status).toBe("pending")
    verdict(w, "ui/src/lib/server/enforce.ts", "rework")
    expect(chip(w, "I2").dataset.status).toBe("rework")
  })
  test("a file dropped in the source and taken back by a verdict brings its chip back", () => {
    const w = page(two("dropped"))
    verdict(w, "ui/src/lib/server/enforce.ts", "drop")
    expect(chip(w, "I2").dataset.status).toBe("dropped")
    verdict(w, "ui/src/lib/server/log.ts", "accept")
    expect(chip(w, "I2").dataset.status).toBe("accepted")
    expect(chip(w, "I2").classList.contains("gap")).toBe(false)
  })
  test("the tooltip lists files with their verdicts as text: a hostile path injects nothing", () => {
    const evil = 'ui/a"onmouseover="alert(1)<b>x.ts'
    const w = page(SRC.replace("path: ui/src/lib/server/enforce.ts", `path: '${evil}'`))
    verdict(w, evil, "rework")
    expect(chip(w, "I2").getAttribute("title")).toContain(`${evil} (rework)`)
    expect(w.document.querySelectorAll("[onmouseover]").length).toBe(0)
  })
})
