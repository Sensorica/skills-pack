// shared/contextmenu.js: the context menu every niceboard carries. The first part drives the module alone, on a page
// with the shared pins and a Live drawer; the second builds one board of each kind and reads what the menu lists on
// its parts, which is the contract a template keeps through the registry.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { CONTEXTMENU_HTML, CONTEXTMENU_JS } from "./contextmenu.ts"
import { PLACE_JS } from "./place.ts"
import { PINS_JS, pinButtonHtml, pinPopHtml, pinsLayerHtml } from "./pins.ts"
import { ERRS_HTML } from "../render/ErrorBanner.ts"
import { buildBoard, parseBoard } from "../Board.ts"
import { buildMeeting } from "../meeting/Meeting.ts"
import { buildPR } from "../pr/PR.ts"
import { buildProofs } from "../proofs/Proofs.ts"
import { buildBatchBoard } from "../batch/BatchBoard.ts"
import { sortBatch } from "../batch/Batch.ts"

const SHARED = readFileSync(join(import.meta.dir, "page.js"), "utf8")
const DRAWER = `<div id="liveSay"><form id="liveChat"><textarea></textarea><button type="submit">Send</button></form></div><button id="liveTab" aria-expanded="false">the agent</button>`

type Opts = { pins?: boolean; drawer?: boolean; body?: string }
function setup(opts: Opts = {}) {
  const w = new Window({ url: "http://localhost/b.html", width: 1000, height: 700 }) as any
  const pins = opts.pins !== false
  w.document.write(`<nav class="bar">${pins ? pinButtonHtml() : ""}</nav>${pins ? pinsLayerHtml() + pinPopHtml() : ""}${opts.drawer === false ? "" : DRAWER}
<main id="view"><section id="zone-a"><p class="item" id="first">first item, the one to talk about</p><p class="item">second item</p><button id="btn" class="item">a button</button></section>
<input id="field" value="typed"><textarea id="area"></textarea><div class="excalidraw"><canvas id="cv"></canvas></div>${opts.body ?? ""}</main>`)
  const copied: string[] = []
  Object.defineProperty(w.navigator, "clipboard", { value: { writeText: (t: string) => { copied.push(t); return Promise.resolve() } }, configurable: true })
  // the order a page has: the menu (in ERRS_HTML), then the shared page helpers, then the template's runtime
  new Function("window", "document", PLACE_JS + "\n" + CONTEXTMENU_JS + "\n" + SHARED + (pins ? "\n" + PINS_JS : ""))(w, w.document)
  const d = w.document
  let P: any = null
  if (pins) {
    P = w.NB.pins.create({
      state: () => ({}), save: () => {}, fit: () => {}, key: "brainstorm:b.html:v1",
      pickable: (t: any) => (t && t.closest ? t.closest(".item") : null),
      anchorOf: (el: any) => ({ z: "page", key: "i:" + el.textContent }),
      element: () => null, whereOf: (el: any) => ({ zone: "List", label: el.textContent }),
    })
    P.start()
  }
  const tab = d.getElementById("liveTab")
  if (tab) tab.onclick = () => { const s = d.getElementById("liveSay"); s.classList.toggle("open"); tab.setAttribute("aria-expanded", String(s.classList.contains("open"))) }
  const right = (el: any, init: object = {}) => { const e = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50, button: 2, ...init }); el.dispatchEvent(e); return e }
  const key = (key: string, init: object = {}, on: any = d.activeElement || d.body) => { const e = new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }); on.dispatchEvent(e); return e }
  const menu = () => d.getElementById("nbcm")
  const open = () => !!menu() && !menu().hidden
  const acts = () => Array.from(menu().querySelectorAll("[data-act]")).map((b: any) => b.dataset.act)
  const item = (id: string) => menu().querySelector(`[data-act="${id}"]`)
  const flush = () => new Promise((r) => setTimeout(r, 0))
  return { w, d, P, right, key, menu, open, acts, item, copied, flush, $: (s: string) => d.querySelector(s) }
}

