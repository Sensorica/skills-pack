// The PR board as a reader drives it, in a DOM: the file tree, a comment on one line, on a dragged block, on a
// Shift+click range and on an Alt+click declaration. Written before the editor moved into shared/editor.js, so
// the lift is held to what the board did before it.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildPR } from "./PR.ts"

const dir = mkdtempSync(join(tmpdir(), "prdom-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const lines = ["fn relay(x: u32) -> u32 {", "    let y = x + 1;", "    y * 2", "}", "", "fn other() {}"]
const data = {
  forge: "github", repo: "o/r", number: 7, title: "Relay", url: "https://github.com/o/r/pull/7", author: "a", draft: false,
  base: "main", head: "feat", baseSha: "b".repeat(40), headSha: "h".repeat(40), body: "", createdAt: "2026-10-26T00:00:00Z",
  commits: [], checks: [], tree: ["src/relay.rs", "src/net/peer.rs", "README.md"], gatheredAt: "2026-10-26T00:00:00Z",
  files: [
    { path: "src/relay.rs", status: "added", additions: 6, deletions: 0, old: null, new: lines, rows: lines.map((_, i) => ["a", 0, i + 1]) },
    { path: "src/net/peer.rs", status: "modified", additions: 1, deletions: 1, old: ["fn a() {", "    1", "}"], new: ["fn a() {", "    2", "}"], rows: [["c", 1, 1], ["m", 2, 2], ["c", 3, 3]] },
    { path: "lib/core/util.rs", status: "added", additions: 1, deletions: 0, old: null, new: ["pub fn u() {}"], rows: [["a", 0, 1]] },
  ],
}
writeFileSync(join(dir, "pr7.pr.json"), JSON.stringify(data))
const src = "---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# Relay\n"
const html = buildPR(src, { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)

// the language's own names stay Bun's; everything else a script names (document, location, localStorage…) is the window's
const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "Promise", "Symbol", "Map", "Set", "WeakMap", "WeakSet", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "BigInt", "Intl", "ArrayBuffer", "Uint8Array", "eval", "globalThis"])
// happy-dom's own evaluation runs in a VM context that has no builtins under Bun, so the page is written with its
// scripts inert and each one runs here, in Bun's realm, with the window as its scope (as threads.test.ts does).
function open(mode: "split" | "unified" | null = "split", page = html) {
  const w = new Window({ url: "http://localhost/pr7.html?ephemeral", width: 1400, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  if (mode) w.localStorage.setItem("prboard:prefs", JSON.stringify({ mode }))
  w.document.write(page)
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
  const $ = (s: string) => w.document.querySelector(s)
  const $$ = (s: string) => Array.from(w.document.querySelectorAll(s)) as any[]
  const mouse = (el: any, type: string, opts: any = {}) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, button: 0, ...opts }))
  const no = (n: number, side = "R") => $(`#view td.no.${side}[data-line="${n}"]`)
  const openFile = (p: string) => $(`#side [data-open="file:${p}"]`).click()
  return { w, $, $$, mouse, no, openFile }
}

