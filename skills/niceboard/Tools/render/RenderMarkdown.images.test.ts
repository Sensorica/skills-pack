/**
 * Markdown images: ![alt](src) is an image on the page, opens in the shared zoom viewer like a diagram, works inside a table
 * cell, and accepts only what a decision card's `image` accepts: https, or a relative path that stays inside the board's folder.
 * Everything else is refused where it stands, visibly, and never reaches an attribute.
 *
 * pm#143: the alpha 3 design-system board has 37 screenshots, and the renderer turned each one into « ! » plus a
 * link, so the board needed a post-compile patch.
 */
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { inline, page, render } from "./RenderMarkdown.ts"
import { linkContext, relativePictureWarning, relinkSource } from "../Board.ts"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./DiagramViewer.ts"

describe("an image is an image", () => {
  test("a relative path becomes a zoomable img with its alt text", () => {
    const h = inline("![The home screen](alpha3-ds/home.jpg)")
    expect(h).toContain('<img src="alpha3-ds/home.jpg" alt="The home screen"')
    expect(h).toContain("md-img")
    expect(h).toContain("data-zoom")
    expect(h).toContain("data-zoom-html")
    expect(h).not.toContain("<a ")
    expect(h).not.toMatch(/^!/)
  })

  test("an https path is accepted", () => {
    expect(inline("![x](https://example.test/a/b.png)")).toContain('src="https://example.test/a/b.png"')
  })

  test("a path with a folder, a dot and a dash is relative and inside", () => {
    for (const src of ["a.png", "shots/a-b_c.jpg", "./shots/a.png", "a/b/../c.png", "shots/%C3%A9.png"]) {
      expect(inline(`![x](${src})`), src).toContain("<img ")
    }
  })

  test("an image inside a link keeps the link: the click follows it", () => {
    const h = inline("[![x](s.png)](https://example.test/page)")
    expect(h).toContain('<a href="https://example.test/page"><span class="md-img"')
  })

  test("a plain link, a bang in prose and an unclosed bracket are not images", () => {
    expect(inline("Wow! [lien](x.md)")).toBe('Wow! <a href="x.md">lien</a>')
    expect(inline("![pas fini(x.png)")).not.toContain("<img")
    expect(inline("[lien](x.md)")).toBe('<a href="x.md">lien</a>')
  })

  test("an image in a code span stays code", () => {
    expect(inline("`![x](a.png)`")).toBe("<code>![x](a.png)</code>")
  })
})

describe("what is refused is refused where it stands, and never reaches an attribute", () => {
  const REFUSED = [
    "javascript:alert(1)", "JavaScript:alert(1)", "data:image/png;base64,AAAA", "file:///etc/passwd", "http://example.test/a.png",
    "ftp://example.test/a.png", "//evil.test/a.png", "/abs/a.png", "../a.png", "a/../../a.png", "shots\\a.png", "C:\\a.png", "..\\a.png",
    "mailto:someone", "vbscript:x", "blob:https://example.test/x",
  ]
  test.each(REFUSED)("%s", (src) => {
    const h = inline(`![Screen](${src})`)
    expect(h).not.toContain("<img")
    expect(h).toContain("md-img-refused")
    expect(h).toContain("Screen") // the alt text is still on the page, so the board shows what was asked for
    expect(h).not.toContain(`src="${src}"`)
  })

  test("the alt text is escaped, and a quote in the path cannot start an attribute", () => {
    expect(inline("![<b>x</b>](a.png)")).toContain('alt="&lt;b&gt;x&lt;/b&gt;"')
    const h = inline('![a](x.png"onerror="alert(1))')
    expect(h).not.toMatch(/\sonerror=/)
    expect(h).not.toContain('"onerror=')
  })
})

describe("on a page", () => {
  const MD = ["| Screen | Shot |", "|---|---|", "| Home | ![Home](alpha3-ds/home.jpg) |", "| Inbox | ![Inbox](alpha3-ds/inbox.jpg) |", "| Thread | ![Thread](alpha3-ds/thread.jpg) |", "", "Un paragraphe ![solo](solo.png) et la suite."].join("\n")

  test("an image works inside a table cell, one img per cell, and the page carries the viewer", () => {
    const body = render(MD, { mermaid: false })
    const cells = [...body.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) => m[1]!)
    expect(cells.filter((c) => c.includes("<img ")).length).toBe(3)
    expect([...body.matchAll(/<img /g)].length).toBe(4)
    const html = page(body, "t", "t.md")
    expect(html).toContain('id="dv"')
    expect(html).toContain("dv-stage")
    expect(html).toContain(".md-img") // the page styles it
  })

  test("a page with an image and no diagram still ships the viewer; a page without either does not", () => {
    expect(page(render("![a](a.png)", { mermaid: false }), "t", "t.md")).toContain("dv-stage")
    expect(page(render("rien", { mermaid: false }), "t", "t.md")).not.toContain("dv-stage")
  })
})