describe("contextmenu: opening", () => {
  test("a right-click on a part opens the menu at the pointer, in place of the browser's", () => {
    const t = setup()
    const e = t.right(t.$("#first"))
    expect(e.defaultPrevented).toBe(true)
    expect(t.open()).toBe(true)
    expect(t.menu().querySelector('[role="menu"]').getAttribute("aria-label")).toBe("Actions on this part of the board")
    expect(t.acts()).toEqual(["comment", "ask", "copy-link", "copy-text"])
    expect(t.menu().querySelectorAll('[role="menuitem"]').length).toBe(4)
    expect(t.d.activeElement === t.item("comment")).toBe(true)
  })

  test("the browser's own menu stays reachable: Shift+right-click, text fields, a widget with its own menu", () => {
    const t = setup()
    for (const [el, init] of [[t.$("#first"), { shiftKey: true }], [t.$("#field"), {}], [t.$("#area"), {}], [t.$("#cv"), {}]] as const) {
      const e = t.right(el, init)
      expect(e.defaultPrevented).toBe(false)
      expect(t.open()).toBe(false)
    }
    t.right(t.$("#first"))
    expect(t.menu().querySelector(".nbcm-note").textContent).toContain("Shift+right-click")
  })

  test("a widget that draws its own menu (it prevented the event) keeps it", () => {
    const t = setup()
    t.$("#first").addEventListener("contextmenu", (e: any) => e.preventDefault())
    t.right(t.$("#first"))
    expect(t.open()).toBe(false)
  })

  test("the ContextMenu key and Shift+F10 open it on the focused element, first item focused", () => {
    for (const [k, init] of [["ContextMenu", {}], ["F10", { shiftKey: true }]] as const) {
      const t = setup()
      t.$("#btn").focus()
      const e = t.key(k, init)
      expect(e.defaultPrevented).toBe(true)
      expect(t.open()).toBe(true)
      expect(t.d.activeElement === t.item("comment")).toBe(true)
    }
    const t = setup()
    t.key("F10")
    expect(t.open()).toBe(false)
    t.$("#field").focus()
    t.key("ContextMenu")
    expect(t.open()).toBe(false)
  })

  test("a page with no comments and no drawer lists only what it has", () => {
    const t = setup({ pins: false, drawer: false })
    t.right(t.$("#first"))
    expect(t.acts()).toEqual(["copy-link", "copy-text"])
  })

  test("it never leaves the viewport: near the right and bottom edges it opens to the left and above", () => {
    const t = setup()
    t.right(t.$("#first"))
    Object.defineProperty(t.menu(), "offsetWidth", { value: 240, configurable: true })
    Object.defineProperty(t.menu(), "offsetHeight", { value: 180, configurable: true })
    t.key("Escape")
    t.right(t.$("#first"), { clientX: 990, clientY: 690 })
    const x = parseFloat(t.menu().style.left), y = parseFloat(t.menu().style.top)
    expect(x).toBe(750)
    expect(y).toBe(510)
    expect(x + 240).toBeLessThanOrEqual(1000 - 8)
    expect(y + 180).toBeLessThanOrEqual(700 - 8)
    t.key("Escape")
    t.right(t.$("#first"), { clientX: 2, clientY: 1 })
    expect(parseFloat(t.menu().style.left)).toBeGreaterThanOrEqual(8)
    expect(parseFloat(t.menu().style.top)).toBeGreaterThanOrEqual(8)
  })
})

describe("contextmenu: inside and closing", () => {
  test("arrow keys move through the items and wrap, Home and End jump, the page's keys never see them", () => {
    const t = setup()
    let seen = 0
    t.d.addEventListener("keydown", () => seen++)
    t.right(t.$("#first"))
    t.key("ArrowDown")
    expect(t.d.activeElement === t.item("ask")).toBe(true)
    t.key("ArrowUp"); t.key("ArrowUp")
    expect(t.d.activeElement === t.item("copy-text")).toBe(true)
    t.key("Home")
    expect(t.d.activeElement === t.item("comment")).toBe(true)
    t.key("End")
    expect(t.d.activeElement === t.item("copy-text")).toBe(true)
    t.key("c")
    expect(t.P.picking()).toBe(false)
    expect(seen).toBe(0)
  })

  test("Escape closes it and gives focus back to the element it was opened on", () => {
    const t = setup()
    t.$("#btn").focus()
    t.key("ContextMenu")
    expect(t.open()).toBe(true)
    t.key("Escape")
    expect(t.open()).toBe(false)
    expect(t.d.activeElement === t.$("#btn")).toBe(true)
  })

  test("a click outside, a scroll or a resize closes it", () => {
    const t = setup()
    for (const go of [() => t.$("#first").dispatchEvent(new t.w.MouseEvent("mousedown", { bubbles: true })), () => t.$("#view").dispatchEvent(new t.w.Event("scroll")), () => t.w.dispatchEvent(new t.w.Event("resize"))]) {
      t.right(t.$("#first"))
      expect(t.open()).toBe(true)
      go()
      expect(t.open()).toBe(false)
    }
  })

  test("a press inside the menu does not close it", () => {
    const t = setup()
    t.right(t.$("#first"))
    t.item("ask").dispatchEvent(new t.w.MouseEvent("mousedown", { bubbles: true }))
    expect(t.open()).toBe(true)
  })
})

