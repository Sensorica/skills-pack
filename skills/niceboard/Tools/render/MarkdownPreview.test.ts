// The Source / Preview toggle of a fenced markdown block: what the preview draws (details, task lists, quotes, links), what it
// refuses (anything outside the allowlist), and how the toggle behaves in a document (render/MarkdownPreview.ts, shared/mdpreview.js).
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { COPY_SCRIPT, MDB_SCRIPT, page, render } from "./RenderMarkdown.ts"

const fence = (body: string, lang = "markdown") => "```" + lang + "\n" + body + "\n```\n"
const doc = (html: string) => { const w = new Window({ url: "http://localhost/p.html" }) as any; w.document.write(`<html><body>${html}</body></html>`); return w }
/** the preview panel of the first markdown block, as a DOM */
const preview = (md: string) => {
  const w = doc(render(fence(md)))
  return { w, el: w.document.querySelector(".mdb-preview") as any }
}

const GITLAB = `> **the agent analysis.** Drafted by the user's AI assistant.

## Summary

Backports the suite (!11273) to 30.x, see \`private/.htaccess\`.

*Policy: https://example.org/backport-policy*

<details><summary><b>1. Based on</b></summary>

- **Backport of**: !11273
- [ ] Causes fatal error
- [x] Chain followed

</details>

<details open>
<summary>Second</summary>

Body text with a [link](https://example.com/a?x=1&y=2).

</details>
`

describe("a markdown block gets a Source / Preview toggle", () => {
  const { w, el } = preview(GITLAB)
  const box = w.document.querySelector(".mdb")

  test("a tablist of two real buttons, Source selected, each tied to its panel", () => {
    const bar = box.querySelector('[role="tablist"]')
    const tabs = [...bar.querySelectorAll('button[role="tab"]')]
    expect(tabs.map((t: any) => t.textContent)).toEqual(["Source", "Preview"])
    expect(tabs.map((t: any) => t.getAttribute("aria-selected"))).toEqual(["true", "false"])
    expect(tabs.map((t: any) => t.getAttribute("tabindex"))).toEqual(["0", "-1"])
    for (const t of tabs) {
      const panel = box.querySelector(`[id="${t.getAttribute("aria-controls")}"]`)
      expect(panel.getAttribute("role")).toBe("tabpanel")
      expect(panel.getAttribute("aria-labelledby")).toBe(t.id)
    }
  })

  test("the source keeps its Copy button, directly before the raw text; the preview starts hidden", () => {
    const src = box.querySelector(".mdb-src .code")
    expect(src.querySelector("button.copy").nextElementSibling.tagName).toBe("PRE")
    expect(src.querySelector("pre").textContent).toContain("<details><summary><b>1. Based on</b></summary>")
    expect(box.querySelector(".mdb-src").hasAttribute("hidden")).toBe(false)
    expect(el.hasAttribute("hidden")).toBe(true)
  })

  test("the preview draws details, task lists, quotes, inline code, bold and links", () => {
    expect(el.querySelectorAll("details").length).toBe(2)
    expect(el.querySelector("details summary b").textContent).toBe("1. Based on")
    expect(el.querySelectorAll("details")[1].hasAttribute("open")).toBe(true)
    const boxes = [...el.querySelectorAll('li.task input[type="checkbox"]')]
    expect(boxes.map((b: any) => [b.hasAttribute("disabled"), b.hasAttribute("checked")])).toEqual([[true, false], [true, true]])
    expect(el.querySelector("blockquote strong").textContent).toBe("the agent analysis.")
    expect(el.querySelector("p code").textContent).toBe("private/.htaccess")
    // a bare address is a link, and a markdown link keeps its query
    const hrefs = [...el.querySelectorAll("a")].map((a: any) => a.getAttribute("href"))
    expect(hrefs).toEqual(["https://example.org/backport-policy", "https://example.com/a?x=1&y=2"])
    for (const a of el.querySelectorAll("a")) expect(a.getAttribute("rel")).toBe("noopener noreferrer")
    // the details body is rendered markdown, not text
    expect(el.querySelector("details ul li strong").textContent).toBe("Backport of")
  })
})