describe("the PR board's editor, as the reader drives it", () => {
  test("the tree lists changed files under their folders, a lone folder chain folded into one row", () => {
    const t = open()
    const dirs = t.$$("#side .dir").map((d) => d.dataset.dir)
    expect(dirs).toEqual(["lib/core", "src", "src/net"])
    expect(t.$$("#side [data-open]").map((b) => b.dataset.open)).toEqual(["file:lib/core/util.rs", "file:src/net/peer.rs", "file:src/relay.rs"])
  })

  test("a click on a folder shuts it and hides its files; a second click opens it", () => {
    const t = open()
    const d = t.$('#side [data-dir="src/net"]')
    d.click()
    expect(d.classList.contains("shut")).toBe(true)
    expect(d.nextElementSibling.hidden).toBe(true)
    t.$('#side [data-dir="src/net"]').click()
    expect(t.$('#side [data-dir="src/net"]').classList.contains("shut")).toBe(false)
  })

  test("with no saved preference the diff opens unified, and a saved split still wins", () => {
    const fresh = open(null)
    fresh.openFile("src/relay.rs")
    expect(fresh.$('button[data-mode="unified"]').classList.contains("on")).toBe(true)
    const saved = open("split")
    saved.openFile("src/relay.rs")
    expect(saved.$('button[data-mode="split"]').classList.contains("on")).toBe(true)
  })

  test("a click on a file opens it in the editor with numbered lines", () => {
    const t = open()
    t.openFile("src/relay.rs")
    expect(t.$("#view table.diff")).toBeTruthy()
    expect(t.no(3).textContent).toBe("3")
  })

  test("a click on a line number opens a comment box on that line", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(2), "mousedown"); t.mouse(t.no(2), "mouseup")
    const box = t.$('[data-ctext="src/relay.rs#R2"]')
    expect(box).toBeTruthy()
    expect(t.$("[data-c] .who").textContent).toContain("line 2")
  })

  test("a drag over line numbers paints the selection, then opens one comment on the block", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(1), "mousedown")
    t.mouse(t.no(3), "mouseover")
    expect(t.$$("#view td.no.selc").length).toBe(3)
    expect(t.$("#pos").textContent).toContain("1–3")
    t.mouse(t.no(3), "mouseup")
    expect(t.$('[data-ctext="src/relay.rs#R3"]')).toBeTruthy()
    expect(t.$("[data-c] .who").textContent).toContain("lines 1–3")
  })

  test("Shift+click extends from the last line picked", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(2), "mousedown"); t.mouse(t.no(2), "mouseup")
    t.mouse(t.no(5), "mousedown", { shiftKey: true })
    expect(t.$('[data-ctext="src/relay.rs#R5"]')).toBeTruthy()
    expect(t.$('[data-c="src/relay.rs#R5"] .who').textContent).toContain("lines 2–5")
  })

  test("Alt+click on a declaration picks its block, to the brace that closes it", () => {
    const t = open()
    t.openFile("src/relay.rs")
    const code = t.no(1).parentElement.querySelector("td.code.R")
    t.mouse(code, "mousedown", { altKey: true })
    expect(t.$('[data-c="src/relay.rs#R4"] .who').textContent).toContain("lines 1–4")
  })

  test("written comment text survives a redraw and counts on the file's row in the tree", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(2), "mousedown"); t.mouse(t.no(2), "mouseup")
    const box = t.$('[data-ctext="src/relay.rs#R2"]')
    box.value = "why +1?"
    box.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    expect(t.$('#side [data-open="file:src/relay.rs"] .badge.me').textContent).toBe("1")
  })

  test("the comment header's chips never break inside a word: each keeps its words on one line and its width", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(2), "mousedown"); t.mouse(t.no(2), "mouseup")
    const chips = t.$$('[data-c="src/relay.rs#R2"] .ann-h .state-chip, [data-c="src/relay.rs#R2"] .ann-h .chip')
    expect(chips.length).toBeGreaterThanOrEqual(2)
    for (const c of chips) {
      const cs = t.w.getComputedStyle(c)
      expect([c.textContent, cs.whiteSpace]).toEqual([c.textContent, "nowrap"])
      expect([c.textContent, cs.flexShrink]).toEqual([c.textContent, "0"])
    }
  })

  test("a drag upwards picks the same block as a drag downwards, anchored on its last line", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(3), "mousedown"); t.mouse(t.no(1), "mouseover"); t.mouse(t.no(1), "mouseup")
    expect(t.$('[data-c="src/relay.rs#R3"] .who').textContent).toContain("lines 1–3")
  })

  test("a drag that crosses to the other side keeps to the side it started on", () => {
    const t = open()
    t.openFile("src/net/peer.rs")
    t.mouse(t.no(1), "mousedown"); t.mouse(t.no(3, "L"), "mouseover")
    expect(t.$$("#view td.selc").length).toBe(2)
    t.mouse(t.no(3, "L"), "mouseup")
    expect(t.$('[data-c="src/net/peer.rs#R1"] .who').textContent).toContain("line 1")
  })

  test("Shift+click in another file starts a new pick there instead of extending the last one", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(1), "mousedown"); t.mouse(t.no(1), "mouseup")
    t.openFile("src/net/peer.rs")
    t.mouse(t.no(3), "mousedown", { shiftKey: true }); t.mouse(t.no(3), "mouseup")
    const who = t.$('[data-c="src/net/peer.rs#R3"] .who').textContent
    expect(who).toContain("line 3")
    expect(who).not.toContain("lines")
  })

  test("Alt+click on the old side picks the old block", () => {
    const t = open()
    t.openFile("src/net/peer.rs")
    t.mouse(t.no(1, "L").parentElement.querySelector("td.code.L"), "mousedown", { altKey: true })
    expect(t.$('[data-c="src/net/peer.rs#L3"] .who').textContent).toContain("old lines 1–3")
  })

  test("unified view: a drag paints the number and the code of each row, and opens the block", () => {
    const t = open("unified")
    t.openFile("src/relay.rs")
    expect(t.$("#view table.unified")).toBeTruthy()
    t.mouse(t.no(1), "mousedown"); t.mouse(t.no(3), "mouseover")
    const rows = [1, 2, 3].map((n) => t.no(n).parentElement)
    for (const r of rows) expect([r.querySelector("td.no.R").classList.contains("selc"), r.querySelector("td.code").classList.contains("selc")]).toEqual([true, true])
    t.mouse(t.no(3), "mouseup")
    expect(t.$('[data-c="src/relay.rs#R3"] .who').textContent).toContain("lines 1–3")
  })

  test("unified view: Alt+click on a deleted line picks on the old side", () => {
    const t = open("unified")
    t.openFile("src/net/peer.rs")
    const del = t.$("#view tr.ud td.code")
    t.mouse(del, "mousedown", { altKey: true })
    expect(t.$('[data-c="src/net/peer.rs#L2"] .who').textContent).toContain("old line 2")
  })

  test("the PR board's code tables carry the editor's class, so the gutter is styled", () => {
    const t = open()
    t.openFile("src/relay.rs")
    expect(t.$("#view table").classList.contains("nb-code")).toBe(true)
  })

  test("a drag frames the block: the first row's cells carry selTop, the last row's selEnd", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(1), "mousedown"); t.mouse(t.no(3), "mouseover")
    expect([t.no(1).classList.contains("selTop"), t.no(2).classList.contains("selTop"), t.no(3).classList.contains("selEnd")]).toEqual([true, false, true])
  })

  test("only the left button picks: a right-button press on a line number opens nothing", () => {
    const t = open()
    t.openFile("src/relay.rs")
    t.mouse(t.no(2), "mousedown", { button: 2 }); t.mouse(t.no(2), "mouseup", { button: 2 })
    expect(t.$("[data-c]")).toBeNull()
  })

  test("the open file's header names its path from the project root, the folders dimmed and the file name stressed", () => {
    const t = open()
    t.openFile("src/net/peer.rs")
    const h = t.$("#crumbs .hpath")
    expect(h.dataset.path).toBe("src/net/peer.rs")
    expect(h.textContent).toBe("src/net/peer.rs")
    expect(h.getAttribute("title")).toBe("src/net/peer.rs")
    expect(h.querySelector(".hdir").textContent).toBe("src/net/")
    expect(h.querySelector(".hbase").textContent).toBe("peer.rs")
    // the tab stays short: the file name alone
    expect(t.$("#tabs .tab.on").textContent).toContain("peer.rs")
    expect(t.$("#tabs .tab.on").textContent).not.toContain("src/net")
  })

  test("a file at the project root has no folder part in its header", () => {
    const t = open()
    t.$('[data-view="repo"]').click()
    t.$('#side [data-open="repo:README.md"]').click()
    const h = t.$("#crumbs .hpath")
    expect(h.textContent).toBe("README.md")
    expect(h.querySelector(".hdir").textContent).toBe("")
  })

  test("the path stays on one line and gives up its left end when the header is narrow", () => {
    const css = readFileSync(join(import.meta.dir, "pr.css"), "utf8")
    const rule = css.match(/\.crumbs \.hpath\s*\{([^}]*)\}/)![1]
    expect(rule).toContain("white-space: nowrap")
    expect(rule).toContain("text-overflow: ellipsis")
    expect(rule).toContain("direction: rtl")
    expect(rule).toContain("min-width: 0")
  })

  test("a board whose source names no stage has no lifecycle bar", () => {
    const t = open()
    expect(t.$(".lifecycle")).toBeNull()
    expect(t.$(".lcwrap")).toBeNull()
  })
})

