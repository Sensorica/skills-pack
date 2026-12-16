// The Source / Preview tabs of a board-reply box: the same toggle a fenced markdown block carries (shared/mdpreview.js), over the
// box itself. Source is the box as it always was; Preview is its current text drawn by the board's own markdown renderer, bundled
// for the page (shared/mdclient.ts, render/MdClient.ts), read-only, with the allowlist of render/MarkdownPreview.ts.
import { PLACE_JS } from "./shared/place.ts"
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"

const SRC = (n: number) => `# Facts\n\n## The thread\n\n\`\`\`board-stickies\n- title: A fact\n  kind: fact\n\`\`\`\n\n${["Ada on #9", "Grace on !42"].slice(0, n).map((t, i) => `## Reply ${i + 1}\n\n\`\`\`board-reply\nto: "${t}"\nlang: English\n\`\`\`\n`).join("\n")}`
const dir = mkdtempSync(join(tmpdir(), "rpreview-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const build = (n = 1, extra: object = {}) => buildBoard(parseBoard(SRC(n)), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true, ...extra })

const KEY = "brainstorm:f.html:v1"
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "CustomEvent", "navigator"]
/** The page as a browser runs it: the preview bundle, the toggle script, then the board's runtime. */
function open(html: string, stored: string | null = null) {
  const w = new Window({ url: "http://localhost/f.html" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  if (stored) w.localStorage.setItem(KEY, stored)
  w.BRAINSTORM_KEY = "brainstorm:f.html"
  const run = (code: string) => new Function(...GLOBALS, code)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  const client = html.match(/<script id="mdclient">\n([\s\S]*?)\n<\/script>/)?.[1]
  const toggle = [...html.matchAll(/<script>\n([\s\S]*?)\n<\/script>/g)].map((m) => m[1]!).find((c) => c.includes("mdb-bar"))
  if (client) run(client)
  if (toggle) run(toggle)
  run(PLACE_JS + "\n" + html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!)
  return w
}
const type = (w: any, text: string, k = 1) => {
  const ta = w.document.querySelector(`.reply[data-r="${k}"] .reply-box`)
  ta.value = text
  ta.dispatchEvent(new w.Event("input"))
  return ta
}
const tab = (w: any, name: "src" | "prev", k = 1) => w.document.getElementById(`rp${k}-tab-${name}`)
const click = (w: any, el: any) => el.dispatchEvent(new w.Event("click", { bubbles: true }))
const key = (w: any, el: any, k: string) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }))
const preview = (w: any, k = 1) => w.document.getElementById(`rp${k}-prev`)