describe("the viewer opens an image", () => {
  function viewerPage() {
    const w = new Window({ url: "http://127.0.0.1/b.html", width: 1200, height: 800 }) as any
    w.document.write(`<html><head><style>${VIEWER_CSS}</style></head><body><p>${inline("![The home screen](alpha3-ds/home.jpg)")}</p>${viewerHtml()}</body></html>`)
    w.Element.prototype.getBoundingClientRect = function () { return { width: 300, height: 200, left: 0, top: 0, right: 300, bottom: 200, x: 0, y: 0 } }
    const stage = w.document.querySelector(".dv-stage")
    Object.defineProperty(stage, "clientWidth", { value: 1200 }); Object.defineProperty(stage, "clientHeight", { value: 800 })
    const img = w.document.querySelector(".md-img img")
    Object.defineProperty(img, "naturalWidth", { value: 1440 }); Object.defineProperty(img, "naturalHeight", { value: 900 })
    new Function("window", "document", "CustomEvent", VIEWER_SCRIPT)(w, w.document, w.CustomEvent)
    return { w, dv: w.document.getElementById("dv"), fig: w.document.querySelector("[data-zoom]") }
  }

  test("a click opens the picture at its own size, with its alt text as the caption", () => {
    const p = viewerPage()
    p.fig.click()
    expect(p.dv.classList.contains("on")).toBe(true)
    const shown = p.dv.querySelector(".dv-cam img")
    expect(shown).not.toBeNull()
    expect(shown.getAttribute("src")).toBe("alpha3-ds/home.jpg")
    expect(shown.style.width).toBe("1440px")
    expect(p.dv.querySelector(".dv-cap").textContent).toBe("The home screen")
    expect(p.dv.querySelector(".dv-cap").hidden).toBe(false)
  })

  test("Enter opens it from the keyboard, Escape closes it", () => {
    const p = viewerPage()
    expect(p.fig.getAttribute("role")).toBe("button")
    expect(p.fig.getAttribute("tabindex")).toBe("0")
    p.fig.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    expect(p.dv.classList.contains("on")).toBe(true)
    p.w.document.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(p.dv.classList.contains("on")).toBe(false)
  })

  test("a click on the link around an image follows the link and does not open the viewer", () => {
    const w = new Window({ url: "http://127.0.0.1/b.html", width: 1200, height: 800 }) as any
    w.document.write(`<html><head><style>${VIEWER_CSS}</style></head><body><p>${inline("[![x](s.png)](https://example.test/p)")}</p>${viewerHtml()}</body></html>`)
    w.Element.prototype.getBoundingClientRect = function () { return { width: 300, height: 200, left: 0, top: 0, right: 300, bottom: 200, x: 0, y: 0 } }
    new Function("window", "document", "CustomEvent", VIEWER_SCRIPT)(w, w.document, w.CustomEvent)
    w.document.querySelector("a img").dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(w.document.getElementById("dv").classList.contains("on")).toBe(false)
  })
})


