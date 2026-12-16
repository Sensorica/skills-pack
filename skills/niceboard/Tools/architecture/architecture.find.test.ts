// Find on an architecture board: Ctrl+K, Ctrl+P or the bar's find opens a fuzzy picker over
// every component, interface and relation; a pick walks the map to the box, rings it and opens its spec.
// Run alone: systemd-run --user --scope -p MemoryMax=2G -p RuntimeMaxSec=300 env -u PAI_DIR bun test architecture/architecture.find.test.ts
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildArchitecture } from "./Architecture.ts"
import { embedPage } from "../shared/embed.ts"

const FIXTURE = readFileSync(join(import.meta.dir, "fixtures/sample.md"), "utf8")
const fuzzy = require("../shared/fuzzy.js") as (q: string, s: string) => number

// the page in a DOM with its inline scripts run, and a stand-in SVG per diagram carrying Mermaid's node ids
function runPage(html: string) {
  const w = new Window({ url: "http://localhost/page.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  for (const pre of [...w.document.querySelectorAll(".fig pre.m-src")]) {
    const ids = [...pre.textContent.matchAll(/^\s+([A-Za-z][A-Za-z0-9_]*)[\[(]/gm)].map((m: any) => m[1])
    pre.outerHTML = `<div class="m-light"><svg>${ids.map((id: string, i: number) => `<g id="bsvg-1-default-flowchart-${id}-${i}"><rect></rect></g>`).join("")}</svg></div>`
  }
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS", "Document", "MutationObserver", "URLSearchParams", "matchMedia"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!))
    new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x }, w.Document, w.MutationObserver, w.URLSearchParams, w.matchMedia.bind(w))
  return w
}
const page = (embed = false) => {
  const html = buildArchitecture(FIXTURE, { out: join(tmpdir(), "find.html"), source: "arch.md", noDiagrams: true, public: embed })
  return runPage(embed ? embedPage(html) : html)
}
const key = (w: any, k: string, o: Record<string, unknown> = {}) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, ...o }))
const type = (w: any, text: string) => { const q = w.document.querySelector(".nb-pick-q"); q.value = text; q.dispatchEvent(new w.Event("input", { bubbles: true })) }
const labels = (w: any) => [...w.document.querySelectorAll(".nb-pick-r b")].map((b: any) => b.textContent)

describe("the find picker", () => {
  test("the bar carries a find button; Ctrl+K (no drawer here) and Ctrl+P open the picker, Escape closes it", () => {
    const w = page()
    expect(w.document.querySelector(".bar #find")).not.toBeNull()
    const pal = w.document.querySelector(".nb-pick")
    expect(pal.hidden).toBe(true)
    key(w, "k", { ctrlKey: true })
    expect(pal.hidden).toBe(false)
    w.document.querySelector(".nb-pick-q").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(pal.hidden).toBe(true)
    key(w, "p", { metaKey: true })
    expect(pal.hidden).toBe(false)
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
  })

  test("it lists every component, interface and relation, and a fuzzy query ranks the name first", () => {
    const w = page()
    w.document.getElementById("find").click()
    const all = labels(w)
    for (const n of ["Web server", "Guard", "Database"]) expect(all.some((l: string) => l.includes(n))).toBe(true)
    expect(all.some((l: string) => l.includes("→"))).toBe(true)
    type(w, "wbsrv")
    expect(labels(w)[0]).toBe("Web server")
    type(w, "zzzz")
    expect(labels(w)).toEqual([])
    expect(w.document.querySelector(".nb-pick-foot").textContent).toBe("nothing matches")
  })

  test("Enter on a hit closes the picker and opens its spec beside the page", () => {
    const w = page()
    key(w, "k", { ctrlKey: true })
    type(w, "guard")
    w.document.querySelector(".nb-pick-q").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    expect(w.document.querySelector(".nb-pick").hidden).toBe(true)
    expect(w.document.getElementById("panel").hidden).toBe(false)
    expect(w.document.querySelector("#panel h3").textContent).toContain("Guard")
    // the ring on the drawn box is proved in a browser on a board with its diagrams (the PR's screenshots): since the maps
    // draw each level once (#611), a --no-diagrams page in happy-dom has no box to ring
  })

  test("a click on a row picks it too, and the arrows move the choice", () => {
    const w = page()
    w.document.getElementById("find").click()
    type(w, "data")
    const q = w.document.querySelector(".nb-pick-q")
    q.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    expect(w.document.querySelectorAll(".nb-pick-r.on")).toHaveLength(1)
    w.document.querySelector(".nb-pick-r").click()
    expect(w.document.getElementById("panel").hidden).toBe(false)
  })

  test("a key typed in a text field is the field's: Ctrl+K in the comments box does not open the picker", () => {
    const w = page()
    const box = w.document.getElementById("comment")
    box.dispatchEvent(new w.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))
    expect(w.document.querySelector(".nb-pick").hidden).toBe(true)
  })

  test("an embedded board keeps find, and it works there", () => {
    const w = page(true)
    expect(w.document.querySelector(".bar #find")).not.toBeNull()
    w.document.getElementById("find").click()
    type(w, "guard")
    w.document.querySelector(".nb-pick-r").click()
    expect(w.document.querySelector("#panel h3").textContent).toContain("Guard")
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
  })
})

describe("the the agent drawer keeps Ctrl+K", () => {
  test("with the drawer's tab on the page, Ctrl+K leaves the picker shut and reaches the page's other listeners; Ctrl+P still opens it", () => {
    const w = page()
    const tab = w.document.createElement("button"); tab.id = "liveTab"; w.document.body.appendChild(tab)
    let heard = 0
    w.document.addEventListener("keydown", (e: any) => { if (e.key === "k") heard++ })
    key(w, "k", { ctrlKey: true })
    expect(w.document.querySelector(".nb-pick").hidden).toBe(true)
    expect(heard).toBe(1)
    key(w, "p", { ctrlKey: true })
    expect(w.document.querySelector(".nb-pick").hidden).toBe(false)
  })

  test("a list cut at 80 rows says how many more match", () => {
    const comps = Array.from({ length: 90 }, (_, i) => `- id: c${i}\n  name: Box ${i}\n  level: system\n  kind: service`).join("\n")
    const html = buildArchitecture(`---\ntemplate: architecture\n---\n# T\n\n## C\n\n\`\`\`board-components\n${comps}\n\`\`\`\n`, { out: join(tmpdir(), "many.html"), source: "m.md", noDiagrams: true })
    const w = runPage(html)
    w.document.getElementById("find").click()
    expect(w.document.querySelectorAll(".nb-pick-r")).toHaveLength(80)
    expect(w.document.querySelector(".nb-pick-foot").textContent).toBe("10 more: type to narrow")
  })
})

describe("NB.fuzzy, the matcher the editor and the picker share", () => {
  test("every letter in order, word starts and runs ranking higher; -1 when a letter is missing", () => {
    expect(fuzzy("", "x")).toBe(0)
    expect(fuzzy("xz", "abc")).toBe(-1)
    expect(fuzzy("wbs", "Web server")).toBeGreaterThan(-1)
    expect(fuzzy("ws", "Web server")).toBeGreaterThan(fuzzy("ws", "Wallets"))
    expect(fuzzy("main", "src/main.ts")).toBeGreaterThan(fuzzy("main", "domain/x.ts"))
  })
})
