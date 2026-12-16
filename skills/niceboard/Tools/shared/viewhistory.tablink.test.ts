// An internal link to a target under a tab that is not showing switches to that tab, then scrolls to the target and flashes it.
// Asked in a board's drawer: clicking an internal link should switch tabs. The switch is NB.revealTab (shared/viewhistory.js): one handler for every template with tabs,
// so each family of them is held here: issues and implementation (one runtime), requirements, architecture and code explain.
import { describe, expect, test } from "bun:test"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildArchitecture } from "../architecture/Architecture.ts"
import { buildCodeExplain } from "../codeexplain/CodeExplain.ts"
import { buildImplementation } from "../implementation/Implementation.ts"
import { buildIssues } from "../issues/Issues.ts"
import { buildRequirements } from "../requirements/Requirements.ts"

const HERE = join(import.meta.dir, "..")
const SRC = readFileSync(join(import.meta.dir, "viewhistory.js"), "utf8")
const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms))
/** waits for what the page does on a timer (the scroll and the flash come a tick after the switch), however busy the machine is */
async function until(cond: () => boolean, ms = 4000) { const end = Date.now() + ms; while (!cond() && Date.now() < end) await tick(10); return cond() }
/** how the browser says the page was reached (PerformanceNavigationTiming.type), which happy-dom does not report itself */
function asNavigation(w: any, type: string) {
  w.performance.getEntriesByType = (t: string) => (t === "navigation" ? [{ type }] : [])
}

// ── the helper on its own page: two panels, the second hidden, and the buttons a template draws ──
function bare(hash = "", nav = "navigate") {
  const w = new Window({ url: `http://localhost/a.html${hash}` }) as any
  asNavigation(w, nav)
  w.document.write(`<body><div class="views"><button data-view="one" class="on">One</button><button data-view="two">Two</button></div>
    <section id="one"><p id="here">here</p><a id="to-two" href="#there">to two</a><a id="to-here" href="#here">to here</a><a id="mod" href="#there">m</a></section>
    <section id="two" hidden><div id="deep"><p id="there">there</p></div></section></body>`)
  const shown: string[] = []
  w.__scrolled = [] as string[]
  w.Element.prototype.scrollIntoView = function (this: any) { (this.ownerDocument.defaultView.__scrolled ??= []).push(this.id) }
  for (const b of w.document.querySelectorAll(".views button")) b.addEventListener("click", () => {
    shown.push(b.dataset.view)
    for (const x of ["one", "two"]) w.document.getElementById(x).hidden = x !== b.dataset.view
  })
  new Function("window", SRC)(w)
  return { w, d: w.document, shown }
}
const click = (w: any, el: any, init: any = {}) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, ...init }))

describe("NB.revealTab and the hash handler", () => {
  test("a link to a target in a hidden tab clicks that tab's button, scrolls to the target and flashes it", async () => {
    const { w, d, shown } = bare()
    click(w, d.getElementById("to-two"))
    expect(shown).toEqual(["two"])
    expect(d.getElementById("two").hidden).toBe(false)
    await until(() => w.__scrolled.length > 0)
    expect(w.__scrolled).toEqual(["there"])
    expect(d.getElementById("there").classList.contains("nb-anchored")).toBe(true)
  })

  test("a link to a target already showing switches nothing", async () => {
    const { w, d, shown } = bare()
    click(w, d.getElementById("to-here"))
    await tick()
    expect(shown).toEqual([])
    expect(d.getElementById("one").hidden).toBe(false)
  })

  test("a click with a modifier keeps the browser's meaning: no switch", () => {
    const { w, d, shown } = bare()
    click(w, d.getElementById("mod"), { ctrlKey: true }); click(w, d.getElementById("mod"), { shiftKey: true })
    expect(shown).toEqual([])
  })

  test("a page opened on a hash under a hidden tab shows that tab and goes to the target", async () => {
    const { w, d, shown } = bare("#there")
    await until(() => w.__scrolled.length > 0)
    expect(shown).toEqual(["two"])
    expect(w.__scrolled).toEqual(["there"])
    expect(d.getElementById("there").classList.contains("nb-anchored")).toBe(true)
  })

  // A reload used to lose the questions tab: a link followed earlier left its hash in the address, and a reload brought
  // it back and switched the reader off the tab they were on.
  test("a reload or a return through the history keeps the tab, whatever hash is still in the address", async () => {
    for (const nav of ["reload", "back_forward"]) {
      const { w, d, shown } = bare("#there", nav)
      await tick(150)
      expect(shown).toEqual([])
      expect(d.getElementById("two").hidden).toBe(true)
      expect(w.__scrolled).toEqual([])
    }
  })

  test("a hash that changes after the page loaded does the same", async () => {
    const { w, d, shown } = bare()
    w.location.hash = "#there"
    w.dispatchEvent(new w.Event("hashchange"))
    expect(shown).toEqual(["two"])
    await until(() => d.getElementById("there").classList.contains("nb-anchored"))
    expect(d.getElementById("there").classList.contains("nb-anchored")).toBe(true)
  })

  test("a role=tab button with aria-controls is the button for its panel when there is no .views bar", () => {
    const w = new Window({ url: "http://localhost/b.html" }) as any
    w.document.write(`<body><button role="tab" aria-controls="pa">A</button><div id="pa" hidden><i id="x">x</i></div></body>`)
    let hit = 0
    w.document.querySelector("button").addEventListener("click", () => { hit++; w.document.getElementById("pa").hidden = false })
    new Function("window", SRC)(w)
    expect(w.NB.revealTab(w.document.getElementById("x"))).toBe(true)
    expect(hit).toBe(1)
  })

  test("a target with no tab to show it is left alone, and a missing target never throws", async () => {
    const w = new Window({ url: "http://localhost/c.html#nope" }) as any
    w.document.write(`<body><div id="orphan" hidden><i id="y">y</i></div><a id="l" href="#nope">l</a><a id="m" href="#y">m</a></body>`)
    new Function("window", SRC)(w)
    expect(w.NB.revealTab(w.document.getElementById("y"))).toBe(false)
    click(w, w.document.getElementById("l")); click(w, w.document.getElementById("m"))
    await tick()
  })
})