describe("what is stashed stays stashed: no later pass reads into a finished image", () => {
  const allowed: Record<string, string[]> = {
    span: ["class", "data-zoom", "data-zoom-html", "data-caption", "aria-label", "title"],
    img: ["src", "alt", "title", "loading"],
    a: ["href"], strong: [], em: [], code: [],
  }
  function foreign(html: string): string[] {
    const w = new Window() as any
    w.document.body.innerHTML = html
    const bad: string[] = []
    for (const el of w.document.body.querySelectorAll("*")) {
      const tag = el.tagName.toLowerCase()
      if (!(tag in allowed)) { bad.push(`<${tag}>`); continue }
      for (const a of el.getAttributeNames()) if (!allowed[tag]!.includes(a)) bad.push(`${tag}[${a}]`)
      // a link's target is a URL: never markup, never a piece of a picture
      if (tag === "a" && /\u0000|md-img|data-zoom/.test(el.getAttribute("href") ?? "")) bad.push("a[href]=" + el.getAttribute("href"))
    }
    // as written, an href never holds a raw < or > (an escaped &lt; or &quot; is text, not markup; a raw quote would have shown as an extra attribute above)
    for (const m of html.matchAll(/<a href="([^"]*)"/g)) if (/[<>]/.test(m[1]!)) bad.push("a[href] raw=" + m[1])
    if (/\u0000/.test(html)) bad.push("NUL")
    return bad
  }

  test("a link, a bold or an emphasis marker inside the alt or the source cannot turn the caption into a tag", () => {
    for (const md of [
      "![x [y](a.png) z](q/onclick=alert)", "![x [y](q/onclick=alert) z](a.png)", "![**Home** screen](a.png)", "![*x](a*.png)", "![a **b](c.png) d**](e.png)",
      '![x" onclick="alert(1)](a.png)', "![x](a.png\"onclick=\"alert(1))", "![<img src=x onerror=alert(1)>](a.png)", "![x](<b>.png)", "[![a [b](c.png)](d.png)](https://example.test/p)",
    ]) {
      expect(foreign(inline(md)), md).toEqual([])
    }
    const h = inline("![x [y](a.png) z](q/onclick=alert)")
    expect(h).not.toContain('<a href="q/')
    expect(h).toContain('data-caption="x [y"')
  })

  test("a link URL that holds a picture is left as written, never written into href (pm#149)", () => {
    for (const md of ["[t](![a](b.png))", "[t](![a](b.png)x)", "[t](`c`)", "[![a](b.png)](![c](d.png))", "[t](https://example.test/![a](b.png))"]) {
      const h = inline(md)
      expect(foreign(h), md).toEqual([])
      expect(h, md).not.toMatch(/<a href="[^"]*(?:md-img|data-zoom|<span)/)
    }
    expect(inline("[t](![a](b.png))")).toContain("[t](")
  })

  test("a NUL typed into the text cannot pose as a piece set aside", () => {
    expect(inline("\u00000\u0000")).toBe("0")
    const h = inline("`x`\u00000\u0000 and ![a](b.png)")
    expect([...h.matchAll(/<code>/g)].length).toBe(1)
    expect([...h.matchAll(/<img /g)].length).toBe(1)
    expect(h).not.toContain("\u0000")
  })

  test("a code span in the alt is its plain text there", () => {
    const h = inline("![`code` here](a.png)")
    expect(h).toContain('alt="code here"')
    expect(h).toContain('data-caption="code here"')
    expect(foreign(h)).toEqual([])
  })

  test("property: a picture and a link built from markup pieces in the alt, the source and the URL stay clean, and most of them are pictures", () => {
    let seed = 524
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!
    const MARKUP = ["[", "]", "(", ")", "*", "**", "_", "`", "`c`", '"', "'", "<", ">", "&", "onclick=", "[y](z)", "![i](j.png)", "x", " ", "0", "1", "12", "\u0000", "%22", "\\"]
    const ALT = () => Array.from({ length: Math.floor(rnd() * 5) }, () => pick(MARKUP)).join("")
    const SRC = () => pick(["a.png", "a(1).png", "shots/b.jpg", "https://example.test/p.png", "x*y.png", "a.png?next=../x", "a.png#top", "0", "../a.png", "a b.png", "c.png \"T&A\"", "d.png \"t\"", "e.png \"`q`\"", "f.png \"x `c` y\"", "q/onclick=alert", "javascript:x", "\u0000", "%22"]) + (rnd() < 0.2 ? pick(MARKUP) : "")
    const URL = () => pick(["https://example.test/p", "notes.md", "![a](b.png)", "`c`", "x*y", "0", "\u0000", "q/onclick=alert", "javascript:alert(1)"]) + (rnd() < 0.3 ? pick(MARKUP) : "")
    let pictures = 0, links = 0
    const N = 2500
    for (let i = 0; i < N; i++) {
      const img = `![${ALT()}](${SRC()})`
      const md = pick(["", "x ", "**", "[t]("]) + (rnd() < 0.4 ? `[${rnd() < 0.5 ? img : ALT()}](${URL()})` : img) + pick(["", " y", "*", ")"])
      const h = inline(md)
      expect(foreign(h), JSON.stringify(md)).toEqual([])
      if (h.includes("<img ")) pictures++
      if (h.includes("<a ")) links++
    }
    expect(pictures / N).toBeGreaterThan(0.25) // the generator reaches accepted pictures, not only refused ones
    expect(links / N).toBeGreaterThan(0.05)
  })

  test("a code span in a title is its plain text there, never a NUL (pm#150)", () => {
    const h = inline('![a](c.png "`q`")')
    expect(h).toContain('title="q"')
    expect(inline('![a](c.png "x `c` y")')).toContain('title="x c y"')
    expect(foreign(h)).toEqual([])
    expect(h).not.toContain("\u0000")
  })

  test("the alt text is plain: its emphasis markers stay as typed", () => {
    expect(inline("![**Home** screen](a.png)")).toContain('alt="**Home** screen"')
  })
})