describe("the PR board in the development lifecycle (pm#84)", () => {
  test("a source naming lifecycle: implementation shows the shared bar, implementation current, in its own row", () => {
    const lcHtml = buildPR(src.replace("data: pr7.pr.json", "data: pr7.pr.json\nlifecycle: implementation\nlifecycle-interfaces: http://127.0.0.1:4396/x-interfaces.html"), { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)
    expect(lcHtml).toContain('<nav class="lifecycle"')
    expect(lcHtml).toMatch(/<span class="stage current" aria-current="step" data-stage="implementation">Implementation<\/span>/)
    expect(lcHtml).toContain('<a class="stage" href="http://127.0.0.1:4396/x-interfaces.html" data-stage="interfaces">Interfaces</a>')
    expect(lcHtml).toContain("shared/lifecycle.js: the Next button")
    expect(lcHtml).not.toMatch(/\.lcwrap \.lifecycle|\.lifecycle\s*\{[^}]*\}[^]*\.lifecycle\s*\{/)
  })
})

// The editor's language features, from the SCIP index Gather folds into the data. happy-dom has no
// caretRangeFromPoint, so the test gives it one that lands on a fixed column of the row it was pointed at.
describe("the editor's language features, from the index", () => {
  writeFileSync(join(dir, "pr8.pr.json"), JSON.stringify({ ...data, number: 8, xref: {
    tools: ["rust-analyzer"], notes: [],
    syms: [
      { name: "relay", def: ["src/relay.rs", 1], refs: [["src/relay.rs", 3], ["src/net/peer.rs", 2], ["lib/core/util.rs", 1]], sig: "fn relay(x: u32) -> u32", doc: "Relays x <one> step." },
      { name: "y", def: ["src/relay.rs", 2], refs: [["src/relay.rs", 3]] },
      { name: "other", def: ["src/relay.rs", 6], refs: [] },
    ],
    occ: { "src/relay.rs": [[1, 3, 8, 0], [2, 8, 9, 1], [3, 4, 5, 1], [6, 3, 8, 2]] },
  } }))
  const page = buildPR(src.replace("pr7.pr.json", "pr8.pr.json"), { sourcePath: join(dir, "pr8.md"), out: join(dir, "pr8.html"), source: "pr8.md", drawer: false } as any)
  const at = (t: ReturnType<typeof open>, line: number, col: number) => {
    const td = t.no(line).parentElement.querySelector("td.code:not(.L)")
    t.w.document.caretRangeFromPoint = () => { const r = t.w.document.createRange(); r.setStart(td.firstChild, col); return r }
    return td
  }
  const key = (t: ReturnType<typeof open>, el: any, k: string) => el.dispatchEvent(new t.w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }))

  test("resting the pointer on a name shows its declaration and doc comment, escaped, then goes away when it leaves", async () => {
    const t = open("split", page)
    t.openFile("src/relay.rs")
    t.mouse(at(t, 1, 4), "mousemove")
    await new Promise((r) => setTimeout(r, 400))
    expect(t.$(".xhov .xsig").textContent).toBe("fn relay(x: u32) -> u32")
    expect(t.$(".xhov .xdoc").innerHTML).toBe("Relays x &lt;one&gt; step.")
    t.mouse(at(t, 1, 0), "mousemove")
    expect(t.$(".xhov")).toBeNull()
  })

  test("a name with no hover text shows no tooltip", async () => {
    const t = open("split", page)
    t.openFile("src/relay.rs")
    t.mouse(at(t, 2, 8), "mousemove")
    await new Promise((r) => setTimeout(r, 400))
    expect(t.$(".xhov")).toBeNull()
  })

  test("Ctrl+click lists the definition and references as one list the arrows walk, Enter opens, Escape closes", () => {
    const t = open("split", page)
    t.openFile("src/relay.rs")
    t.mouse(at(t, 1, 4), "click", { ctrlKey: true, clientX: 10, clientY: 10 })
    const links = t.$$(".xref [data-xgo]")
    expect(links.map((a) => a.textContent)).toEqual(["src/relay.rs:1", "src/relay.rs:3", "src/net/peer.rs:2", "lib/core/util.rs:1"])
    expect(t.w.document.activeElement).toBe(links[0])
    key(t, links[0], "ArrowDown"); key(t, t.w.document.activeElement, "ArrowDown")
    expect(t.w.document.activeElement).toBe(links[2])
    key(t, links[2], "ArrowUp")
    expect(t.w.document.activeElement).toBe(links[1])
    key(t, links[1], "ArrowDown"); key(t, t.w.document.activeElement, "Enter")
    expect(t.$(".xref")).toBeNull()
    expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/net/peer.rs")
    t.openFile("src/relay.rs")
    t.mouse(at(t, 1, 4), "click", { ctrlKey: true, clientX: 10, clientY: 10 })
    key(t, t.w.document.activeElement, "Escape")
    expect(t.$(".xref")).toBeNull()
  })

  test("s opens the symbol search: typing filters, a prefix ranks first, Down then Enter opens the definition", async () => {
    const t = open("split", page)
    t.openFile("src/net/peer.rs")
    key(t, t.w.document.body, "s")
    const input = t.$(".xsearch input")
    expect(t.w.document.activeElement).toBe(input)
    await new Promise((r) => setTimeout(r, 0))
    input.value = "r"; input.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    expect(t.$$(".xsearch .xres code").map((c) => c.textContent)).toEqual(["relay", "other"])
    input.value = "oth"; input.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    expect(t.$$(".xsearch .xres code").map((c) => c.textContent)).toEqual(["other"])
    key(t, input, "ArrowDown")
    key(t, t.w.document.activeElement, "Enter")
    expect(t.$(".xsearch")).toBeNull()
    expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/relay.rs")
  })

  test("the board's single-key shortcuts stay quiet while a search result has the focus", async () => {
    const t = open("split", page)
    t.openFile("src/net/peer.rs")
    key(t, t.w.document.body, "s")
    await new Promise((r) => setTimeout(r, 0))
    const input = t.$(".xsearch input")
    input.value = "oth"; input.dispatchEvent(new t.w.Event("input", { bubbles: true }))
    key(t, input, "ArrowDown")
    key(t, t.w.document.activeElement, "o")
    expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/net/peer.rs")
    expect(t.$(".xsearch")).not.toBeNull()
  })

  test("Escape closes the symbol search without moving", () => {
    const t = open("split", page)
    t.openFile("src/net/peer.rs")
    key(t, t.w.document.body, "s")
    key(t, t.$(".xsearch input"), "Escape")
    expect(t.$(".xsearch")).toBeNull()
    expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/net/peer.rs")
  })
})