// ── each template that has tabs, compiled and run ──
const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
/** The page in a DOM with its scripts run; `store` is another page's localStorage, so a reload keeps the tab it was left on. */
async function run(html: string, name: string, o: { hash?: string; store?: Record<string, string>; nav?: string } = {}) {
  const w = new Window({ url: `http://localhost/${name}.html${o.hash ?? ""}` }) as any
  asNavigation(w, o.nav ?? "navigate")
  for (const [k, v] of Object.entries(o.store ?? {})) w.localStorage.setItem(k, v)
  w.__scrolled = [] as string[]
  w.Element.prototype.scrollIntoView = function (this: any) { (this.ownerDocument.defaultView.__scrolled ??= []).push(this.id) }
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/(<svg[^>]*>)<style>[\s\S]*?<\/style>/g, "$1"))
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) {
    new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  }
  if (w.document.readyState === "loading") w.document.dispatchEvent(new w.Event("DOMContentLoaded"))
  // the page shows the hash's tab a tick after it loads; its scroll and flash come right behind
  if (o.hash && (o.nav ?? "navigate") === "navigate") { const id = o.hash.slice(1); await until(() => !w.document.getElementById(id)?.closest("[hidden]") && w.document.getElementById(id)?.classList.contains("nb-anchored")) } else await tick(150)
  return w
}
const stored = (w: any) => Object.fromEntries(Array.from({ length: w.localStorage.length }, (_, i) => w.localStorage.key(i)).map((k: string) => [k, w.localStorage.getItem(k)]))
const on = (d: any) => d.querySelector(".views button.on")?.dataset.view
const visible = (d: any, id: string) => !d.getElementById(id).closest("[hidden]")
const tab = (w: any, v: string) => click(w, w.document.querySelector(`.views [data-view="${v}"]`))
/** a link as a card's body, a drawer reply or the board's text holds one, put where the page shows it */
const link = (w: any, to: string) => { const a = w.document.createElement("a"); a.setAttribute("href", to); a.textContent = to; w.document.querySelector(".bar").appendChild(a); return a }