for (const [name, html] of Object.entries({ "drawer on (the default)": build(), "--no-drawer": build(1, { drawer: false }), "a public page": build(1, { public: true }) })) {
  describe(`the reply box's Source / Preview tabs, ${name}`, () => {
    test("every reply box carries a tablist of two tabs, Source selected, with a tabpanel each, the preview hidden", () => {
      expect(html).toContain('role="tablist" aria-label="View of your reply"')
      const w = open(html)
      const bar = w.document.querySelector(".reply .mdb-bar")
      expect(bar.hasAttribute("hidden")).toBe(false)
      expect([...bar.querySelectorAll('[role="tab"]')].map((t: any) => t.textContent)).toEqual(["Source", "Preview"])
      expect(tab(w, "src").getAttribute("aria-selected")).toBe("true")
      expect(tab(w, "prev").getAttribute("aria-selected")).toBe("false")
      expect(tab(w, "src").getAttribute("aria-controls")).toBe("rp1-src")
      expect(tab(w, "prev").getAttribute("aria-controls")).toBe("rp1-prev")
      expect(w.document.getElementById("rp1-src").hidden).toBe(false)
      expect(preview(w).hidden).toBe(true)
      expect(w.document.getElementById("rp1-src").querySelector(".reply-box")).not.toBeNull()
    })
    test("Preview shows what is in the box now: headings, emphasis and links drawn, links clickable, nothing editable", () => {
      const w = open(html)
      type(w, "## Hello\n\nThe **fix** is in, see https://example.com/a and [the PR](https://github.com/o/r/pull/9).\n\n- one\n- [ ] two")
      click(w, tab(w, "prev"))
      expect(preview(w).hidden).toBe(false)
      expect(w.document.getElementById("rp1-src").hidden).toBe(true)
      expect(tab(w, "prev").getAttribute("aria-selected")).toBe("true")
      const p = preview(w)
      expect(p.querySelector("h2").textContent).toBe("Hello")
      expect(p.querySelector("strong").textContent).toBe("fix")
      const hrefs = [...p.querySelectorAll("a")].map((a: any) => [a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")])
      expect(hrefs).toEqual([["https://example.com/a", "_blank", "noopener noreferrer"], ["https://github.com/o/r/pull/9", "_blank", "noopener noreferrer"]])
      expect(p.querySelector("li.task input[type=checkbox]").hasAttribute("disabled")).toBe(true)
      expect(p.querySelector("textarea, [contenteditable]")).toBeNull()
    })
    test("the preview follows the text: typed again in Source, Preview shows the new text", () => {
      const w = open(html)
      type(w, "first **draft**")
      click(w, tab(w, "prev"))
      expect(preview(w).innerHTML).toContain("<strong>draft</strong>")
      click(w, tab(w, "src"))
      type(w, "second *version*")
      click(w, tab(w, "prev"))
      expect(preview(w).innerHTML).toContain("<em>version</em>")
      expect(preview(w).innerHTML).not.toContain("draft")
    })
    test("an empty box previews as nothing, and Source gets the box back untouched", () => {
      const w = open(html)
      click(w, tab(w, "prev"))
      expect(preview(w).textContent.trim()).toBe("")
      click(w, tab(w, "src"))
      expect(w.document.getElementById("rp1-src").hidden).toBe(false)
      expect(preview(w).hidden).toBe(true)
      expect(preview(w).innerHTML).toBe("")
    })
    test("Source is the box as it was: the text, the count and the export are untouched by looking at Preview", () => {
      const w = open(html)
      const text = "Hi Ada,\n\nThe fix  is in.\n"
      type(w, text)
      click(w, tab(w, "prev"))
      click(w, tab(w, "src"))
      expect(w.document.querySelector(".reply-box").value).toBe(text)
      expect(w.document.querySelector('.reply-stub[data-r="1"] .reply-count').textContent).toBe("6 words")
      expect(w.brainstormAnswers()).toContain("### My reply to Ada on #9\n\nHi Ada,\n\nThe fix  is in.\n")
      expect(JSON.parse(w.localStorage.getItem(KEY)).reply["1"]).toBe(text)
    })
    test("switching back to Source puts the caret where it was", () => {
      const w = open(html)
      const ta = type(w, "Hello world")
      ta.focus()
      ta.setSelectionRange(5, 5)
      ta.dispatchEvent(new w.FocusEvent("focusout", { bubbles: true }))
      click(w, tab(w, "prev"))
      click(w, tab(w, "src"))
      expect([ta.selectionStart, ta.selectionEnd]).toEqual([5, 5])
    })
    test("the tabs answer the keys of a tablist: arrows and the Home and End keys move and select, only the selected tab is in the Tab order", () => {
      const w = open(html)
      expect(tab(w, "src").tabIndex).toBe(0)
      expect(tab(w, "prev").tabIndex).toBe(-1)
      key(w, tab(w, "src"), "ArrowRight")
      expect(tab(w, "prev").getAttribute("aria-selected")).toBe("true")
      expect(tab(w, "prev").tabIndex).toBe(0)
      expect(preview(w).hidden).toBe(false)
      key(w, tab(w, "prev"), "Home")
      expect(tab(w, "src").getAttribute("aria-selected")).toBe("true")
      key(w, tab(w, "src"), "End")
      expect(tab(w, "prev").getAttribute("aria-selected")).toBe("true")
      key(w, tab(w, "prev"), "ArrowLeft")
      expect(tab(w, "src").getAttribute("aria-selected")).toBe("true")
    })
    test("the tabs are 44px tall, carry a focus ring, and the preview is a focusable panel", () => {
      expect(html).toMatch(/\.mdb-tab\{min-height:2\.75rem;/)
      expect(html).toContain(".mdb-tab:focus-visible{outline:3px solid var(--accent)")
      expect(open(html).document.getElementById("rp1-prev").getAttribute("tabindex")).toBe("0")
    })
    test("the allowlist holds: a script, a handler and a style typed in the reply stay text and reach no element", () => {
      const w = open(html)
      type(w, '<script>window.__x=1</script>\n\n<img src=x onerror="window.__x=2">\n\n<b style="color:red" onclick="window.__x=3">bold</b> <a href="javascript:window.__x=4">j</a> <a href="https://ok.example/p" onclick="window.__x=5">k</a>\n\n[m](javascript:alert(1))')
      click(w, tab(w, "prev"))
      const p = preview(w)
      expect(p.querySelector("script, img, style, iframe")).toBeNull()
      for (const el of p.querySelectorAll("*")) for (const a of el.getAttributeNames()) expect(/^on/i.test(a) || a === "style").toBe(false)
      expect(p.textContent).toContain("<script>window.__x=1</script>")
      expect(p.textContent).toContain('onerror="window.__x=2"')
      expect(p.textContent).toContain('<b style="color:red" onclick="window.__x=3">')
      expect(p.querySelector("a[href^=javascript]")).toBeNull()
      expect(w.__x).toBeUndefined()
      // a plain allowlisted tag still draws, a link only with an http(s) href and nothing else on it
      expect(p.querySelector('a[href="https://ok.example/p"]')).toBeNull()
    })
    test("a Send's export, the draft and the board's own state do not know about the preview", () => {
      const w = open(html)
      type(w, "Hi **Ada**")
      click(w, tab(w, "prev"))
      expect(w.brainstormAnswers()).toContain("### My reply to Ada on #9\n\nHi **Ada**")
      expect(Object.keys(JSON.parse(w.localStorage.getItem(KEY)))).not.toContain("preview")
    })
  })
}

describe("several replies", () => {
  const html = build(2)
  test("each box has its own tabs and its own preview", () => {
    const w = open(html)
    type(w, "one **a**", 1)
    type(w, "two **b**", 2)
    click(w, w.document.querySelector('.reply-tab[data-rt="2"]'))
    click(w, tab(w, "prev", 2))
    expect(preview(w, 2).innerHTML).toContain("<strong>b</strong>")
    expect(preview(w, 1).hidden).toBe(true)
    click(w, w.document.querySelector('.reply-tab[data-rt="1"]'))
    expect(tab(w, "src", 1).getAttribute("aria-selected")).toBe("true")
    expect(w.document.getElementById("rp1-src").hidden).toBe(false)
  })
})

describe("a page the scripts do not run on", () => {
  test("keeps the bare box: the bar stays hidden, so no tab is a dead button", () => {
    const html = build()
    const bare = new Window({ url: "http://localhost/f.html" }) as any
    bare.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    expect(bare.document.querySelector(".reply .mdb-bar").hasAttribute("hidden")).toBe(true)
    expect(bare.document.getElementById("rp1-prev").hasAttribute("hidden")).toBe(true)
  })
  test("the toggle script ships once, the client bundle once on every board (its comment box reads markdown too), the toggle bar only with a reply", () => {
    const html = build()
    expect(html.match(/<script id="mdclient">/g)?.length).toBe(1)
    const plain = buildBoard(parseBoard("# Plain\n\n## One\n\n```board-stickies\n- title: A fact\n  kind: fact\n```\n"), { out: join(dir, "p.html"), source: "p.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(plain.match(/<script id="mdclient">/g)?.length).toBe(1)
    expect(plain).not.toContain("mdb-bar")
  })
  test("the preview bundle has no network, no storage and no way to run what it draws", () => {
    const client = build().match(/<script id="mdclient">\n([\s\S]*?)\n<\/script>/)![1]!
    for (const bad of ["fetch(", "XMLHttpRequest", "localStorage", "eval(", "new Function", "document.write", "node:fs"]) expect(client).not.toContain(bad)
  })
})