describe("contextmenu: the actions are the board's own features", () => {
  test("Comment here opens the shared pin box on that element", () => {
    const t = setup()
    t.right(t.$("#first"))
    t.item("comment").click()
    expect(t.open()).toBe(false)
    expect(t.$("#pinpop").classList.contains("on")).toBe(true)
    expect(t.$("#first").classList.contains("pin-target")).toBe(true)
    expect(t.$("#pinpop .pp-where").textContent).toContain("first item")
    expect(t.d.activeElement === t.$("#pinpop textarea")).toBe(true)
  })

  test("Enter runs the focused item, as a click does", () => {
    const t = setup()
    t.right(t.$("#first"))
    t.key("Enter")
    expect(t.$("#pinpop").classList.contains("on")).toBe(true)
  })

  test("Ask the agent opens the drawer with a reference to the part: its link and its words", () => {
    const t = setup()
    const ta = t.$("#liveChat textarea")
    ta.value = "a draft already there"
    let inputs = 0
    ta.addEventListener("input", () => inputs++)
    t.right(t.$("#first"))
    t.item("ask").click()
    expect(t.$("#liveSay").classList.contains("open")).toBe(true)
    expect(ta.value).toBe("a draft already there\n\nAbout this part of the board (http://localhost/b.html#first):\n> first item, the one to talk about\n\n")
    expect(inputs).toBe(1)
    expect(t.d.activeElement).toBe(ta)
  })

  test("Copy link copies the address with the part's anchor; Copy text its words", async () => {
    const t = setup()
    t.right(t.$("#first")); t.item("copy-link").click()
    t.right(t.$("#first")); t.item("copy-text").click()
    await t.flush()
    expect(t.copied).toEqual(["http://localhost/b.html#first", "first item, the one to talk about"])
  })

  test("a part with no anchor of its own takes its section's; a frame id is never one", () => {
    const t = setup()
    t.right(t.d.querySelectorAll(".item")[1])
    t.item("copy-link").click()
    t.right(t.$("#view"))
    expect(t.acts()).not.toContain("copy-link")
    return t.flush().then(() => expect(t.copied).toEqual(["http://localhost/b.html#zone-a"]))
  })

  test("with a selection on the part, every action applies to it", async () => {
    const t = setup()
    const el = t.$("#first"), r = t.d.createRange()
    r.setStart(el.firstChild, 0); r.setEnd(el.firstChild, 10)
    t.w.getSelection().removeAllRanges(); t.w.getSelection().addRange(r)
    t.right(el)
    expect(Array.from(t.menu().querySelectorAll("[data-act]")).map((b: any) => b.textContent)).toEqual(["Comment on the selection", "Ask the agent about the selection", "Copy link to this", "Copy the selection"])
    t.item("copy-text").click()
    t.right(el); t.item("ask").click()
    expect(t.$("#liveChat textarea").value).toContain("About this passage (http://localhost/b.html#first):\n> first item\n\n")
    t.right(el); t.item("comment").click()
    expect(t.$("#pinpop textarea").value).toBe("> first item\n\n")
    await t.flush()
    expect(t.copied).toEqual(["first item"])
  })
  test("a selection elsewhere on the page does not apply to the part right-clicked", () => {
    const t = setup()
    const el = t.$("#first"), r = t.d.createRange()
    r.setStart(el.firstChild, 0); r.setEnd(el.firstChild, 10)
    t.w.getSelection().removeAllRanges(); t.w.getSelection().addRange(r)
    t.right(t.d.querySelectorAll(".item")[1])
    expect(Array.from(t.menu().querySelectorAll("[data-act]")).map((b: any) => b.textContent)).toEqual(["Comment here", "Ask the agent about this", "Copy link to this", "Copy text"])
  })
})

