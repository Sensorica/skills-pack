// A drawer link to this page moves within it; an id that two theme copies share resolves to the copy shown.
import { describe, expect, test } from "bun:test"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { inject } from "./Live.ts"
import { buildIssues } from "./issues/Issues.ts"
import { runPage } from "./shared/pintest.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`

const BOARD = `<!doctype html><html><head><title>t</title></head><body><nav class="bar"><span id="saved"></span><button class="btn" id="copyAll">copy</button></nav>
<details id="more"><summary>more</summary><p id="deep">deep</p></details>
<div class="mermaid-light"><svg><g id="my-svg-entity-PANNEAU-5"></g></svg></div><div class="mermaid-dark"><svg><g id="my-svg-entity-PANNEAU-5"></g></svg></div>
<section id="z2">zone two</section><div class="tab" hidden><p id="tabbed">in another tab</p></div>
<script>window.BRAINSTORM_KEY="brainstorm:x.html";</script></body></html>`

async function page(shown: "light" | "dark") {
  const w = await runPage(inject(BOARD, "/d/x.html", "1"), "http://127.0.0.1:4390/x.html")
  const d = w.document, scrolled: any[] = []
  // happy-dom lays nothing out: the copy of the current theme is the one with a box
  for (const el of d.querySelectorAll("*")) {
    const hidden = el.closest("[hidden]") || (el.closest(".mermaid-light") && shown === "dark") || (el.closest(".mermaid-dark") && shown === "light") || (el.closest("details") && !el.closest("details").open && el.tagName !== "SUMMARY" && el.tagName !== "DETAILS")
    el.getClientRects = () => (hidden ? [] : [{}])
    el.getBoundingClientRect = () => (hidden ? { width: 0, height: 0 } : { width: 10, height: 10, top: 0, left: 0 })
    el.scrollIntoView = () => scrolled.push(el)
  }
  const msgs = d.getElementById("liveMsgs")
  const click = (href: string, mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) => {
    msgs.innerHTML = `<div class="m me"><a href="${href}" target="_blank" rel="noopener">x</a></div>`
    const ev = new w.MouseEvent("click", { bubbles: true, cancelable: true, ...mods })
    msgs.querySelector("a").dispatchEvent(ev)
    return ev.defaultPrevented
  }
  return { w, d, scrolled, click }
}

describe("a drawer link to this page moves within it", () => {
  test("an absolute link to this page and a relative #id scroll in place, open no tab, and set the hash", async () => {
    const p = await page("dark")
    expect(p.click("http://127.0.0.1:4390/x.html#z2")).toBe(true)
    expect(p.scrolled.at(-1).id).toBe("z2")
    expect(p.w.location.hash).toBe("#z2")
    expect(p.click("#z2")).toBe(true)
  })
  test("an id two theme copies share resolves to the copy shown, in dark and in light", async () => {
    for (const shown of ["dark", "light"] as const) {
      const p = await page(shown)
      expect(p.click("http://127.0.0.1:4390/x.html#my-svg-entity-PANNEAU-5")).toBe(true)
      expect(p.scrolled.at(-1).closest(`.mermaid-${shown}`)).not.toBeNull()
    }
  })
  test("a target inside a closed details is revealed first", async () => {
    const p = await page("dark")
    expect(p.click("#deep")).toBe(true)
    expect(p.d.getElementById("more").open).toBe(true)
  })
  test("a link to another board, outside, or to code keeps its behaviour", async () => {
    const p = await page("dark")
    expect(p.click("http://127.0.0.1:4390/other.html#z2")).toBe(false)
    expect(p.click("https://github.com/x#z2")).toBe(false)
    expect(p.click("#f=src/a.ts:3")).toBe(false)
  })
  test("a hash the page holds no element for is the page's own route, and the click goes through untouched", async () => {
    // a meeting's moment, a map's level, a PR board's tab: each page reads these itself, on load or on hashchange
    const p = await page("dark")
    for (const h of ["#t=754", "http://127.0.0.1:4390/x.html#t=754", "http://127.0.0.1:4390/x.html#map-core/2", "#plan", "#overview", "#nowhere"]) expect(p.click(h)).toBe(false)
    expect(p.scrolled).toHaveLength(0)
    expect(p.d.getElementById("liveToasts").textContent).toBe("")
  })
  test("a link to an element moves the page's hash the way a click on a hash does, so its hashchange routes still run", async () => {
    const p = await page("dark")
    let changed = 0
    p.w.addEventListener("hashchange", () => changed++)
    // in a browser replaceState fires no hashchange, where happy-dom fires one: a page that only replaced its hash must fail here
    p.w.history.replaceState = () => {}
    expect(p.click("#z2")).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(p.w.location.hash).toBe("#z2")
    expect(changed).toBe(1)
  })
  test("a click with a modifier keeps the browser's meaning: a new tab or a window, no scroll", async () => {
    const p = await page("dark")
    for (const mods of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) expect(p.click("#z2", mods)).toBe(false)
    expect(p.scrolled).toHaveLength(0)
  })
  test("a target the page holds but does not show says so, and is never called missing", async () => {
    const p = await page("dark")
    expect(p.click("#tabbed")).toBe(true)
    const said = p.d.getElementById("liveToasts").textContent
    expect(said).toContain("not shown: #tabbed")
    expect(said).not.toContain("not on this page")
  })
})