describe("the title goes back to the top (pm#97)", () => {
  test("it opens the Overview and scrolls the editor and the tree to the top, smoothly, or with a jump under reduced motion", () => {
    for (const reduced of [false, true]) {
      const t = open()
      t.w.matchMedia = (q: string) => ({ matches: reduced && /reduce/.test(q), addEventListener() {}, removeEventListener() {} })
      const calls: any[] = []
      for (const id of ["#view", "#side"]) t.$(id).scrollTo = (o: any) => calls.push([id, o.top, o.behavior])
      t.openFile("src/relay.rs")
      expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/relay.rs")
      t.$(".bar a.name").click()
      expect(t.$("#tabs .tab.on").dataset.tab).toBe("overview")
      expect(calls).toEqual([["#view", 0, reduced ? "auto" : "smooth"], ["#side", 0, reduced ? "auto" : "smooth"]])
    }
  })
})

// A board rewritten for a new round numbers its findings afresh, so f1 can name a different finding than it did when
// the reader wrote on it, and a round-1 keep and note showed on the new f1.
describe("what the reader wrote on a finding follows the finding, not its number", () => {
  // the parser numbers findings f1, f2... in source order; the first argument only says which number to expect
  const finding = (_id: string, line: number, title: string) => `- severity: low\n  file: src/relay.rs\n  line: ${line}\n  title: "${title}"`
  // a round rewrites the same board, so every build keeps its name and with it the storage key
  const board = (_round: string, items: string[]) => {
    const s = `---\ntemplate: pr\ndata: pr7.pr.json\n---\n\n# Relay\n\n\`\`\`board-findings\n${items.join("\n")}\n\`\`\`\n\n\`\`\`board-verdict\nlean: approve\nwhy: "fine"\n\`\`\`\n`
    return buildPR(s, { sourcePath: join(dir, "pr7.md"), out: join(dir, "pr7.html"), source: "pr7.md", drawer: false } as any)
  }
  // a longer file, so a finding can move as far as a rebase moves it (pm#45: line 54 to 58)
  const long = Array.from({ length: 60 }, (_, i) => `let v${i + 1} = ${i + 1};`)
  writeFileSync(join(dir, "pr8.pr.json"), JSON.stringify({ ...data, number: 8, files: [{ path: "src/long.rs", status: "added", additions: 60, deletions: 0, old: null, new: long, rows: long.map((_, i) => ["a", 0, i + 1]) }] }))
  const longFinding = (line: number, title: string) => `- severity: low\n  file: src/long.rs\n  line: ${line}\n  title: "${title}"`
  const longBoard = (items: string[]) => {
    const s = `---\ntemplate: pr\ndata: pr8.pr.json\n---\n\n# Long\n\n\`\`\`board-findings\n${items.join("\n")}\n\`\`\`\n\n\`\`\`board-verdict\nlean: approve\nwhy: "fine"\n\`\`\`\n`
    return buildPR(s, { sourcePath: join(dir, "pr8.md"), out: join(dir, "pr8.html"), source: "pr8.md", drawer: false } as any)
  }
  // one browser across rounds: the same localStorage, a new page per build
  function page(h: string, store: Record<string, string>, file = "src/relay.rs") {
    const w = new Window({ url: "http://localhost/pr7.html", width: 1400, height: 900 }) as any
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    for (const [k, v] of Object.entries(store)) w.localStorage.setItem(k, v)
    w.document.write(h)
    const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
    for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
    w.document.querySelector(`#side [data-open="file:${file}"]`).click()
    const key = w.BRAINSTORM_KEY + ":v1"
    const state = () => JSON.parse(w.localStorage.getItem(key) || "{}")
    const dump = () => { const o: Record<string, string> = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); o[k] = w.localStorage.getItem(k) } return o }
    return { w, key, state, dump, $: (s: string) => w.document.querySelector(s) }
  }

  test("a keep on f1, then a round that gives f1 to another finding: the new f1 starts clean and the keep moves with its finding", () => {
    const r1 = page(board("r1", [finding("f1", 2, "Why +1?")]), {})
    const ann = r1.$('[data-f="f1"] [data-react="agree"]')
    expect(ann).toBeTruthy()
    ann.click()
    expect(r1.state().findings.f1.react).toBe("agree")
    const r2 = page(board("r2", [finding("f1", 3, "Doubling overflows"), finding("f2", 2, "Why +1?")]), r1.dump())
    const st = r2.state()
    expect(st.findings.f1).toBeUndefined()
    expect(st.findings.f2.react).toBe("agree")
    expect(r2.$('[data-f="f1"] [data-react="agree"]').classList.contains("on")).toBe(false)
    expect(r2.$('[data-f="f2"] [data-react="agree"]').classList.contains("on")).toBe(true)
  })

  test("state whose finding is gone is set aside, not shown, and comes back if a later round restores the finding", () => {
    const r1 = page(board("r1", [finding("f1", 2, "Why +1?")]), {})
    r1.$('[data-f="f1"] [data-react="agree"]').click()
    const r2 = page(board("r2", [finding("f1", 3, "Doubling overflows")]), r1.dump())
    expect(r2.state().findings.f1).toBeUndefined()
    expect(Object.keys(r2.state().orphans)).toEqual(["src/relay.rs:R:Why +1?"])
    const r3 = page(board("r3", [finding("f1", 3, "Doubling overflows"), finding("f2", 2, "Why +1?")]), r2.dump())
    expect(r3.state().findings.f2.react).toBe("agree")
    expect(r3.state().orphans).toEqual({})
  })

  test("a finding whose line moves (54 to 58, as a rebase moves it) keeps the reader's state", () => {
    const r1 = page(longBoard([longFinding(54, "Off by one")]), {}, "src/long.rs")
    r1.$('[data-f="f1"] [data-react="agree"]').click()
    const r2 = page(longBoard([longFinding(10, "Unused binding"), longFinding(58, "Off by one")]), r1.dump(), "src/long.rs")
    expect(r2.state().findings.f2.react).toBe("agree")
    expect(r2.state().findings.f1).toBeUndefined()
    expect(r2.state().orphans).toEqual({})
  })

  test("two findings with one title in one file are told apart by the nearest line", () => {
    const r1 = page(longBoard([longFinding(20, "Magic number"), longFinding(50, "Magic number")]), {}, "src/long.rs")
    r1.$('[data-f="f2"] [data-react="dismiss"]').click()
    const r2 = page(longBoard([longFinding(5, "New one"), longFinding(22, "Magic number"), longFinding(53, "Magic number")]), r1.dump(), "src/long.rs")
    expect(r2.state().findings.f3.react).toBe("dismiss")
    expect(r2.state().findings.f2).toBeUndefined()
  })

  test("an unchanged board keeps every finding's state where it was", () => {
    const h = board("same", [finding("f1", 2, "Why +1?"), finding("f2", 3, "Doubling overflows")])
    const a = page(h, {})
    a.$('[data-f="f2"] [data-react="dismiss"]').click()
    const b = page(h, a.dump())
    expect(b.state().findings.f2.react).toBe("dismiss")
    expect(b.state().findings.f1).toBeUndefined()
  })
})