describe("contextmenu: the registry", () => {
  test("a template's action is listed in its section and runs with the part; an id registered again replaces it", () => {
    const t = setup()
    const ran: string[] = []
    const CM = t.w.NB.contextmenu
    CM.register({ id: "x", section: "board", when: (c: any) => c.el.id === "first", label: "first", run: (c: any) => ran.push("1:" + c.el.id) })
    CM.register({ id: "x", section: "board", when: (c: any) => c.el.id === "first", label: "second", run: (c: any) => ran.push("2:" + c.el.id) })
    t.right(t.$("#first"))
    expect(t.acts()).toEqual(["comment", "ask", "x", "copy-link", "copy-text"])
    expect(t.menu().querySelectorAll('[role="separator"]').length).toBe(2)
    t.item("x").click()
    expect(ran).toEqual(["2:first"])
    t.right(t.d.querySelectorAll(".item")[1])
    expect(t.acts()).not.toContain("x")
  })

  test("a list action draws one radio item per entry, checked as the template says, and a context hook can rename the part", () => {
    const t = setup()
    const CM = t.w.NB.contextmenu
    CM.context((c: any) => { if (c.el.id === "first") { c.ref = "src/a.ts:3"; c.textLabel = "Copy the line" } })
    CM.register({ id: "opts", section: "board", when: () => true, items: () => [{ label: "Pick: A", checked: true, run() {} }, { label: "Pick: B", checked: false, run() {} }] })
    expect(CM.items(t.$("#first")).map((x: any) => x.label)).toEqual(["Comment here", "Ask the agent about this", "Pick: A", "Pick: B", "Copy link to this", "Copy the line"])
    t.right(t.$("#first"))
    expect(Array.from(t.menu().querySelectorAll('[role="menuitemradio"]')).map((b: any) => b.getAttribute("aria-checked"))).toEqual(["true", "false"])
    t.item("ask").click()
    expect(t.$("#liveChat textarea").value).toStartWith("About `src/a.ts:3` (")
  })

  test("inlined twice (a page that runs its scripts again), it installs once", () => {
    const t = setup()
    new Function("window", "document", PLACE_JS + "\n" + CONTEXTMENU_JS)(t.w, t.d)
    t.right(t.$("#first"))
    expect(t.d.querySelectorAll(".nbcm").length).toBe(1)
    expect(t.acts()).toEqual(["comment", "ask", "copy-link", "copy-text"])
  })
})

