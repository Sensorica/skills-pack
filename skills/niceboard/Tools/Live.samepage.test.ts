// A link to the page itself scrolls in place and never opens a tab, wherever it sits: in a reply the drawer renders,
// or in the board's own content. A link to any other page keeps its new tab.
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import { inject } from "./Live.ts"
import { runPage } from "./shared/pintest.ts"

const URL_ = "http://127.0.0.1:4390/x.html"
const BOARD = `<!doctype html><html><head><title>t</title></head><body><nav class="bar"><span id="saved"></span><button class="btn" id="copyAll">copy</button></nav>
<details id="more"><summary>more</summary><p id="deep">deep</p></details>
<section id="z2">zone two</section>
<p id="content"><a id="self" href="${URL_}#deep">voir la section</a> <a id="selfq" href="${URL_}?v=2#z2">ici</a> <a id="unknown" href="${URL_}#nowhere">ailleurs</a> <a id="other" href="http://127.0.0.1:4390/other.html#z2">other</a> <a id="own" href="#z2">own nav</a></p>
<script>window.BRAINSTORM_KEY="brainstorm:x.html";</script></body></html>`

// happy-dom lays nothing out: an element inside a closed details has no box, every other one has one
function layout(w: any, scrolled: any[]) {
  for (const el of w.document.querySelectorAll("*")) {
    const hidden = () => !!(el.closest("details") && !el.closest("details").open && el.tagName !== "SUMMARY" && el.tagName !== "DETAILS")
    el.getClientRects = () => (hidden() ? [] : [{}])
    el.getBoundingClientRect = () => (hidden() ? { width: 0, height: 0 } : { width: 10, height: 10, top: 0, left: 0 })
    el.scrollIntoView = () => scrolled.push(el)
  }
}

// Whether the page took the click, read once every listener has run; the test then cancels it, so happy-dom never
// navigates away to a page that does not exist
function click(w: any, a: Element) {
  // a click the drawer takes stops there and never reaches the window; one it leaves does, and is cancelled there
  let reached = false, before = false
  const last = (e: any) => { reached = true; before = e.defaultPrevented; e.preventDefault() }
  w.addEventListener("click", last)
  const ev = new w.MouseEvent("click", { bubbles: true, cancelable: true })
  a.dispatchEvent(ev)
  w.removeEventListener("click", last)
  return reached ? before : ev.defaultPrevented
}

/** The page served at x.html, its drawer holding one reply from me, rendered by the drawer itself. */
async function drawer(text: string) {
  const out = inject(BOARD, "/d/x.html", "1")
  const script = out.slice(out.lastIndexOf("<script>(function(){var D=") + 8, out.lastIndexOf("</script>"))
  const w = new Window({ url: URL_ }) as any
  w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
  const at = new Date().toISOString()
  const conv = [{ at, time: "21:43", who: "the agent", text }]
  const fetch = (u: string) => Promise.resolve({ ok: true, json: () => Promise.resolve(u.startsWith("/live/listeners") ? { listeners: [], staleMs: 1 } : u.startsWith("/live/replies") ? conv : { at: "" }), text: () => Promise.resolve("1") })
  const G = ["window", "document", "location", "localStorage", "fetch", "setInterval"]
  new Function(...G, script)(w, w.document, w.location, w.localStorage, fetch, () => 0)
  for (let i = 0; i < 5; i++) await Promise.resolve()
  await Bun.sleep(0)
  const scrolled: any[] = []
  layout(w, scrolled)
  const link = () => w.document.querySelector("#liveMsgs .me a") as HTMLAnchorElement
  return { w, d: w.document, scrolled, link }
}