// every kind a changed file can be: git reports a rename for both a renamed and a moved file, the board tells them apart
const kinds = {
  ...data, number: 8, tree: ["src/relay.rs", "src/net/peer.rs", "src/name_new.rs", "lib/moved.rs"],
  files: [
    data.files[0],
    data.files[1],
    { path: "old/gone.rs", status: "deleted", additions: 0, deletions: 1, old: ["fn g() {}"], new: null, rows: [["d", 1, 0]] },
    { path: "src/name_new.rs", oldPath: "src/name_old.rs", status: "renamed", additions: 0, deletions: 0, old: ["fn n() {}"], new: ["fn n() {}"], rows: [["c", 1, 1]] },
    { path: "lib/moved.rs", oldPath: "src/moved.rs", status: "renamed", additions: 0, deletions: 0, old: ["fn m() {}"], new: ["fn m() {}"], rows: [["c", 1, 1]] },
  ],
}
writeFileSync(join(dir, "pr8.pr.json"), JSON.stringify(kinds))
const kindsHtml = buildPR("---\ntemplate: pr\ndata: pr8.pr.json\n---\n\n# Kinds\n", { sourcePath: join(dir, "pr8.md"), out: join(dir, "pr8.html"), source: "pr8.md", drawer: false } as any)

describe("the changed-file panel says what happened to each file", () => {
  const row = (t: any, p: string) => t.$(`#side [data-open="file:${p}"]`)

  test("C1 each row carries its kind as a letter and as a word, readable without colour", () => {
    const t = open("split", kindsHtml)
    const marks = t.$$("#side .file.changed").map((b) => { const s = b.querySelector(".st"); return [b.dataset.open.slice(5), s.textContent, s.getAttribute("aria-label"), s.getAttribute("title")] })
    expect(marks).toEqual([
      ["lib/moved.rs", "V", "moved", "moved"],
      ["old/gone.rs", "D", "deleted", "deleted"],
      ["src/net/peer.rs", "M", "modified", "modified"],
      ["src/name_new.rs", "R", "renamed", "renamed"],
      ["src/relay.rs", "A", "added", "added"],
    ])
  })

  test("C2 a renamed or moved row shows where it came from, on the row and in its title", () => {
    const t = open("split", kindsHtml)
    expect(row(t, "src/name_new.rs").querySelector(".from").textContent).toBe("from name_old.rs")
    expect(row(t, "src/name_new.rs").title).toContain("src/name_old.rs")
    expect(row(t, "lib/moved.rs").querySelector(".from").textContent).toBe("from src/")
    expect(row(t, "lib/moved.rs").title).toContain("src/moved.rs")
    expect(row(t, "src/relay.rs").querySelector(".from")).toBeNull()
  })

  test("C3 the panel head counts each kind, and a count filters the tree until clicked again", () => {
    const t = open("split", kindsHtml)
    expect(t.$$("#side .kinds [data-kind]").map((b) => b.textContent)).toEqual(["1 added", "1 modified", "1 deleted", "1 renamed", "1 moved"])
    t.$('#side .kinds [data-kind="deleted"]').click()
    expect(t.$$("#side [data-open]").map((b) => b.dataset.open)).toEqual(["file:old/gone.rs"])
    expect(t.$('#side .kinds [data-kind="deleted"]').getAttribute("aria-pressed")).toBe("true")
    t.$('#side .kinds [data-kind="deleted"]').click()
    expect(t.$$("#side [data-open]").length).toBe(5)
    expect(t.$('#side .kinds [data-kind="deleted"]').getAttribute("aria-pressed")).toBe("false")
  })

  test("C5 a file's tab carries the same marker as its row, letter and word", () => {
    const t = open("split", kindsHtml)
    t.openFile("lib/moved.rs")
    const s = t.$('#tabs [data-tab="file:lib/moved.rs"] .st')
    expect([s.textContent, s.getAttribute("aria-label")]).toEqual(["V", "moved"])
  })

  test("C5 a file's tab names its kind and where it came from, as its row does", () => {
    const t = open("split", kindsHtml)
    t.openFile("src/name_new.rs")
    expect(t.$('#tabs [data-tab="file:src/name_new.rs"]').title).toBe("src/name_new.rs · renamed from src/name_old.rs")
    t.openFile("src/relay.rs")
    expect(t.$('#tabs [data-tab="file:src/relay.rs"]').title).toBe("src/relay.rs · added")
  })

  // the page's own tokens, light and dark, with the old-path colour and the selected row's highlight
  // mixed as the CSS mixes them (srgb), so the ratio is the one the reader gets on a selected row
  test("C7 the old path holds 4.5:1 on a selected or hovered row, in light and in dark", () => {
    const hex = (x: string) => { x = x.replace("#", ""); if (x.length === 3) x = [...x].map((c) => c + c).join(""); return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) }
    const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v * t + b[i] * (1 - t))
    const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
    const vars = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})/g)].map((m) => [m[1], hex(m[2])]))
    const light = vars(kindsHtml.match(/:root\s*\{([^}]*)\}/)![1])
    const dark = vars(kindsHtml.match(/prefers-color-scheme:\s*dark[^{]*\{[^{]*\{([^}]*)\}/)![1])
    const rule = kindsHtml.match(/\.tree \.file \.from \{[^}]*color: color-mix\(in srgb, var\(--dim\) (\d+)%, var\(--ink\)\)/)
    expect(rule).toBeTruthy()
    const dimShare = Number(rule![1]) / 100
    for (const T of [light, dark]) {
      const side = mix(T.panel, T.bg, 0.6), hl = mix(T.accent, side, 0.22), from = mix(T.dim, T.ink, dimShare)
      expect(ratio(from, hl)).toBeGreaterThanOrEqual(4.5)
      expect(ratio(from, side)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test("a renamed file the forge gave no old path for still lists, with no from line", () => {
    const bare = { ...kinds, number: 9, files: [...kinds.files, { path: "src/bare.rs", status: "renamed", additions: 0, deletions: 0, old: ["x"], new: ["x"], rows: [["c", 1, 1]] }] }
    writeFileSync(join(dir, "pr9.pr.json"), JSON.stringify(bare))
    const page = buildPR("---\ntemplate: pr\ndata: pr9.pr.json\n---\n\n# Bare\n", { sourcePath: join(dir, "pr9.md"), out: join(dir, "pr9.html"), source: "pr9.md", drawer: false } as any)
    const t = open("split", page)
    expect(row(t, "src/bare.rs")).toBeTruthy()
    expect(row(t, "src/bare.rs").querySelector(".from")).toBeNull()
  })

  test("] and [ walk only the files the kind filter shows", () => {
    const t = open("split", kindsHtml)
    t.$('#side .kinds [data-kind="renamed"]').click()
    t.w.document.body.dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "]", bubbles: true, cancelable: true }))
    expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/name_new.rs")
    t.w.document.body.dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "]", bubbles: true, cancelable: true }))
    expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/name_new.rs")
  })

  test("only the changed-files head wraps for its counts; other panel heads keep one line", () => {
    expect(kindsHtml).toMatch(/\.sec-h\.files \{[^}]*flex-wrap: wrap/)
    expect(kindsHtml).not.toMatch(/(^|\n)\.sec-h \{ flex-wrap: wrap \}/)
    const t = open("split", kindsHtml)
    expect(t.$("#side .sec-h").classList.contains("files")).toBe(true)
  })

  test("C4 a deleted row is struck through and dimmed", () => {
    const t = open("split", kindsHtml)
    expect(row(t, "old/gone.rs").classList.contains("deleted")).toBe(true)
    expect(row(t, "src/relay.rs").classList.contains("deleted")).toBe(false)
    expect(kindsHtml).toMatch(/\.file\.deleted \.fn \{[^}]*line-through[^}]*\}/)
    expect(kindsHtml).toMatch(/\.file\.deleted \.fn[^{]*\{[^}]*opacity/)
  })
})

