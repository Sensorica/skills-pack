// --embed (shared/embed.ts, shared/embed.js): a link that leaves an embedded page opens in a new tab, so a site that
// refuses to be framed (GitHub) never loads inside the design system's iframe; in-page anchors and the maps' own
// navigation stay in the frame. Run alone: systemd-run --user --scope -p MemoryMax=2G -p RuntimeMaxSec=300 env -u PAI_DIR bun test shared/embed.links.test.ts
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { embedPage, leavesPage } from "./embed.ts"

const PAGE = `<!doctype html><html><head><title>t</title></head><body>
<main id="m">
<a id="gh" href="https://github.com/o/r/blob/abc/src/x.ts#L1-L4">x.ts</a>
<a id="ds" href="/components/button">button</a>
<a id="rel" href="other.html">other</a>
<a id="mail" href="mailto:a@b.c">mail</a>
<a id="anchor" href="#specification">spec</a>
<a id="own" href="https://example.org" target="_self">own target</a>
<a id="js" href="javascript:void 0">js</a>
<a id="none">no href</a>
<svg><a id="svg" href="https://github.com/o/r/issues/1"><text>1</text></a></svg>
</main>
<script>var spelled = '<a href="https://github.com/in/a/script">'</script>
</body></html>`

function markup(html: string): string {
  return html.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/i).filter((_, i) => i % 2 === 0).join("")
}
function tagOf(html: string, id: string): string {
  return new RegExp(`<a id="${id}"[^>]*>`).exec(markup(html))![0]
}

describe("leavesPage", () => {
  test("an absolute, site-relative, relative or mailto href leaves; an anchor, a script, no href or a target of its own does not", () => {
    for (const a of [' href="https://github.com/x"', ' href="/p"', ' href="p.html"', " href='mailto:x@y.z'", ' xlink:href="https://x.org"']) expect(leavesPage(a)).toBe(true)
    for (const a of [' href="#spec"', ' href="javascript:void 0"', "", ' href=""', ' href="https://x.org" target="_self"', ' class="x"']) expect(leavesPage(a)).toBe(false)
  })
})

describe("an embedded page's own links", () => {
  const out = embedPage(PAGE)

  test("every link that leaves the page opens in a new tab, without the opener", () => {
    for (const id of ["gh", "ds", "rel", "mail", "svg"]) expect(tagOf(out, id)).toContain('target="_blank" rel="noopener"')
  })

  test("in-page anchors, scripts, a link with its own target and an anchor without href are left as they were", () => {
    for (const id of ["anchor", "js", "own", "none"]) expect(tagOf(out, id)).toBe(tagOf(PAGE, id))
  })

  test("a script's text is never rewritten", () => {
    expect(out).toContain(`var spelled = '<a href="https://github.com/in/a/script">'`)
  })

  test("no link is left that leaves the page in the frame", () => {
    const left = [...markup(out).matchAll(/<a\b([^>]*)>/g)].filter((m) => leavesPage(m[1]!))
    expect(left.map((m) => m[0])).toEqual([])
  })
})

describe("a link a runtime writes after load", () => {
  function run(html: string) {
    const w = new Window({ url: "http://localhost/boards/page.html?theme=dark" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) {
      new Function("window", "document", "location", "URLSearchParams", "MutationObserver", "matchMedia", code)(w, w.document, w.location, w.URLSearchParams, w.MutationObserver, w.matchMedia.bind(w))
    }
    // nothing is followed in the test engine: the page's own handlers run, then the default is cancelled
    w.document.addEventListener("click", (e: any) => e.preventDefault())
    return w
  }
  const click = (w: any, el: any) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))

  test("is marked to open in a new tab as it is followed (the spec panel's Links and code links)", () => {
    const w = run(embedPage(PAGE))
    const m = w.document.getElementById("m")
    m.insertAdjacentHTML("beforeend", '<aside id="panel"><a id="late" href="https://github.com/o/r/pull/7"><code>#7</code></a><a id="late2" href="/ds/page">ds</a></aside>')
    click(w, w.document.querySelector("#late code"))
    click(w, w.document.getElementById("late2"))
    for (const id of ["late", "late2"]) {
      expect(w.document.getElementById(id).getAttribute("target")).toBe("_blank")
      expect(w.document.getElementById(id).getAttribute("rel")).toBe("noopener")
    }
  })

  test("an in-page anchor, the same page's own address with a hash, and a link with its own target stay as they are", () => {
    const w = run(embedPage(PAGE))
    const m = w.document.getElementById("m")
    m.insertAdjacentHTML("beforeend", '<a id="h" href="#map-context/containers-ui">level</a><a id="self" href="page.html?theme=dark#x">self</a><a id="t" href="https://x.org" target="_top">t</a>')
    for (const id of ["h", "self", "t"]) click(w, w.document.getElementById(id))
    expect(w.document.getElementById("h").hasAttribute("target")).toBe(false)
    expect(w.document.getElementById("self").hasAttribute("target")).toBe(false)
    expect(w.document.getElementById("t").getAttribute("target")).toBe("_top")
  })
})