describe("only blocks whose language is markdown or md", () => {
  test("md and Markdown get the toggle; ts, text and an unlabelled fence do not", () => {
    expect(render(fence("# x", "md"))).toContain('class="mdb"')
    expect(render(fence("# x", "Markdown"))).toContain('class="mdb"')
    for (const lang of ["ts", "text", "", "markdownish", "mermaidx"]) {
      const html = render(fence("# x", lang))
      expect(html, lang).not.toContain("mdb")
      expect(html, lang).toContain('<div class="code"><button class="copy"')
    }
  })

  test("a markdown fence inside a markdown block is shown as source in the preview, with no second toggle", () => {
    const html = render("````markdown\nouter\n\n```markdown\n# inner\n```\n````\n")
    expect(html.match(/class="mdb"/g)?.length).toBe(1)
    expect(html.match(/role="tablist"/g)?.length).toBe(1)
  })

  test("each block has its own ids, so aria-controls never points at another block", () => {
    const html = render(fence("one") + "\n" + fence("two"))
    const ids = [...html.matchAll(/ id="(mdb\d+-[a-z-]+)"/g)].map((m) => m[1]!)
    expect(ids.length).toBe(8)
    expect(new Set(ids).size).toBe(8)
  })

  test("a details block inside a code fence stays code in the preview", () => {
    const { el } = preview("```html\n<details><summary>x</summary>y</details>\n```")
    expect(el.querySelector("details")).toBeNull()
    expect(el.querySelector("pre code").textContent).toContain("<details>")
  })
})

