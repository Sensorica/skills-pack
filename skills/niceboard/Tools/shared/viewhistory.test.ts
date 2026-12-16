// NB.viewHistory: Back and Forward step through the view tabs a reader opened, by history state alone, never by the URL.
// The reader asked for the Back and Forward buttons to move between tabs.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Window } from "happy-dom"

const SRC = readFileSync(join(import.meta.dir, "viewhistory.js"), "utf8")

/** A page with the helper wired the way a template wires it: view() shows a tab, then notes it; apply is the history's way back. */
function page(url = "http://localhost/a.html") {
  const w = new Window({ url }) as any
  new Function("window", SRC)(w)
  const pushes: unknown[] = [], replaces: unknown[] = []
  const push = w.history.pushState.bind(w.history), replace = w.history.replaceState.bind(w.history)
  w.history.pushState = (s: unknown, t: string, u?: string) => { pushes.push(s); push(s, t, u) }
  w.history.replaceState = (s: unknown, t: string, u?: string) => { replaces.push(s); replace(s, t, u) }
  const shown: string[] = []
  const t = { shown, pushes, replaces, w, note: null as any, view(v: string) { shown.push(v); t.note(v) } }
  t.note = w.NB.viewHistory((v: string) => t.view(v))
  const pop = (state: unknown) => w.dispatchEvent(new w.PopStateEvent("popstate", { state }))
  return { ...t, pop }
}

describe("NB.viewHistory", () => {
  test("the first view replaces the entry the page loaded on, and pushes nothing", () => {
    const p = page()
    p.view("explore")
    expect(p.pushes).toEqual([])
    expect(p.replaces).toEqual([{ nbView: "explore" }])
  })

  test("a tab chosen by hand pushes one entry, and choosing the same tab again pushes none", () => {
    const p = page()
    p.view("explore"); p.view("codemap"); p.view("codemap")
    expect(p.pushes).toEqual([{ nbView: "codemap" }])
  })

  test("Back and Forward switch the view without pushing a new entry", () => {
    const p = page()
    p.view("explore"); p.view("codemap")
    p.shown.length = 0
    p.pop({ nbView: "explore" })
    expect(p.shown).toEqual(["explore"])
    p.pop({ nbView: "codemap" })
    expect(p.shown).toEqual(["explore", "codemap"])
    expect(p.pushes).toEqual([{ nbView: "codemap" }])
  })

  test("a tab chosen after going Back pushes again, from where the reader stands", () => {
    const p = page()
    p.view("a"); p.view("b"); p.pop({ nbView: "a" }); p.view("c")
    expect(p.pushes).toEqual([{ nbView: "b" }, { nbView: "c" }])
  })

  test("a popstate with no nbView is ignored: the hash and the maps keep their own", () => {
    const p = page()
    p.view("explore"); p.view("codemap")
    p.shown.length = 0
    p.pop(null); p.pop({}); p.pop({ other: 1 }); p.pop({ nbView: 3 })
    expect(p.shown).toEqual([])
    expect(p.pushes).toEqual([{ nbView: "codemap" }])
  })

  test("the URL and its hash never change", () => {
    const p = page("http://localhost/a.html#c-x")
    p.view("explore"); p.view("codemap"); p.pop({ nbView: "explore" })
    expect(p.w.location.href).toBe("http://localhost/a.html#c-x")
  })

  test("a state another script left on the entry is kept beside nbView", () => {
    const p = page()
    p.w.history.replaceState({ keep: 1 }, "")
    p.view("explore"); p.view("codemap")
    expect(p.replaces.at(-1)).toEqual({ keep: 1, nbView: "explore", nbScroll: 0 })
    expect(p.pushes).toEqual([{ keep: 1, nbView: "codemap" }])
  })
})

describe("NB.viewHistory keeps the reading place", () => {
  test("leaving a tab records where it was scrolled on its own entry, then pushes the new tab", () => {
    const p = page()
    p.view("explore")
    Object.defineProperty(p.w, "scrollY", { value: 1234, configurable: true })
    p.w.dispatchEvent(new p.w.Event("scroll"))
    // the switch hides a pane and the page jumps before the view is noted: the place kept is the one the reader left
    Object.defineProperty(p.w, "scrollY", { value: 40, configurable: true })
    p.view("codemap")
    expect(p.replaces.at(-1)).toEqual({ nbView: "explore", nbScroll: 1234 })
    expect(p.pushes).toEqual([{ nbView: "codemap" }])
  })

  test("Back to a tab scrolls back to where the reader left it", async () => {
    const p = page()
    const to: number[] = []
    p.w.scrollTo = (_x: number, y: number) => { to.push(y) }
    p.view("explore"); p.view("codemap")
    p.pop({ nbView: "explore", nbScroll: 1234 })
    await new Promise((r) => setTimeout(r, 100))
    expect(p.shown.at(-1)).toBe("explore")
    expect(to).toEqual([1234])
  })
})

describe("NB.viewHistory keeps the place as the reader scrolls", () => {
  test("the place is kept on the entry as the reader scrolls, so an entry left by a link the board does not handle still has it", async () => {
    const p = page()
    p.view("explore")
    Object.defineProperty(p.w, "scrollY", { value: 777, configurable: true })
    p.w.dispatchEvent(new p.w.Event("scroll"))
    await new Promise((r) => setTimeout(r, 250))
    expect(p.replaces.at(-1)).toEqual({ nbView: "explore", nbScroll: 777 })
  })
})

describe("NB.viewHistory shows where the reader landed", () => {
  test("a followed link is remembered on the entry it leaves, and Back makes it glow", async () => {
    const p = page()
    p.w.document.body.innerHTML = '<section id="s"><p>x</p><p><a href="#page-qa">QA</a></p></section><div data-page-id="qa">QA page</div>'
    p.view("explore")
    const link = p.w.document.querySelector("a")
    link.addEventListener("click", (e: any) => e.preventDefault())
    link.click()
    const st = p.replaces.at(-1) as any
    expect(st.nbAnchor).toBe("#s>p:nth-child(2)>a:nth-child(1)")
    await new Promise((r) => setTimeout(r, 500))
    expect(p.w.document.querySelector("[data-page-id=qa]").classList.contains("nb-anchored")).toBe(true)
    p.pop({ nbView: "explore", nbScroll: 10, nbAnchor: st.nbAnchor })
    await new Promise((r) => setTimeout(r, 100))
    expect(link.classList.contains("nb-anchored")).toBe(true)
  })
})