// ── every template carries it, and each kind of board lists its own actions ──
const dir = mkdtempSync(join(tmpdir(), "ctxmenu-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff;--panel:#fff;--ink:#111;--line:#ccc;--accent:#2f5d8a;--dim:#666}")
const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "Promise", "Symbol", "Map", "Set", "WeakMap", "WeakSet", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "BigInt", "Intl", "ArrayBuffer", "Uint8Array", "eval", "globalThis"])
function run(html: string, url: string) {
  const w = new Window({ url, width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const ids = (el: any) => w.NB.contextmenu.items(el).map((x: any) => x.id)
  return { w, d: w.document, $: (s: string) => w.document.querySelector(s), ids, labels: (el: any) => w.NB.contextmenu.items(el).map((x: any) => x.label) }
}

describe("every template carries the menu through the banner block", () => {
  test("ERRS_HTML holds it, once", () => {
    expect(ERRS_HTML).toContain(CONTEXTMENU_HTML)
    expect(CONTEXTMENU_HTML).not.toMatch(/<\/script[\s\S]*<\/script/)
  })

  test("brainstorm: a decision card lists its options, picked through the card's own radio", () => {
    const src = "# B\n\n## Calls\n\n```board-decisions\n- q: \"Which store?\"\n  context: \"We need one.\"\n  options:\n    - pick: \"SQLite\"\n      effect: \"local\"\n    - pick: \"Postgres\"\n      effect: \"server\"\n  lean: 0\n  lean_why: \"simpler\"\n```\n\nA paragraph about it.\n"
    const html = buildBoard(parseBoard(src), { out: join(dir, "b.html"), source: "b.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    const t = run(html, "http://localhost/b.html?ephemeral")
    const card = t.$(".dec")
    expect(t.ids(card.querySelector("h3"))).toEqual(["comment", "decision:0", "decision:1", "copy-link", "copy-text"])
    expect(t.labels(card.querySelector("h3"))).toEqual(["Comment here", "Pick: SQLite", "Pick: Postgres", "Copy link to this", "Copy text"])
    t.w.NB.contextmenu.open(card.querySelector("h3"), { x: 10, y: 10 })
    t.$('#nbcm [data-act="decision:1"]').click()
    expect((card.querySelectorAll(".opt input")[1] as any).checked).toBe(true)
    expect(t.labels(card.querySelector("h3"))).toContain("Unpick: Postgres")
    expect(t.ids((Array.from(t.d.querySelectorAll(".zone p")) as any[]).find((p) => p.textContent.includes("A paragraph about it")))).toEqual(["comment", "copy-link", "copy-text"])
  })

  test("PR board: a code line gets Copy path:line and Open on GitHub, its comment is the line's own, a finding keeps or drops", async () => {
    const lines = ["fn relay(x: u32) -> u32 {", "    let y = x + 1;", "    y * 2", "}"]
    const data = {
      forge: "github", repo: "o/r", number: 7, title: "Relay", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
      base: "main", head: "feat", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
      commits: [], checks: [], tree: ["src/relay.rs"], gatheredAt: "2026-10-26T00:00:00Z",
      files: [{ path: "src/relay.rs", status: "added", additions: 4, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) }],
    }
    writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
    const src = "---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# Relay\n\n```board-findings\n- severity: low\n  file: src/relay.rs\n  line: 2\n  title: \"Off by one\"\n  body: \"y should not grow\"\n```\n\n```board-verdict\nlean: approve\nwhy: \"fine\"\n```\n"
    const html = buildPR(src, { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)
    const t = run(html, "http://localhost/pr7.html?ephemeral")
    const copied: string[] = [], opened: string[] = []
    Object.defineProperty(t.w.navigator, "clipboard", { value: { writeText: (x: string) => { copied.push(x); return Promise.resolve() } }, configurable: true })
    t.w.open = (u: string) => { opened.push(u); return null }
    t.$('#side [data-open="file:src/relay.rs"]').click()
    // the split view's new column, or the unified view's one code cell (the PR board opens unified by default since #327)
    const row = t.$('#view td.no.R[data-line="3"]').parentElement, code = row.querySelector("td.code.R") || row.querySelector("td.code")
    expect(t.ids(code)).toEqual(["comment", "pr-path-line", "pr-forge", "copy-link", "copy-text"])
    expect(t.labels(code)).toEqual(["Comment here", "Copy path:line", "Open on GitHub at this line", "Copy link to this", "Copy the line"])
    const CM = t.w.NB.contextmenu
    CM.open(code, { x: 10, y: 10 }); t.$('#nbcm [data-act="pr-path-line"]').click()
    CM.open(code, { x: 10, y: 10 }); t.$('#nbcm [data-act="copy-link"]').click()
    CM.open(code, { x: 10, y: 10 }); t.$('#nbcm [data-act="copy-text"]').click()
    CM.open(code, { x: 10, y: 10 }); t.$('#nbcm [data-act="pr-forge"]').click()
    await new Promise((r) => setTimeout(r, 0))
    expect(copied).toEqual(["src/relay.rs:3", "http://localhost/pr7.html?ephemeral#f=src/relay.rs:3", "    y * 2"])
    expect(opened).toEqual(["https://github.com/o/r/blob/" + "h".repeat(40) + "/src/relay.rs#L3"])
    // Comment here is the gutter's own line comment
    CM.open(code, { x: 10, y: 10 }); t.$('#nbcm [data-act="comment"]').click()
    expect(t.$('[data-ctext="src/relay.rs#R3"]')).toBeTruthy()
    // a finding: keep and drop are its own chips
    const ann = t.$('#view .ann[data-f="f1"]')
    expect(t.ids(ann.querySelector(".body"))).toEqual(["comment", "pr-agree", "pr-dismiss", "copy-link", "copy-text"])
    CM.open(ann.querySelector(".body"), { x: 10, y: 10 }); t.$('#nbcm [data-act="pr-agree"]').click()
    expect(t.$('#view .ann[data-f="f1"] [data-react="agree"]').classList.contains("on")).toBe(true)
    expect(t.labels(t.$('#view .ann[data-f="f1"] .body'))).toContain("Undo keep")
  })

  test("meeting, proofs and batch boards carry the menu with what each has", () => {
    const m = run(buildMeeting("---\ntemplate: meeting\ntopic: \"T\"\n---\n\n# T\n\n## TL;DR\n\nDone and settled.\n", { out: join(dir, "m.html"), source: "m.md", themeFile: join(dir, "t.css") }), "http://localhost/m.html?ephemeral")
    expect(m.w.NB.contextmenu.installed).toBe(true)
    const para = (Array.from(m.d.querySelectorAll("body *")) as any[]).filter((p) => p.textContent.includes("Done and settled") && !p.querySelector("*")).pop()
    expect(m.ids(para)).toContain("copy-text")

    writeFileSync(join(dir, "g.json"), JSON.stringify({ release: "v1", measuredAt: "2026-10-27T06:00:00Z", gates: [{ id: "ci", title: "CI green", state: "pass" }] }))
    const p = run(buildProofs("---\ntemplate: proofs\ngates: g.json\n---\n\n# v1 proofs\n", { out: join(dir, "p.html"), source: "p.md", sourcePath: join(dir, "p.md"), themeFile: join(dir, "t.css"), drawer: false } as any), "http://localhost/p.html?ephemeral")
    expect(p.w.NB.contextmenu.installed).toBe(true)
    expect(p.ids(p.$("h1"))).toEqual(["copy-text"])

    const batch = sortBatch([{ number: 1, title: "a change", url: "https://github.com/o/r/pull/1", author: { login: "sam" }, headRefOid: "h", headRefName: "feat/a", baseRefName: "dev", isDraft: false, reviewDecision: "", mergeable: "MERGEABLE", labels: [], milestone: { title: "v1" }, closingIssuesReferences: [], statusCheckRollup: [] }] as any, { repo: "o/r", milestone: "v1", milestoneIssues: new Set(), ours: [], measuredAt: "2026-10-27T04:30:00Z" })
    writeFileSync(join(dir, "q.batch.json"), JSON.stringify(batch))
    const b = run(buildBatchBoard("---\ntemplate: batch\nbatch: q.batch.json\n---\n\n# Batch\n", { out: join(dir, "q.html"), source: "q.md", sourcePath: join(dir, "q.md"), themeFile: join(dir, "t.css"), drawer: false } as any), "http://localhost/q.html?ephemeral")
    expect(b.w.NB.contextmenu.installed).toBe(true)
    expect(b.ids(b.$("h1"))).toEqual(["copy-text"])
  })
})

// Quoting a message of the drawer chat: the quote is a real `>` blockquote, its words appear
// once, and it links to that message, not to the list of messages.
describe("contextmenu: quoting a chat message", () => {
  const MSG = `<div id="liveMsgs"><div class="m me" id="liveMsg-20261119212900"><small>the agent · 21:29</small><p>2) The Keep mine bar should only appear when a &lt;b&gt; &amp; c differ.</p></div></div>`
  function quoted(select = "") {
    const t = setup({ body: MSG })
    const chips: any[] = []
    t.w.liveAddRef = (r: any) => { chips.push(r); return true }
    t.w.NB.chatref = { cut: (x: string) => x, refOf: () => ({ kind: "section", label: "the whole list", board: "/b.html", anchor: "liveMsgs" }) }
    const el = t.$("#liveMsgs p")
    if (select) { const r = t.d.createRange(); r.selectNodeContents(el); t.w.getSelection().removeAllRanges(); t.w.getSelection().addRange(r) }
    t.right(el)
    t.item("ask").click()
    return { value: t.$("#liveChat textarea").value as string, chips }
  }
  test("the whole message goes in as one blockquote ending in a link to that message, with no reference chip and no second copy", () => {
    const { value, chips } = quoted()
    expect(value).toBe("> 2) The Keep mine bar should only appear when a <b> & c differ. [↩ the agent 21:29](#liveMsg-20261119212900)\n\n")
    expect(value.split("Keep mine bar").length - 1).toBe(1)
    expect(value).not.toContain("#liveMsgs")
    expect(chips).toEqual([])
  })
  test("what is stored is the text as written: a literal > < &, never an escaped one", () => {
    const { value } = quoted()
    expect(value).toStartWith("> ")
    expect(value).not.toMatch(/&gt;|&lt;|&amp;/)
  })
  test("a selection inside the message is the quote, with the same link", () => {
    const { value } = quoted("select")
    expect(value).toMatch(/^> 2\) The Keep mine bar .* \[↩ the agent 21:29\]\(#liveMsg-20261119212900\)\n\n$/)
  })
})