// The issues board names each row `iss-<id>` and opens its panel from that hash: a drawer link to a row opens it.
const ISSUE = (id: string) => `- id: ${id}\n  title: Issue ${id}\n  epic: E1\n  kind: feature\n  size: S\n  depends_on: []\n  body: |\n    Body of ${id}.\n`
const ISSUES = "---\ntemplate: issues\nrepo: acme/widgets\nboard: 3\nparent: 10\n---\n# T\n\nIntro.\n\n```board-epics\n- id: E1\n  title: First\n```\n\n```board-issues\n" + ISSUE("I1") + ISSUE("I2") + "```\n"
describe("a drawer link to an issue of the board", () => {
  test("opens that issue's panel, as the same hash does when the page opens on it", async () => {
    const html = inject(buildIssues(ISSUES, { out: join(tmpdir(), "links-issues.html"), source: "issues.md", noDiagrams: true }), "/d/links-issues.html", "1")
    const w = await runPage(html, "http://127.0.0.1:4390/links-issues.html")
    const d = w.document
    for (const el of d.querySelectorAll("*")) { el.getClientRects = () => [{}]; el.getBoundingClientRect = () => ({ width: 10, height: 10, top: 0, left: 0 }); el.scrollIntoView = () => {} }
    const msgs = d.getElementById("liveMsgs")
    msgs.innerHTML = '<div class="m me"><a href="http://127.0.0.1:4390/links-issues.html#iss-I2" target="_blank" rel="noopener">I2</a></div>'
    expect(d.getElementById("panel").hidden).toBe(true)
    msgs.querySelector("a").dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    await new Promise((r) => setTimeout(r, 20))
    expect(d.getElementById("panel").hidden).toBe(false)
    expect(d.querySelector("#panel h3").textContent).toContain("Issue I2")
  })

  // the link's hash and the panel can part: the panel opens from the hash, but opening and closing it by hand never touch the hash
  async function issuesPage() {
    const html = inject(buildIssues(ISSUES, { out: join(tmpdir(), "links-issues.html"), source: "issues.md", noDiagrams: true }), "/d/links-issues.html", "1")
    const w = await runPage(html, "http://127.0.0.1:4390/links-issues.html")
    const d = w.document
    for (const el of d.querySelectorAll("*")) { el.getClientRects = () => [{}]; el.getBoundingClientRect = () => ({ width: 10, height: 10, top: 0, left: 0 }); el.scrollIntoView = () => {} }
    const followLink = async (id: string) => {
      d.getElementById("liveMsgs").innerHTML = `<div class="m me"><a href="http://127.0.0.1:4390/links-issues.html#iss-${id}" target="_blank" rel="noopener">${id}</a></div>`
      d.querySelector("#liveMsgs a").dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
      await new Promise((r) => setTimeout(r, 20))
    }
    const shown = () => (d.getElementById("panel").hidden ? null : d.querySelector("#panel h3").textContent)
    return { w, d, followLink, shown }
  }
  test("the same link again opens the panel after it was closed by hand", async () => {
    const p = await issuesPage()
    await p.followLink("I2")
    expect(p.shown()).toContain("Issue I2")
    p.d.querySelector("#panel [data-close]").dispatchEvent(new p.w.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(p.shown()).toBeNull()
    await p.followLink("I2")
    expect(p.shown()).toContain("Issue I2")
  })
  test("the same link again brings the panel back to that issue after another row was opened", async () => {
    const p = await issuesPage()
    await p.followLink("I2")
    p.d.getElementById("iss-I1").dispatchEvent(new p.w.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(p.shown()).toContain("Issue I1")
    await p.followLink("I2")
    expect(p.shown()).toContain("Issue I2")
  })
})