describe("raw HTML in the preview is held to the allowlist", () => {
  const ALLOWED = new Set(["details", "summary", "b", "strong", "em", "code", "br", "ul", "ol", "li", "blockquote", "input", "a",
    // what the markdown renderer itself writes
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "table", "thead", "tbody", "tr", "th", "td", "hr", "div", "span"])
  const HOSTILE = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "<b onclick=\"alert(1)\">x</b>",
    "<a href=\"javascript:alert(1)\">x</a>",
    "<a href=\"JaVaScRiPt:alert(1)\">x</a>",
    "<a href=\"data:text/html,<script>alert(1)</script>\">x</a>",
    "<a href=\"https://ok.example\" onclick=\"alert(1)\">x</a>",
    "<a href=\"https://ok.example&quot; onmouseover=&quot;alert(1)\">x</a>",
    "<input type=\"checkbox\" disabled onclick=\"alert(1)\">",
    "<input type=\"text\" value=\"x\">",
    "<details onclick=\"alert(1)\"><summary>x</summary>y</details>",
    "<details><summary onclick=\"alert(1)\">x</summary>y</details>",
    "<span style=\"position:fixed;inset:0\">cover</span>",
    "<style>body{display:none}</style>",
    "<iframe src=\"https://evil.example\"></iframe>",
    "<svg onload=alert(1)></svg>",
    "[x](javascript:alert(1))",
    "![x](javascript:alert(1))",
    "`<script>alert(1)</script>`",
  ]

  test.each(HOSTILE)("%s reaches the preview as inert text at most", (bad) => {
    const { w, el } = preview(`before\n\n${bad}\n\nafter\n\n<details><summary>s</summary>\n\n${bad}\n\n</details>`)
    expect(el.querySelector("script, style, iframe, svg, object, embed, form, textarea, button, select")).toBeNull()
    for (const node of el.querySelectorAll("*")) {
      expect(ALLOWED.has(node.tagName.toLowerCase()), node.tagName).toBe(true)
      for (const attr of node.attributes) {
        expect(attr.name.startsWith("on"), `${node.tagName} ${attr.name}`).toBe(false)
        expect(attr.name, node.tagName).not.toBe("style")
        if (attr.name === "href") expect(/^(https?:|#|mailto:|ftp:|[^:]*$)/i.test(attr.value), attr.value).toBe(true)
      }
    }
    for (const a of el.querySelectorAll("a")) expect(a.getAttribute("href")).not.toMatch(/^\s*(javascript|data|vbscript):/i)
    for (const i of el.querySelectorAll("input")) {
      expect(i.getAttribute("type")).toBe("checkbox")
      expect([...i.attributes].map((x: any) => x.name).sort()).toEqual(["disabled", "type"])
    }
    void w
  })

  test("the allowed spellings do come through, and an unbalanced tag cannot leak past the preview", () => {
    const { el } = preview("a <b>bold</b> and <em>em</em><br>line <code>c</code> <a href=\"https://ok.example/p\">go</a>\n\n<ul><li>one</li><li>two</li></ul>\n\n<b>never closed\n\nnext paragraph")
    expect(el.querySelector("p b").textContent).toBe("bold")
    expect(el.querySelector("p br")).not.toBeNull()
    expect(el.querySelector('p a[href="https://ok.example/p"]').textContent).toBe("go")
    expect(el.querySelectorAll("ul > li").length).toBe(2)
    expect(el.querySelector("p ul")).toBeNull()
    // nothing opened in the preview stays open after it
    const html = render(fence("<b>never closed\n\n<em>nor this")) + "<p id=after>after</p>"
    const w = doc(html)
    expect(w.document.querySelector("#after b, #after em")).toBeNull()
  })

  test("a tag inside a code span stays text", () => {
    const { el } = preview("use `<b>x</b>` here")
    expect(el.querySelector("code").textContent).toBe("<b>x</b>")
    expect(el.querySelector("b")).toBeNull()
  })

  test("a nested details renders nested, and a missing close is closed at the end", () => {
    const { el } = preview("<details><summary>a</summary>\n\n<details><summary>b</summary>\n\ninner\n\n</details>\n\nouter tail\n\n</details>")
    expect(el.querySelectorAll("details details").length).toBe(1)
    expect(el.querySelector("details > details summary").textContent).toBe("b")
    const open = preview("<details><summary>never closed</summary>\n\nbody").el
    expect(open.querySelector("details p").textContent).toBe("body")
  })
})

describe("an image in the preview is a link, never fetched", () => {
  // the preview sits in the page even while Source shows: an <img> there would be fetched by every reader of the board
  const IMAGES = [
    "![pixel](https://tracker.example/p.png)",
    "![](https://tracker.example/p.png)",
    "![pixel](https://tracker.example/p.png \"a title\")",
    "[![pixel](https://tracker.example/p.png)](https://example.test/page)",
    "![local](shots/a.jpg)",
    "<img src=\"https://tracker.example/q.png\">",
    "<details><summary>![s](https://tracker.example/s.png)</summary>\n\n![pixel](https://tracker.example/p.png)\n\n</details>",
  ]

  test.each(IMAGES)("%s draws no <img> and no src=", (md) => {
    const html = render(fence(`before\n\n${md}\n\nafter`))
    expect(html).not.toContain("<img")
    // a raw `<img src=…>` stays on the page as escaped text, in Source and in Preview: no tag carries a src
    expect(html).not.toMatch(/<[a-z][^>]*\ssrc=/i)
    const w = doc(html)
    expect(w.document.querySelector("img, [src]")).toBeNull()
  })

  test("the link carries the address, opens a new tab, hands the target nothing, and reads as the alt text or the address", () => {
    const { el } = preview("![pixel](https://tracker.example/p.png)\n\n![](https://tracker.example/e.png)")
    const [named, bare] = [...el.querySelectorAll("a")] as any[]
    expect(named.getAttribute("href")).toBe("https://tracker.example/p.png")
    expect(named.textContent).toBe("pixel")
    expect(named.getAttribute("target")).toBe("_blank")
    expect(named.getAttribute("rel")).toBe("noopener noreferrer")
    expect(bare.getAttribute("href")).toBe("https://tracker.example/e.png")
    expect(bare.textContent).toBe("https://tracker.example/e.png")
  })

  test("an image inside a link does not nest a link: the outer link keeps the image's label", () => {
    const { el } = preview("[![pixel](https://tracker.example/p.png)](https://example.test/page)")
    expect(el.querySelector("a a")).toBeNull()
    const a = el.querySelector("a")
    expect(a.getAttribute("href")).toBe("https://example.test/page")
    expect(a.textContent).toBe("pixel")
  })

  test("a raw link around an image does not nest a link, and tags in the alt text stay text", () => {
    const { el } = preview("<a href=\"https://example.test/page\">![x <b>bold</b> y](https://tracker.example/p.png)</a>")
    expect(el.querySelector("a a")).toBeNull()
    expect(el.querySelectorAll("a").length).toBe(1)
    expect(el.querySelector("a").getAttribute("href")).toBe("https://example.test/page")
    expect(el.querySelector("a b")).toBeNull()
    expect(el.querySelector("a").textContent).toContain("<b>bold</b>")
  })
})

describe("a link never nests a link, in the markup itself", () => {
  // a DOM parse hides nesting (the parser closes the outer <a>), so these read the markup string
  const nested = (html: string) => /<a\b(?:(?!<\/a>)[^])*<a\b/.test(html)
  const panel = (md: string) => { const html = render(fence(md)); return html.slice(html.indexOf("mdb-preview")) }

  test("a raw link around a markdown link keeps the outer link and the inner label", () => {
    const html = panel("<a href=\"https://ok.example/p\">[t](https://b.example/)</a>")
    expect(nested(html)).toBe(false)
    expect(html).toContain("https://ok.example/p")
    expect(html).not.toContain("https://b.example/")
    expect(html).toMatch(/<a href="https:\/\/ok\.example\/p"[^>]*>t<\/a>/)
  })

  test("a markdown link around a raw link keeps the outer link, the raw one stays text", () => {
    const html = panel("[<a href=\"https://ok.example/p\">t</a>](https://b.example/)")
    expect(nested(html)).toBe(false)
    expect(html).toContain("https://b.example/")
    expect(html).toMatch(/<a href="https:\/\/b\.example\/"[^>]*>/)
  })
})

describe("a raw link takes an href and nothing else", () => {
  const EXTRA = [
    "<a href=\"https://ok.example/p\" style=\"position:fixed;inset:0\">x</a>",
    "<a href=\"https://ok.example/p\" target=\"_top\">x</a>",
    "<a href='https://ok.example/p' onclick='alert(1)'>x</a>",
    "<a href=\"https://ok.example/p\" href=\"https://evil.example/\">x</a>",
  ]
  test.each(EXTRA)("%s stays text", (md) => {
    const { el } = preview(md)
    expect(el.querySelector("a")).toBeNull()
    expect(el.querySelector("[style], [onclick]")).toBeNull()
    expect(el.textContent).toContain("<a href=")
  })

  test("a bare href is still a link, with a safe address", () => {
    const { el } = preview("<a href=\"https://ok.example/p?a=1\">x</a> and <a href='https://ok.example/q'>y</a>")
    const [a, b] = [...el.querySelectorAll("a")] as any[]
    expect(a.getAttribute("href")).toBe("https://ok.example/p?a=1")
    expect(b.getAttribute("href")).toBe("https://ok.example/q")
  })

  test.each(["javascript:alert(1)", "data:text/html,x", "JaVaScRiPt:alert(1)"])("a raw link to %s is refused", (h) => {
    const { el } = preview(`<a href="${h}">x</a>`)
    expect(el.querySelector("a")).toBeNull()
  })
})

describe("the toggle in a document", () => {
  const setup = () => {
    const w = doc(render(fence("# Title\n\n<details><summary>s</summary>\n\nbody\n\n</details>")))
    new Function("window", "document", "navigator", "setTimeout", (COPY_SCRIPT + MDB_SCRIPT).replace(/<\/?script>/g, ""))(w, w.document, w.navigator, w.setTimeout.bind(w))
    const [src, prev] = [...w.document.querySelectorAll('[role="tab"]')] as any[]
    const panels = { src: w.document.querySelector(".mdb-src") as any, prev: w.document.querySelector(".mdb-preview") as any }
    const key = (el: any, k: string) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }))
    return { w, src, prev, panels, key }
  }

  test("the script reveals the bar; a click on Preview shows the preview and hides the source, and back", () => {
    const { w, src, prev, panels } = setup()
    expect(w.document.querySelector(".mdb-bar").hasAttribute("hidden")).toBe(false)
    prev.dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(panels.prev.hasAttribute("hidden")).toBe(false)
    expect(panels.src.hasAttribute("hidden")).toBe(true)
    expect([src.getAttribute("aria-selected"), prev.getAttribute("aria-selected")]).toEqual(["false", "true"])
    expect([src.tabIndex, prev.tabIndex]).toEqual([-1, 0])
    src.dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(panels.src.hasAttribute("hidden")).toBe(false)
    expect(panels.prev.hasAttribute("hidden")).toBe(true)
  })

  test("arrow keys, Home and End move between the tabs, select and focus", () => {
    const { w, src, prev, panels, key } = setup()
    src.focus()
    key(src, "ArrowRight")
    expect(prev.getAttribute("aria-selected")).toBe("true")
    expect(w.document.activeElement).toBe(prev)
    expect(panels.prev.hasAttribute("hidden")).toBe(false)
    key(prev, "ArrowRight")
    expect(src.getAttribute("aria-selected")).toBe("true")
    key(src, "End")
    expect(prev.getAttribute("aria-selected")).toBe("true")
    key(prev, "Home")
    expect(src.getAttribute("aria-selected")).toBe("true")
    key(src, "ArrowLeft")
    expect(prev.getAttribute("aria-selected")).toBe("true")
  })

  test("the Copy button still copies the raw markdown", () => {
    const w = doc(render(fence("# Title **raw**")))
    const copied: string[] = []
    w.document.execCommand = () => { copied.push(w.document.querySelector("textarea").value); return true }
    new Function("window", "document", "navigator", "setTimeout", (COPY_SCRIPT + MDB_SCRIPT).replace(/<\/?script>/g, ""))(w, w.document, w.navigator, w.setTimeout.bind(w))
    w.document.querySelector("button.copy").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(copied).toEqual(["# Title **raw**"])
  })

  test("without the script the bar and the preview stay hidden, so the block is the plain source", () => {
    const w = doc(render(fence("# x")))
    expect(w.document.querySelector(".mdb-bar").hasAttribute("hidden")).toBe(true)
    expect(w.document.querySelector(".mdb-preview").hasAttribute("hidden")).toBe(true)
  })

  test("a block drawn after load is revealed too", async () => {
    const w = doc("<div id=z></div>")
    new Function("window", "document", "navigator", "setTimeout", (COPY_SCRIPT + MDB_SCRIPT).replace(/<\/?script>/g, ""))(w, w.document, w.navigator, w.setTimeout.bind(w))
    w.document.getElementById("z").innerHTML = render(fence("late"))
    await new Promise((r) => setTimeout(r, 20))
    expect(w.document.querySelector(".mdb-bar").hasAttribute("hidden")).toBe(false)
  })
})

describe("a page carries what the toggle needs, and only when it has a markdown block", () => {
  test("its style, its script, and nothing for a page without one", () => {
    const withBlock = page(render(fence("# x")), "t", "s.md")
    expect(withBlock).toContain(".mdb-tab[aria-selected")
    expect(withBlock).toContain('.mdb-bar [role="tab"]')
    expect(withBlock).not.toMatch(/src="https?:|href="https?:\/\/(cdn|unpkg)/)
    const without = page(render(fence("x", "ts")), "t", "s.md")
    expect(without).not.toContain(".mdb-tab")
  })

  test("both themes: every colour is a page variable, never a literal", () => {
    const css = Bun.file(new URL("../shared/mdpreview.css", import.meta.url).pathname).text()
    return css.then((c) => expect(c.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/))
  })
})