type Case = { name: string; html: () => string; start: string; away: string; inStart: string; inAway?: string }
const IMPL = "---\ntemplate: implementation\nrepo: acme/widgets\nboard: 3\ngh: off\n---\n# Build\n\n```board-epics\n- id: E1\n  title: First\n```\n\n```board-steps\n- id: R1\n  title: Step R1\n  epic: E1\n  kind: feature\n  size: S\n  depends_on: []\n  body: |\n    Body.\n```\n\n```board-questions\n- id: QP2\n  q: Which one?\n  context: A choice.\n  options:\n    - First\n    - Second\n  lean: 1\n  why: Because.\n```\n"
function cxRepo() {
  const dir = mkdtempSync(join(tmpdir(), "cx-tab-"))
  cpSync(join(HERE, "codeexplain/fixtures/repo"), dir, { recursive: true })
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
  git("init", "-q"); git("add", "."); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "fixture")
  mkdirSync(join(dir, ".local"))
  const text = readFileSync(join(HERE, "codeexplain/fixtures/sample.md"), "utf8").replace("sha: SHA", `sha: ${git("rev-parse", "HEAD")}`)
  writeFileSync(join(dir, ".local", "cx.md"), text)
  return buildCodeExplain(text, { out: join(dir, ".local", "cx.html"), source: "cx.md", sourcePath: join(dir, ".local", "cx.md"), noDiagrams: true })
}
const read = (p: string) => readFileSync(join(HERE, p), "utf8")
// inStart is an id on the tab the page opens on, inAway one on the other tab (the templates whose other tab has no id of its own have none)
const CASES: Case[] = [
  { name: "issues", html: () => buildIssues(read("issues/fixtures/widgets.md"), { out: join(tmpdir(), "i.html"), source: "i.md", noDiagrams: true }), start: "backlog", away: "questions", inStart: "iss-WI1", inAway: "q-Q1" },
  { name: "implementation", html: () => buildImplementation(IMPL, { out: join(tmpdir(), "impl.html"), source: "impl.md" }), start: "backlog", away: "questions", inStart: "iss-R1", inAway: "q-QP2" },
  { name: "requirements", html: () => buildRequirements(read("requirements/fixtures/sample.md"), { out: join(tmpdir(), "r.html"), source: "r.md" }), start: "table", away: "trace", inStart: "P1" },
  { name: "architecture", html: () => buildArchitecture(read("architecture/fixtures/sample.md"), { out: join(tmpdir(), "a.html"), source: "a.md", noDiagrams: true }), start: "arch", away: "trace", inStart: "AD1" },
  { name: "code explain", html: cxRepo, start: "explore", away: "codemap", inStart: "p-saving" },
]

for (const c of CASES) {
  describe(`${c.name}: a link switches to the tab that holds its target`, () => {
    let html = ""
    const slug = c.name.replace(/\W/g, "")
    const open = async (o: Parameters<typeof run>[2] = {}) => { html ||= c.html(); return run(html, slug, o) }

    test("from the other tab, a link to a target under the hidden tab shows that tab, scrolls to the target and flashes it", async () => {
      const w = await open(), d = w.document
      expect(on(d)).toBe(c.start)
      tab(w, c.away)
      expect(on(d)).toBe(c.away)
      expect(visible(d, c.inStart)).toBe(false)
      click(w, link(w, "#" + c.inStart))
      await until(() => d.getElementById(c.inStart).classList.contains("nb-anchored"))
      expect(on(d)).toBe(c.start)
      expect(visible(d, c.inStart)).toBe(true)
      expect(w.__scrolled).toContain(c.inStart)
      expect(d.getElementById(c.inStart).classList.contains("nb-anchored")).toBe(true)
    }, 120_000)

    test("a link whose target is on the tab already showing leaves the tab alone", async () => {
      const w = await open(), d = w.document
      expect(visible(d, c.inStart)).toBe(true)
      click(w, link(w, "#" + c.inStart))
      await tick()
      expect(on(d)).toBe(c.start)
    }, 120_000)

    test("the page opened on the hash, on the tab it was left on, shows the tab that holds the target", async () => {
      const left = await open(); tab(left, c.away)
      const w = await open({ hash: "#" + c.inStart, store: stored(left) }), d = w.document
      expect(JSON.stringify(stored(left))).toContain(c.away)
      expect(on(d)).toBe(c.start)
      expect(visible(d, c.inStart)).toBe(true)
      expect(w.__scrolled).toContain(c.inStart)
    }, 120_000)

    test("a reload with a followed link's hash still in the address keeps the tab it was left on, and saves no other", async () => {
      const left = await open(); tab(left, c.away)
      const before = JSON.stringify(stored(left))
      expect(before).toContain(c.away)
      const w = await open({ hash: "#" + c.inStart, store: stored(left), nav: "reload" }), d = w.document
      expect(on(d)).toBe(c.away)
      expect(visible(d, c.inStart)).toBe(false)
      expect(JSON.stringify(stored(w))).not.toContain(`"view":"${c.start}"`)
    }, 120_000)

    if (c.inAway) {
      test("forward: a link to a target under the other tab shows it, and the page opened on that hash does too", async () => {
        const w = await open(), d = w.document
        expect(visible(d, c.inAway!)).toBe(false)
        click(w, link(w, "#" + c.inAway))
        await until(() => d.getElementById(c.inAway!).classList.contains("nb-anchored"))
        expect(on(d)).toBe(c.away)
        expect(visible(d, c.inAway!)).toBe(true)
        expect(d.getElementById(c.inAway!).classList.contains("nb-anchored")).toBe(true)
        const o = await open({ hash: "#" + c.inAway })
        expect(on(o.document)).toBe(c.away)
        expect(visible(o.document, c.inAway!)).toBe(true)
      }, 120_000)
    }
  })
}
