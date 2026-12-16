// The hover card shows the WHOLE description and scrolls it inside the box, as a Quartz popover scrolls a note
//.
// What limited the card before: the body was cut at build time to 600 characters and 6 plain-text blocks, then clipped
// to 13.5em with overflow hidden. These tests hold the three halves: the data carries the whole body, the page draws it
// through the board's markdown renderer and allowlist, and the box scrolls and can be reached.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { Window } from "happy-dom"
import { cleanBody, gatherPreviews, LINKPREVIEW_CSS, LINKPREVIEW_JS, previewRef, previewScript, withLinkPreviews, type Run } from "./shared/linkpreview.ts"
import { PLACE_JS } from "./shared/place.ts"
import { MD_CLIENT_JS } from "./render/MdClient.ts"
import { escapeHtml, renderCore } from "./shared/mdcore.ts"

const tmp = mkdtempSync(join(tmpdir(), "nblps-"))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const LAST = "LAST-PARAGRAPH-OF-THE-DESCRIPTION"
const LONG = [
  "> **the agent analysis.** Drafted by the user's AI assistant, reviewed and posted by @the user.",
  "",
  "<!-- reviewers: ignore -->",
  ...Array.from({ length: 40 }, (_, i) => `## Section ${i}\n\nParagraph ${i} with **bold** words and a [link](https://example.org/${i}) and enough text to run on for a while.\n\n![shot](https://example.org/s${i}.png)\n\n<img src="https://example.org/t${i}.png">`),
  LAST,
].join("\n")

const forge = (body: string): Run => () => ({
  status: 0, stderr: "",
  stdout: JSON.stringify({ data: { repository: { isPrivate: false, i556: { __typename: "PullRequest", number: 556, title: "feat: long", state: "OPEN", isDraft: false, updatedAt: "t", author: { login: "a" }, body } } } }),
})
const ref = previewRef("https://github.com/o/r/pull/556")!