describe("a link in my drawer reply to this page stays on it", () => {
  test("the board's own address with an anchor scrolls to it at the click, and opens no tab", async () => {
    const p = await drawer(`Regarde [voir la section](${URL_}#z2) pour la suite.`)
    expect(p.link().textContent).toBe("voir la section")
    // the markup keeps its new tab for every address; the click decides, once it knows the anchor is on the page
    expect(p.link().getAttribute("target")).toBe("_blank")
    expect(click(p.w, p.link())).toBe(true)
    expect(p.scrolled.at(-1).id).toBe("z2")
  })
  test("the same address with a query is still this page, and an anchor inside a closed details opens it first", async () => {
    const p = await drawer(`La suite est là : ${URL_}?v=2#deep.`)
    expect(p.link().getAttribute("href")).toBe(`${URL_}?v=2#deep`)
    expect(p.link().getAttribute("target")).toBe("_blank")
    expect(p.d.getElementById("more").open).toBe(false)
    expect(click(p.w, p.link())).toBe(true)
    expect(p.d.getElementById("more").open).toBe(true)
    expect(p.scrolled.at(-1).id).toBe("deep")
  })
  test("a relative #anchor renders without a new tab and scrolls in place", async () => {
    const p = await drawer("Voir [la zone deux](#z2).")
    expect(p.link().getAttribute("target")).toBeNull()
    expect(click(p.w, p.link())).toBe(true)
    expect(p.scrolled.at(-1).id).toBe("z2")
  })
  test("another page on the same origin keeps its new tab", async () => {
    const p = await drawer("[l'autre tableau](http://127.0.0.1:4390/other.html#z2)")
    expect(p.link().getAttribute("target")).toBe("_blank")
    expect(click(p.w, p.link())).toBe(false)
    expect(p.scrolled).toHaveLength(0)
  })
  test("the same path on another port is another page, and keeps its new tab", async () => {
    const p = await drawer("http://127.0.0.1:4391/x.html#z2")
    expect(p.link().getAttribute("target")).toBe("_blank")
    expect(click(p.w, p.link())).toBe(false)
    expect(p.scrolled).toHaveLength(0)
  })
  test("an anchor the page holds no element for does nothing harmful: no scroll, no toast", async () => {
    const p = await drawer(`[nulle part](${URL_}#nowhere)`)
    expect(click(p.w, p.link())).toBe(false)
    expect(p.scrolled).toHaveLength(0)
    expect(p.d.getElementById("liveToasts").textContent).toBe("")
  })
  test("the board's own address with a hash the page reads as a route keeps its new tab, with or without another query", async () => {
    // a meeting's moment and a map's level name no element: the page reads them on load, so they open as before
    for (const href of [`${URL_}#t=30`, `${URL_}?v=2#t=30`, `${URL_}#map-x/2`, `${URL_}?v=2#map-x/2`]) {
      const p = await drawer(`[le moment](${href})`)
      expect(p.link().getAttribute("href")).toBe(href)
      expect(p.link().getAttribute("target")).toBe("_blank")
      expect(click(p.w, p.link())).toBe(false)
      expect(p.scrolled).toHaveLength(0)
    }
  })
})

describe("a link in the board's own content to this page stays on it", () => {
  async function served() {
    const w = await runPage(inject(BOARD, "/d/x.html", "1"), URL_)
    const scrolled: any[] = []
    layout(w, scrolled)
    return { w, d: w.document, scrolled }
  }
  test("its own address with an anchor in a closed details opens the details and scrolls there", async () => {
    const p = await served()
    expect(click(p.w, p.d.getElementById("self"))).toBe(true)
    expect(p.d.getElementById("more").open).toBe(true)
    expect(p.scrolled.at(-1).id).toBe("deep")
    expect(p.w.location.hash).toBe("#deep")
  })
  test("with a query it is the same page", async () => {
    const p = await served()
    expect(click(p.w, p.d.getElementById("selfq"))).toBe(true)
    expect(p.scrolled.at(-1).id).toBe("z2")
  })
  test("another page, an unknown anchor and the page's own bare #nav keep their behaviour", async () => {
    const p = await served()
    for (const id of ["other", "unknown", "own"]) expect(click(p.w, p.d.getElementById(id))).toBe(false)
    expect(p.scrolled).toHaveLength(0)
  })
})

// A reload used to lose the questions tab. A page opened on a hash whose
// target is not showing goes to it a moment after load, switching tabs (NB.revealTab); a reload, or a return through Back
// and Forward, carries the hash of a link followed long before, and switching then took the reader off the tab they were on.
describe("a page opened on a hash whose target is not showing", () => {
  async function opened(nav: string) {
    const tabs: any[] = []
    const w = await runPage(inject(BOARD, "/d/x.html", "1"), `${URL_}#deep`, (w) => {
      w.performance.getEntriesByType = (t: string) => (t === "navigation" ? [{ type: nav }] : [])
      w.NB = { revealTab: (el: any) => { tabs.push(el.id); return false } }
    })
    const scrolled: any[] = []
    layout(w, scrolled)
    await Bun.sleep(450)
    return { w, tabs }
  }
  test("opened from a link or a typed address, it shows the tab that holds the target", async () => {
    expect((await opened("navigate")).tabs).toEqual(["deep"])
  })
  test("reloaded, or reached through Back and Forward, it leaves the tab the reader was on", async () => {
    for (const nav of ["reload", "back_forward"]) expect((await opened(nav)).tabs).toEqual([])
  })
})

describe("a Board.ts content link to the board itself", () => {
  test("renders with no new tab, and scrolls in place on the served page", async () => {
    const out = join(tmpdir(), "samepage-self.html")
    const src = "# T\n\n## Zone un\n\nVoir [voir la section](http://127.0.0.1:4390/samepage-self.html#z2) et [ailleurs](http://127.0.0.1:4390/other.html#z2).\n\n## Zone deux\n\nIci.\n"
    const html = buildBoard(parseBoard(src), { out, source: "samepage-self.md", noDiagrams: true })
    const w = await runPage(inject(html, out, "1"), "http://127.0.0.1:4390/samepage-self.html")
    const scrolled: any[] = []
    layout(w, scrolled)
    const self = [...w.document.querySelectorAll("a")].find((a: any) => a.textContent === "voir la section") as any
    const other = [...w.document.querySelectorAll("a")].find((a: any) => a.textContent === "ailleurs") as any
    expect(self.getAttribute("target")).toBeNull()
    expect(click(w, self)).toBe(true)
    expect(scrolled.at(-1).id).toBe("z2")
    expect(click(w, other)).toBe(false)
  })
})
