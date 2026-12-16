// A facts board with several replies: the drawer shows one tab per reply box, named after whom it answers, and the box
// of the tab in front takes the drawer's whole height. A board with a single reply keeps the drawer as it was.
import { PLACE_JS } from "./shared/place.ts"
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"

const reply = (to: string) => `\`\`\`board-reply\nto: "${to}"\nlang: English\n\`\`\`\n`
const SRC = (n: number) => `# Facts\n\n## The thread\n\n\`\`\`board-stickies\n- title: A fact\n  kind: fact\n\`\`\`\n\n${["Ada on #9", "Grace on !42", "Alan"].slice(0, n).map((t, i) => `## Reply ${i + 1}\n\n${reply(t)}`).join("\n")}`
const dir = mkdtempSync(join(tmpdir(), "rtabs-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
// the reply panel and its tabs render the same with the live drawer on and off (Board.replydrawer.test.ts, demo#561)
const build = (n: number) => buildBoard(parseBoard(SRC(n)), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true, drawer: false })

const KEY = "brainstorm:f.html:v1"
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
function open(html: string, stored: string | null = null) {
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const w = new Window({ url: "http://localhost/f.html" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  if (stored) w.localStorage.setItem(KEY, stored)
  w.BRAINSTORM_KEY = "brainstorm:f.html"
  new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  return w
}
const shown = (w: any) => [...w.document.querySelectorAll("#replyDrawer .reply")].filter((r: any) => !r.hidden).map((r: any) => r.dataset.r)

describe("one reply", () => {
  test("keeps the drawer as it was: no tabs, its box shown", () => {
    const html = build(1)
    expect(html).not.toContain('class="reply-tabs"')
    expect(shown(open(html))).toEqual(["1"])
  })
})

describe("several replies", () => {
  const html = build(3)
  test("the drawer carries one tab per box, named after whom it answers", () => {
    const tabs = [...html.matchAll(/<button type="button" role="tab" class="reply-tab[^"]*" data-rt="(\d)"[^>]*>([^<]+)<\/button>/g)].map((m) => [m[1], m[2]])
    expect(tabs).toEqual([["1", "Ada on #9"], ["2", "Grace on !42"], ["3", "Alan"]])
  })
  test("one box is shown at a time, the first by default; a tab brings its box forward and is remembered", () => {
    const w = open(html)
    expect(shown(w)).toEqual(["1"])
    w.document.querySelector('.reply-tab[data-rt="2"]').dispatchEvent(new w.Event("click"))
    expect(shown(w)).toEqual(["2"])
    expect(w.document.querySelector('.reply-tab[data-rt="2"]').getAttribute("aria-selected")).toBe("true")
    const again = open(html, w.localStorage.getItem(KEY))
    expect(shown(again)).toEqual(["2"])
  })
  test("opening the board saves nothing: the state, its time included, moves only when the reader picks a tab", () => {
    const stored = JSON.stringify({ reply: { "1": "kept" }, savedAt: "2026-11-09T22:00:00.000Z" })
    const w = open(html, stored)
    expect(shown(w)).toEqual(["1"])
    expect(w.localStorage.getItem(KEY)).toBe(stored)
    w.document.querySelector('.reply-tab[data-rt="2"]').dispatchEvent(new w.Event("click"))
    expect(JSON.parse(w.localStorage.getItem(KEY)).replyTab).toBe("2")
  })
  test("what is typed in each box keeps its count and leaves in the export under its own addressee", () => {
    const w = open(html)
    w.document.querySelector('.reply-tab[data-rt="3"]').dispatchEvent(new w.Event("click"))
    const ta = w.document.querySelector('.reply[data-r="3"] .reply-box')
    ta.value = "Bonjour Alan, voici le README."
    ta.dispatchEvent(new w.Event("input"))
    expect(w.document.querySelector('.reply[data-r="3"] .reply-count').textContent).toBe("5 words")
    expect(w.brainstormAnswers()).toContain("### My reply to Alan\n\nBonjour Alan, voici le README.")
  })
  test("a zone's stub opens the drawer on its own box", () => {
    const w = open(html)
    w.document.querySelector('.reply-stub[data-r="2"] .reply-open').dispatchEvent(new w.Event("click"))
    expect(w.document.body.classList.contains("drawer-open")).toBe(true)
    expect(shown(w)).toEqual(["2"])
  })
  test("a correction (Live.ts correct --box) brings its box forward", () => {
    const w = open(html)
    const ta = w.document.querySelector('.reply[data-r="2"] .reply-box')
    ta.value = "teh text"; ta.dispatchEvent(new w.Event("input"))
    w.document.querySelector('.reply-tab[data-rt="1"]').dispatchEvent(new w.Event("click"))
    expect(w.brainstormReplySet(2, "the text", "teh text", "2999-01-01T00:00:00.000Z")).toBe(true)
    expect(shown(w)).toEqual(["2"])
  })
})