describe("the data carries the whole description", () => {
  test("a long body reaches the page whole, past the excerpt's limits, minus the disclosure, comments and pictures", () => {
    const got = gatherPreviews([ref], { run: forge(LONG), cache: join(tmp, "c1") })["github.com/o/r#556"]!
    expect(got.x.length).toBeLessThanOrEqual(6) // the plain excerpt stays, for a page with no markdown renderer
    expect(got.b).toContain(LAST)
    expect(got.b).toContain("## Section 39")
    expect(got.b).toContain("[link](https://example.org/39)") // markdown kept: the page renders it
    expect(got.b).not.toContain("the agent analysis")
    expect(got.b).not.toContain("reviewers: ignore")
    expect(got.b).not.toContain("![shot]")
    expect(got.b).not.toContain("<img")
  })

  test("a body with nothing to show has no b, and a huge one is bounded", () => {
    expect(cleanBody("")).toBe("")
    expect(cleanBody("> **the agent analysis.** Drafted by x,\n> reviewed.\n\nBody.")).toBe("Body.")
    const huge = cleanBody("word ".repeat(100_000))
    expect(huge.length).toBeLessThan(30_000)
    expect(huge.endsWith("…")).toBe(true)
  })

  test("a code fence keeps its quote-looking lines", () => {
    expect(cleanBody("```\n> **the agent analysis.** inside code\n```")).toContain("the agent analysis")
  })

  test("a fenced block is left exactly as written: comments, pictures and img tags inside it stay", () => {
    const fence = ["```html", "<!-- keep me -->", "![shot](https://example.org/a.png)", '<img src="https://example.org/b.png">', "<picture><source srcset=x></picture>", "", "", "", "after three blank lines", "```"].join("\n")
    const got = cleanBody(`Before <!-- gone --> ![p](x) <img src=y> text.\n\n${fence}\n\nBetween.\n\nAfter ![q](z).`)
    expect(got).toContain(fence)
    expect(got).toContain("Before    text.")
    expect(got).toContain("After .")
    expect(got).not.toContain("gone")
  })

  // The board renderer (mdcore.ts) opens a fence only on backticks at column 0. A `~~~` block or an indented backtick
  // line is prose to it, so an image there is drawn as a real <img> and fetched on hover: cleanBody must strip it.
  test("only what the board renderer fences is kept as written: ~~~ and indented backticks are prose and lose their pictures", () => {
    const tilde = ["~~~", "<!-- gone 1 -->", "![t](https://example.org/t.png)", '<img src="https://example.org/u.png">', "~~~"].join("\n")
    const indented = [" ```", "![i](https://example.org/i.png)", " ```"].join("\n")
    const got = cleanBody(`${tilde}\n\nBetween.\n\n${indented}\n\nEnd.`)
    expect(got).not.toContain("example.org/t.png")
    expect(got).not.toContain("example.org/u.png")
    expect(got).not.toContain("example.org/i.png")
    expect(got).not.toContain("gone 1")
    expect(got).toContain("Between.")
    // and through the board renderer itself: no picture tag comes out of what the card was handed
    expect(renderCore(got, (_l, raw) => `<pre>${escapeHtml(raw)}</pre>`)).not.toContain("<img")
  })

  test("a column-0 backtick fence opens whatever its info string holds, as the renderer opens it", () => {
    const fence = ["```a`b", "![k](https://example.org/k.png)", "```"].join("\n")
    expect(cleanBody(fence)).toContain(fence)
  })

  // cleanBody splits fenced from prose with the renderer's own classifier, so these two cases, where a hand-copied fence
  // rule used to disagree with renderCore, are checked against renderCore itself.
  const fencesOf = (md: string) => { const f: string[] = []; renderCore(md, (l, raw) => { f.push(l + "|" + raw); return "" }); return f }

  test("a leading frontmatter block is dropped as the renderer drops it: a backtick line inside it opens no fence", () => {
    const body = ["---", "key: a", "```", "---", "![i](https://example.org/fm.png)", "", "Text <!-- gone -->."].join("\n")
    const got = cleanBody(body)
    expect(got).not.toContain("example.org/fm.png")
    expect(got).not.toContain("gone")
    expect(got).not.toContain("key: a")
    expect(got).toContain("Text")
    expect(renderCore(got, (_l, raw) => `<pre>${escapeHtml(raw)}</pre>`)).not.toContain("<img")
    // the renderer sees no fence in the original, and none in what the card is handed
    expect(fencesOf(body)).toEqual([])
    expect(fencesOf(got)).toEqual([])
  })

  test("a backtick line holding a pipe right after a table is a table row to the renderer, not a fence", () => {
    const body = ["| a | b |", "|---|---|", "| 1 | 2 |", "```x|y", "![i](https://example.org/tb.png)", "", "<!-- gone -->End."].join("\n")
    const got = cleanBody(body)
    expect(got).not.toContain("example.org/tb.png")
    expect(got).not.toContain("gone")
    expect(got).toContain("End.")
    expect(renderCore(got, (_l, raw) => `<pre>${escapeHtml(raw)}</pre>`)).not.toContain("<img")
  })

  test("what the renderer fences is what cleanBody keeps as written, on bodies where the two once differed", () => {
    for (const body of [
      ["---", "k: v", "---", "```html", "<!-- keep -->", "![k](https://example.org/k.png)", "```", "", "After <!-- gone -->."].join("\n"),
      ["| a | b |", "|---|---|", "| 1 | 2 |", "```x|y", "", "```js", "<!-- keep -->", "```"].join("\n"),
    ]) {
      const got = cleanBody(body)
      expect(fencesOf(got)).toEqual(fencesOf(body))
      for (const f of fencesOf(body)) expect(got).toContain(f.slice(f.indexOf("|") + 1))
    }
  })

  test("a longer fence is not closed by a shorter one or by the other marker, so what sits inside stays", () => {
    const fence = ["````md", "```", "<!-- inner -->", "~~~", "![i](u)", "```", "````"].join("\n")
    const got = cleanBody(`${fence}\n\nOutside <!-- gone -->.`)
    expect(got).toContain(fence)
    expect(got).not.toContain("gone")
  })

  test("only a leading disclosure is stripped, continuation lines included", () => {
    expect(cleanBody("> **the agent analysis.** Drafted by x,\nreviewed and posted.\n\nBody.")).toBe("Body.")
    expect(cleanBody("> **the agent analysis.** Drafted by x,\n> reviewed.\nposted by me.\n\nBody.")).toBe("Body.")
    expect(cleanBody("<!-- note -->\n\n> **the agent analysis.** Drafted by x.\n\nBody.")).toBe("Body.")
    // a lazy continuation stops at the next block
    expect(cleanBody("> **the agent analysis.** Drafted by x.\n## Heading\nText.")).toBe("## Heading\nText.")
  })

  test("a disclosure-looking quote after the first content is the author's text and stays", () => {
    const body = "Intro paragraph.\n\n> **the agent analysis.** quoted from another PR,\n> still quoted.\n\nOutro."
    expect(cleanBody(body)).toBe(body)
    const second = "> **the agent analysis.** Drafted by x.\n\nBody.\n\n> **the agent analysis.** Drafted by y.\n\nEnd."
    expect(cleanBody(second)).toBe("Body.\n\n> **the agent analysis.** Drafted by y.\n\nEnd.")
  })

  test("a compiled page carries the markdown renderer even with no reply box, once and only when it has a card", () => {
    const html = `<html><body><a href="https://github.com/o/r/pull/556">x</a></body></html>`
    const out = withLinkPreviews(html, { run: forge("Body."), cache: join(tmp, "c2") })
    expect(out.match(/id="mdclient"/g)).toHaveLength(1)
    expect(out.indexOf('id="mdclient"')).toBeLessThan(out.indexOf('id="nb-link-previews"'))
    const had = html.replace("</body>", `<script id="mdclient">/*x*/</script></body>`)
    expect(withLinkPreviews(had, { run: forge("Body."), cache: join(tmp, "c2b") }).match(/id="mdclient"/g)).toHaveLength(1)
    expect(withLinkPreviews(`<html><body>none</body></html>`, { run: forge("Body."), cache: join(tmp, "c2c") })).not.toContain("mdclient")
  })

  test("the CLI end to end: a board with no reply box embeds the full body and the renderer", () => {
    const dir = mkdtempSync(join(tmp, "cli-")), cache = join(dir, "cache")
    mkdirSync(join(cache, "github.com"), { recursive: true })
    writeFileSync(join(cache, "github.com", "o__r.json"), JSON.stringify({ private: false, items: { 556: { at: Date.now(), item: { kind: "pull", number: 556, title: "feat: long", state: "open", author: "a", body: LONG, updatedAt: "t" } } } }))
    writeFileSync(join(dir, "b.md"), "# Previews\n\n## Work\n\nSee [PR #556](https://github.com/o/r/pull/556).\n")
    const r = spawnSync(process.execPath, [join(import.meta.dir, "Board.ts"), join(dir, "b.md"), "--no-sketch", "--no-diagrams"], { encoding: "utf8", env: { ...process.env, NODE_ENV: "production", NICEBOARD_PREVIEW_CACHE: cache } })
    expect(r.status).toBe(0)
    const html = readFileSync(join(dir, "b.board.html"), "utf8")
    expect(html).toContain('id="mdclient"')
    expect(JSON.parse(/id="nb-link-previews">([\s\S]*?)<\/script>/.exec(html)![1]!)["github.com/o/r#556"].b).toContain(LAST)
  })
})