describe("the Repo side view's tree", () => {
  const repo = (t: any) => t.$('[data-view="repo"]').click()
  const hidden = (el: any) => !!el.closest("ul[hidden]")
  const visibleDirs = (t: any) => t.$$("#side .dir").filter((d: any) => !hidden(d))

  test("opens flat: every folder is collapsed and only the depth-0 rows are visible", () => {
    const t = open()
    repo(t)
    expect(t.$$("#side .dir").length).toBeGreaterThan(0)
    for (const d of t.$$("#side .dir")) expect(d.classList.contains("shut")).toBe(true)
    expect(visibleDirs(t).map((d: any) => d.dataset.dir)).toEqual(["src"])
    const rows = t.$$("#side [data-open]").filter((b: any) => !hidden(b))
    expect(rows.map((b: any) => b.dataset.open)).toEqual(["repo:README.md"])
    for (const r of [...rows, ...visibleDirs(t)]) expect(r.style.getPropertyValue("--depth")).toBe("0")
  })

  test("the header carries a Collapse all button, and it shuts every folder the reader opened", () => {
    const t = open()
    repo(t)
    const b = t.$("#side .sec-h button.collapse-all")
    expect(b.getAttribute("title")).toBe("Collapse all")
    expect(b.getAttribute("aria-label")).toBe("Collapse all")
    t.$('#side [data-dir="src"]').click()
    t.$('#side [data-dir="src/net"]').click()
    expect(t.$$("#side .dir").filter((d: any) => !d.classList.contains("shut")).length).toBe(2)
    t.$("#side .sec-h button.collapse-all").click()
    expect(t.$$("#side .dir").every((d: any) => d.classList.contains("shut"))).toBe(true)
  })

  test("a folder the reader opened stays open across a redraw", () => {
    const t = open()
    repo(t)
    t.$('#side [data-dir="src"]').click()
    t.$('[data-view="files"]').click()
    repo(t)
    expect(t.$('#side [data-dir="src"]').classList.contains("shut")).toBe(false)
    expect(t.$('#side [data-dir="src/net"]').classList.contains("shut")).toBe(true)
  })

  test("opening a nested repo file reveals its ancestors", () => {
    const t = open()
    repo(t)
    expect(t.$('#side [data-dir="src/net"]').classList.contains("shut")).toBe(true)
    // a crumb, a finding link or go-to-definition reaches a file through its tab
    t.$('[data-view="files"]').click()
    t.openFile("src/net/peer.rs")
    repo(t)
    expect(t.$('#side [data-dir="src"]').classList.contains("shut")).toBe(false)
    expect(t.$('#side [data-dir="src/net"]').classList.contains("shut")).toBe(false)
    expect(hidden(t.$('#side [data-open="file:src/net/peer.rs"]'))).toBe(false)
  })

  describe("on a repo of more than 1500 files", () => {
    // 1600 paths under a/, then zz/last.txt: alphabetically the 1601st, past the old 1500 cap
    const big = { ...data, number: 9, tree: [...Array.from({ length: 1600 }, (_, i) => `a/f${String(i).padStart(4, "0")}.txt`), "zz/last.txt"] }
    writeFileSync(join(dir, "pr9.pr.json"), JSON.stringify(big))
    const bigHtml = buildPR(src.replace("pr7.pr.json", "pr9.pr.json"), { sourcePath: join(dir, "pr9.md"), out: join(dir, "pr9.html"), source: "pr9.md", drawer: false } as any)
    const topDirs = (t: any) => visibleDirs(t).map((d: any) => d.dataset.dir)
    const filter = (t: any, v: string) => { const i = t.$("#repoFilter"); i.value = v; i.dispatchEvent(new t.w.Event("input", { bubbles: true })) }

    test("with no filter every folder is reachable, including one sorting after the 1500th path", () => {
      const t = open("split", bigHtml)
      repo(t)
      expect(topDirs(t)).toEqual(["a", "zz"])
      expect(t.$$("#side [data-open]").length).toBe(1601)
      expect(t.$("#side .empty")).toBeNull()
    })

    test("the cap and its narrow-the-filter message apply only while a filter matches more than 1500", () => {
      const t = open("split", bigHtml)
      repo(t)
      filter(t, "/f")
      expect(t.$$("#side [data-open]").length).toBe(1500)
      expect(t.$("#side .empty").textContent).toContain("100 more")
      filter(t, "last")
      expect(t.$$("#side [data-open]").length).toBe(1)
      expect(t.$("#side .empty")).toBeNull()
    })
  })
})