describe("the source forms a picture may take", () => {
  test("parentheses in the path, a title, a query and a fragment", () => {
    expect(inline("![a](a(1).png)")).toContain('src="a(1).png"')
    expect(inline('![a](a.png "A title")')).toContain('title="A title"')
    expect(inline('![a](a.png "Q&A")')).toContain('title="Q&amp;A"')
    expect(inline("![a](a.png?next=../x)")).toContain("<img ")
    expect(inline("![a](a.png#top)")).toContain("<img ")
    expect(inline("![a](a.png?x=1/../../y)")).toContain("<img ")
    expect(inline("![a](../a.png?x=1)")).not.toContain("<img ")
  })

  test("a screen reader hears the alt text, not a generic « zoom diagram »", () => {
    expect(inline("![The home screen](a.png)")).toContain('aria-label="zoom image: The home screen"')
  })
})

describe("a picture inside a link belongs to the link", () => {
  test("it takes no button role and no tab stop, and Enter on it does not open the viewer", () => {
    const w = new Window({ url: "http://127.0.0.1/b.html", width: 1200, height: 800 }) as any
    w.document.write(`<html><head><style>${VIEWER_CSS}</style></head><body><p>${inline("[![x](s.png)](https://example.test/p) and ${PLAIN}")}</p>${viewerHtml()}</body></html>`.replace("${PLAIN}", inline("![y](t.png)")))
    w.Element.prototype.getBoundingClientRect = function () { return { width: 300, height: 200, left: 0, top: 0, right: 300, bottom: 200, x: 0, y: 0 } }
    new Function("window", "document", "CustomEvent", VIEWER_SCRIPT)(w, w.document, w.CustomEvent)
    const [linked, plain] = [...w.document.querySelectorAll("[data-zoom]")] as any[]
    expect(linked.getAttribute("role")).toBeNull()
    expect(linked.getAttribute("tabindex")).toBeNull()
    linked.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    expect(w.document.getElementById("dv").classList.contains("on")).toBe(false)
    expect(plain.getAttribute("role")).toBe("button")
  })
})

describe("a board built somewhere else", () => {
  let dir = ""
  const make = () => {
    dir = mkdtempSync(join(tmpdir(), "nb-images-"))
    mkdirSync(join(dir, "boards", "shots"), { recursive: true })
    mkdirSync(join(dir, "out"), { recursive: true })
    writeFileSync(join(dir, "boards", "notes.md"), "# Notes\n")
    writeFileSync(join(dir, "boards", "shots", "a.jpg"), "x")
    return { src: join(dir, "boards", "b.md"), out: join(dir, "out", "b.html") }
  }

  test("relinkSource rebases a link to a real page but leaves an image as written", () => {
    const { src, out } = make()
    try {
      const ctx = linkContext(src, out)
      const md = relinkSource("[plan](notes.md) ![shot](shots/a.jpg) [![x](shots/a.jpg)](notes.md)", ctx)
      expect(md).toContain("![shot](shots/a.jpg)")
      expect(md).toContain("[![x](shots/a.jpg)](")
      expect(md).not.toContain("[plan](notes.md)") // the page link was rebased: the file exists, so the link moved
      expect(md).not.toContain("](notes.md)")
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  test("it says its pictures will not load: the count, the page and the way out; beside the source it says nothing", () => {
    const { src, out } = make()
    try {
      const raw = "![a](shots/a.jpg) ![b](https://example.test/b.png) ![c](shots/c.png)\n\n```board-decisions\n- q: x\n  image: cover/a.jpg\n```\n"
      const w = relativePictureWarning(raw, src, out)!
      expect(w).toContain("3 pictures")
      expect(w).toContain("will not load there")
      expect(w).toContain(join(dir, "out"))
      expect(relativePictureWarning(raw, src, join(dir, "boards", "b.html"))).toBeNull()
      expect(relativePictureWarning("![b](https://example.test/b.png)", src, out)).toBeNull()
      expect(relativePictureWarning("rien", src, out)).toBeNull()
      // a picture in fenced code or in a code span is shown, not used
      expect(relativePictureWarning("```md\n![a](shots/a.jpg)\n```\n\n~~~\n![b](shots/b.jpg)\n~~~\n\nand `![c](shots/c.jpg)` in a span", src, out)).toBeNull()
      // a picture that exists beside the page it is written to loads there
      mkdirSync(join(dir, "out", "shots"), { recursive: true })
      writeFileSync(join(dir, "out", "shots", "a.jpg"), "x")
      expect(relativePictureWarning("![a](shots/a.jpg)", src, out)).toBeNull()
      expect(relativePictureWarning("![a](shots/a.jpg) ![c](shots/c.png)", src, out)).toContain("1 picture ")
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