describe("the card's stylesheet", () => {
  const rule = (sel: string) => new RegExp("(?:^|\\n)" + sel.replace(/[.:]/g, "\\$&") + "\\s*\\{([^}]*)\\}").exec(LINKPREVIEW_CSS)?.[1] ?? ""

  test("the body scrolls on its own, holds the wheel, and is not clipped", () => {
    const body = rule(".nblp-body")
    expect(body).toMatch(/overflow-y:\s*auto/)
    expect(body).not.toMatch(/overflow:\s*hidden/)
    expect(body).toMatch(/overscroll-behavior:\s*contain/)
    expect(body).toMatch(/max-height:/)
  })

  test("the card does not clip, so a bridge over the gap can belong to it", () => {
    expect(rule(".nblp")).not.toMatch(/overflow:\s*hidden/)
    expect(LINKPREVIEW_CSS).toMatch(/\.nblp::before/)
  })

  test("no fade hides the end of a scrolled description", () => {
    expect(LINKPREVIEW_CSS).not.toMatch(/\.nblp-body\.more::after/)
  })
})

describe("the card on a page", () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const data = { "github.com/o/r#1": { k: "pull", n: 1, r: "o/r", t: "T", s: "open", a: "me", x: [["p", "plain excerpt only"]], more: true, b: `## Heading\n\nSome **strong** words, <script>window.pwned=1</script> and <img src=x onerror="window.pwned=2">.\n\n- [ ] one\n- two\n\nSee [the docs](https://example.org/d) and [bad](javascript:window.pwned=3).\n\n${LAST}` } }
  function page(withMd = true, pageData: Record<string, unknown> = data) {
    const w = new Window({ url: "http://localhost/b.html", width: 1000, height: 700 }) as any
    w.document.write(`<main><a id="l1" href="https://github.com/o/r/pull/1">#1</a> <a id="l2" href="https://github.com/o/r/pull/2">#2</a> <p id="else">else</p></main>${previewScript(pageData as any)}`)
    if (withMd) new Function("window", "document", MD_CLIENT_JS)(w, w.document)
    new Function("window", "document", PLACE_JS + "\n" + LINKPREVIEW_JS)(w, w.document)
    const d = w.document
    const over = (el: any) => el.dispatchEvent(new w.PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
    return { w, d, over, card: () => d.getElementById("nblp") }
  }

  test("the full description is drawn through the board's renderer: markup it allows, nothing it does not", async () => {
    const { w, d, over, card } = page()
    over(d.getElementById("l1"))
    await wait(420)
    const body = card().querySelector(".nblp-body")
    expect(body.textContent).toContain(LAST)
    expect(body.querySelector("strong").textContent).toBe("strong")
    expect(body.querySelector("a[href='https://example.org/d']")).not.toBeNull()
    expect(body.querySelector("img")).toBeNull()
    expect(body.querySelector("script")).toBeNull()
    expect(body.innerHTML).not.toMatch(/href="javascript:/i)
    expect(w.pwned).toBeUndefined()
    expect(body.textContent).not.toContain("plain excerpt only")
  })

  test("an https image inside a ~~~ block never becomes an <img> in the card", async () => {
    const raw = ["Intro.", "", "~~~", "![shot](https://example.org/tilde.png)", '<img src="https://example.org/raw.png">', "~~~", "", " ```", "![ind](https://example.org/ind.png)", " ```", "", LAST].join("\n")
    const got = gatherPreviews([ref], { run: forge(raw), cache: join(tmp, "tilde") })["github.com/o/r#556"]!
    expect(got.b).toBeDefined()
    // the data the page embeds, before the page's renderer turns any link into markup: no picture source and no <img> tag is left in it
    // (the <img> assertion below alone could not fail, the page's renderer escapes raw tags and draws no picture)
    for (const gone of ["tilde.png", "raw.png", "ind.png", "<img", "!["]) expect(got.b).not.toContain(gone)
    expect(got.b).toContain(LAST)
    const { d, over, card } = page(true, { "github.com/o/r#1": { ...(got as object), n: 1, r: "o/r" } })
    over(d.getElementById("l1"))
    await wait(420)
    const body = card().querySelector(".nblp-body")
    expect(body.textContent).toContain(LAST)
    expect(body.querySelector("img")).toBeNull()
    expect(body.innerHTML).not.toContain("example.org/tilde.png")
    expect(body.innerHTML).not.toContain("example.org/ind.png")
  })

  test("every link of the description opens in a new tab and carries rel noopener noreferrer", async () => {
    const { d, over, card } = page()
    over(d.getElementById("l1"))
    await wait(420)
    const a = card().querySelector(".nblp-body a[href='https://example.org/d']")
    expect(a.getAttribute("target")).toBe("_blank")
    expect(a.getAttribute("rel")).toBe("noopener noreferrer")
  })

  test("the card sets target and rel itself: a renderer that returns bare anchors still gets noopener noreferrer", async () => {
    // the board's renderer happens to add both today; the card must not depend on that, so its own script is what this holds
    const w = new Window({ url: "http://localhost/b.html", width: 1000, height: 700 }) as any
    w.document.write(`<main><a id="l1" href="https://github.com/o/r/pull/1">#1</a></main>${previewScript(data as any)}`)
    w.NB = { mdPreview: () => '<p><a href="https://example.org/bare">bare</a> <a href="https://example.org/two">two</a></p>' }
    new Function("window", "document", PLACE_JS + "\n" + LINKPREVIEW_JS)(w, w.document)
    w.document.getElementById("l1").dispatchEvent(new w.PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
    await wait(420)
    const links = [...w.document.getElementById("nblp").querySelectorAll(".nblp-body a")]
    expect(links).toHaveLength(2)
    for (const a of links) {
      expect(a.getAttribute("target")).toBe("_blank")
      expect(a.getAttribute("rel")).toBe("noopener noreferrer")
    }
  })

  test("the renderer is found when the page replaced its NB object after the card's script ran (as a compiled board does)", async () => {
    const w = new Window({ url: "http://localhost/b.html", width: 1000, height: 700 }) as any
    w.document.write(`<main><a id="l1" href="https://github.com/o/r/pull/1">#1</a></main>${previewScript(data as any)}`)
    new Function("window", "document", PLACE_JS + "\n" + LINKPREVIEW_JS)(w, w.document)
    w.NB = { ...w.NB } // a runtime that rebuilds NB: what the card's script holds is now the old object
    new Function("window", "document", MD_CLIENT_JS)(w, w.document)
    w.document.getElementById("l1").dispatchEvent(new w.PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
    await wait(420)
    expect(w.document.querySelector("#nblp .nblp-body strong")).not.toBeNull()
  })

  test("without the renderer the plain excerpt still shows", async () => {
    const { d, over, card } = page(false)
    over(d.getElementById("l1"))
    await wait(420)
    expect(card().querySelector(".nblp-body").textContent).toContain("plain excerpt only")
  })

  test("the body can be reached by keyboard and scrolls: tabindex, label, and no fade class", async () => {
    const { d, over, card } = page()
    over(d.getElementById("l1"))
    await wait(420)
    const body = card().querySelector(".nblp-body")
    expect(body.getAttribute("tabindex")).toBe("0")
    expect(body.getAttribute("role")).toBe("region")
    expect(body.getAttribute("aria-label")).toBeTruthy()
    expect(body.classList.contains("more")).toBe(false)
  })

  test("a link inside the description does not open another card over this one", async () => {
    const { d, over, card } = page()
    over(d.getElementById("l1"))
    await wait(420)
    const first = card().querySelector(".nblp-title").textContent
    const inner = d.createElement("a")
    inner.setAttribute("href", "https://github.com/o/r/pull/2")
    inner.textContent = "x"
    card().querySelector(".nblp-body").appendChild(inner)
    over(inner)
    await wait(420)
    expect(card().hidden).toBe(false)
    expect(card().querySelector(".nblp-title").textContent).toBe(first)
    expect(d.getElementById("l1").getAttribute("aria-describedby")).toBe("nblp")
  })

  test("focus follows into the card: Tab on the link enters the body, the card stays, Escape closes and returns to the link", async () => {
    const { w, d, card } = page()
    const l1 = d.getElementById("l1")
    l1.focus()
    l1.dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }))
    expect(card().hidden).toBe(false)
    const tab = new w.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })
    l1.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    const body = card().querySelector(".nblp-body")
    expect(d.activeElement).toBe(body)
    l1.dispatchEvent(new w.FocusEvent("focusout", { bubbles: true, relatedTarget: body }))
    await wait(300)
    expect(card().hidden).toBe(false)
    body.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(card().hidden).toBe(true)
    expect(d.activeElement).toBe(l1)
  })

  test("leaving the body for elsewhere closes the card", async () => {
    const { w, d, card } = page()
    const l1 = d.getElementById("l1")
    l1.focus()
    l1.dispatchEvent(new w.FocusEvent("focusin", { bubbles: true }))
    l1.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }))
    const body = card().querySelector(".nblp-body")
    body.dispatchEvent(new w.FocusEvent("focusout", { bubbles: true, relatedTarget: d.getElementById("else") }))
    await wait(300)
    expect(card().hidden).toBe(true)
  })

  test("a scroll inside the card does not move the card (the placement ignores its own scroll)", async () => {
    const { w, d, over, card } = page()
    over(d.getElementById("l1"))
    await wait(420)
    const before = card().style.top
    card().querySelector(".nblp-body").dispatchEvent(new w.Event("scroll"))
    expect(card().style.top).toBe(before)
    expect(card().hidden).toBe(false)
  })
})