// A part dragged into the drawer's chat names a PR line `board#path:line` and a file header `board#path`
// (shared/chatref.js): the router reads a changed file's bare path as it reads #f=, so that link lands too.
describe("the bare #path:line and #path of a changed file", () => {
  function at(hash: string) {
    const w = new Window({ url: `http://localhost/pr7.html?ephemeral${hash}`, width: 1400, height: 900 }) as any
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    w.document.write(html)
    const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
    for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
    return { w, $: (s: string) => w.document.querySelector(s) }
  }
  test("#path:line opens the file on that line, and the address becomes its #f= form", () => {
    const t = at("#src/relay.rs:3")
    expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/relay.rs")
    expect(t.w.location.hash).toBe("#f=src%2Frelay.rs:3")
  })
  test("#path opens the file, an encoded path too", () => {
    expect(at("#src/net/peer.rs").$("#tabs .tab.on").dataset.tab).toBe("file:src/net/peer.rs")
    expect(at("#src%2Fnet%2Fpeer.rs:2").$("#tabs .tab.on").dataset.tab).toBe("file:src/net/peer.rs")
  })
  test("a link followed in the page moves to the file, as #f= does", () => {
    const t = at("")
    t.w.location.hash = "#src/net/peer.rs:2"
    t.w.dispatchEvent(new t.w.Event("hashchange"))
    expect(t.$("#tabs .tab.on").dataset.tab).toBe("file:src/net/peer.rs")
  })
  test("a bare hash that is no changed file is left alone", () => {
    const t = at("#nowhere.rs:4")
    expect(String(t.$("#tabs .tab.on")?.dataset.tab)).not.toMatch(/nowhere/)
    expect(t.$('#tabs [data-tab*="nowhere"]')).toBeNull()
  })
})
