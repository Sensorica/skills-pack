import { PLACE_JS } from "./shared/place.ts"
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard, STICKY_KINDS } from "./Board.ts"
import { exportState } from "./Live.ts"
import { readFileSync } from "node:fs"

const SRC = "# T\n\n## Z\n\n```board-stickies\n- title: Authored\n  kind: fact\n```\n"

describe("the kind of a sticky the reader adds", () => {
  const dir = mkdtempSync(join(tmpdir(), "stickykind-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const html = buildBoard(parseBoard(SRC), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const KEY = "brainstorm:x.html:v1"
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]

  function open(stored: string | null) {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (stored) w.localStorage.setItem(KEY, stored)
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    const mine = () => [...w.document.querySelectorAll('.stickies[data-block="b1"] .sticky.mine')] as any[]
    return { w, mine }
  }

  test("an added sticky offers exactly the kinds the compiler accepts, and starts as an idea", () => {
    const { w, mine } = open(null)
    w.document.querySelector(".sticky.add").click()
    const n = mine()[0]
    expect([...n.querySelectorAll(".kinds .kd")].map((b: any) => b.dataset.kind).sort()).toEqual([...STICKY_KINDS].sort())
    expect(n.classList.contains("k-idea")).toBe(true)
  })

  test("picking a kind recolours the sticky, is stored with it and survives a reload", () => {
    const { w, mine } = open(null)
    w.document.querySelector(".sticky.add").click()
    const n = mine()[0]
    n.querySelector(".txt").innerHTML = "watch this"
    n.querySelector(".txt").dispatchEvent(new w.Event("input"))
    n.querySelector('.kd[data-kind="risk"]').click()
    expect(n.classList.contains("k-risk")).toBe(true)
    expect(n.classList.contains("k-idea")).toBe(false)
    expect(JSON.parse(w.localStorage.getItem(KEY)).added.b1[0].kind).toBe("risk")
    const again = open(w.localStorage.getItem(KEY))
    expect(again.mine()[0].classList.contains("k-risk")).toBe(true)
  })

  test("copy my answers and the server copy both carry the chosen kind", () => {
    const { w, mine } = open(null)
    w.document.querySelector(".sticky.add").click()
    const n = mine()[0]
    n.querySelector(".txt").innerHTML = "watch this"
    n.querySelector(".txt").dispatchEvent(new w.Event("input"))
    n.querySelector('.kd[data-kind="gotcha"]').click()
    expect(w.brainstormAnswers()).toContain("- (gotcha) watch this")
    const state = JSON.parse(w.localStorage.getItem(KEY))
    expect(exportState(html, { at: "now", state } as any)).toContain("- (gotcha) watch this")
  })

  test("a kind outside the accepted set falls back to idea", () => {
    const { mine } = open(JSON.stringify({ added: { b1: [{ id: "b1-a", html: "x", kind: "pink" }] } }))
    expect(mine()[0].classList.contains("k-idea")).toBe(true)
  })

  test("the server export ignores a kind outside the accepted set, so a stale or edited state cannot print one", () => {
    const state = { added: { b1: [{ id: "b1-a", md: "hello", kind: "bogus" }, { id: "b1-b", md: "no kind" }, { id: "b1-c", md: "real", kind: "risk" }] } }
    const out = exportState(html, { at: "now", state } as any)
    expect(out).toContain("- hello")
    expect(out).not.toContain("(bogus)")
    expect(out).toContain("- no kind")
    expect(out).toContain("- (risk) real")
  })

  test("the runtime's list of kinds is the compiler's list", () => {
    const js = readFileSync(join(import.meta.dir, "BoardRuntime.js"), "utf8")
    const m = /var KINDS = (\[[^\]]*\])/.exec(js)
    expect(m).not.toBeNull()
    expect((JSON.parse(m![1]!) as string[]).sort()).toEqual([...STICKY_KINDS].sort())
  })

  test("the resting add tile keeps its text at full opacity, so it meets AA wherever --dim does", () => {
    const css = readFileSync(join(import.meta.dir, "Board.css"), "utf8")
    const rule = /(?:^|\n)\.sticky\.add\{([^}]*)\}/.exec(css)![1]!
    expect(rule).toContain("color:var(--dim)")
    expect(/opacity:\s*(?!1\b)[0-9.]+/.test(rule)).toBe(false)
  })
})
