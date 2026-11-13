// #232: pins on every board by default, as every board is live.
// The steps every template's pins test runs (each template calls pinCases from its own <template>.pins.test.ts): a pin can be placed on a keyed part of the page, it finds that
// part again after a rebuild, and it leaves with Send. Then `pins: off` takes them away. The module itself is tested in
// shared/pins.test.ts, the brainstorm and the architecture boards in their own suites.
import { describe, expect, test } from "bun:test"
import { tmpdir } from "node:os"
import { join } from "node:path"

/** The page in a DOM with its inline scripts run, its storage seeded by `pre`. */
export async function runPage(html: string, url: string, pre?: (w: any) => void) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url }) as any
  pre?.(w)
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  // a page that reads the viewport through matchMedia (the PR board) gets a quiet one
  const mm = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  w.matchMedia = mm
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS", "matchMedia"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((m) => m[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x }, mm)
  return w
}

const press = (w: any, key: string) => w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
const click = (w: any, el: any) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
const pop = (w: any) => w.document.getElementById("pinpop")
function comment(w: any, el: any, text: string) {
  press(w, "Escape"); press(w, "c"); click(w, el)
  const b = pop(w).querySelector("textarea"); b.value = text; b.dispatchEvent(new w.Event("input", { bubbles: true }))
  b.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
}

export type Case = {
  name: string
  build: (src: string, out: string) => string
  src: string
  /** what to click, and the key the pin must carry */
  target: string
  key: string
  /** a block of prose to pin too, when the template has prose */
  prose?: { target: string; key: RegExp }
}

/** The three steps on one template: place and key, rebuild and find again with Send, then `pins: off`. */
export function pinCases(c: Case) { describe(`pins on the ${c.name} board (#232)`, () => {
  const out = join(tmpdir(), `pins-${c.name}.html`)
  const url = `http://localhost/pins-${c.name}.html`
  const KEY = `brainstorm:pins-${c.name}.html:v1`
  const html = () => c.build(c.src, out)
  const state = (w: any) => JSON.parse(w.localStorage.getItem(KEY))

  test("the bar carries comment on… with its c key, and a click pins a comment keyed by the template's own id", async () => {
    const w = await runPage(html(), url)
    expect(w.document.querySelector(".bar #pinMode kbd").textContent).toBe("c")
    expect(w.document.getElementById("errsMsg")?.textContent ?? "").toBe("")
    const el = w.document.querySelector(c.target)
    comment(w, el, "is this testable?")
    const pins = state(w).pins
    expect(pins).toHaveLength(1)
    expect(pins[0].a.key.startsWith(c.key)).toBe(true)
    expect(pins[0].text).toBe("is this testable?")
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(1)
    if (c.prose) {
      comment(w, w.document.querySelector(c.prose.target), "and this paragraph?")
      expect(state(w).pins[1].a.key).toMatch(c.prose.key)
    }
  })

  test("after a rebuild each pin finds its element again, nothing goes to the tray, and Send carries them", async () => {
    const w1 = await runPage(html(), url)
    comment(w1, w1.document.querySelector(c.target), "is this testable?")
    if (c.prose) comment(w1, w1.document.querySelector(c.prose.target), "and this paragraph?")
    const kept = w1.localStorage.getItem(KEY)
    const w = await runPage(html(), url, (x) => x.localStorage.setItem(KEY, kept))
    const pins = state(w).pins
    expect(pins.every((p: any) => !p.moved)).toBe(true)
    expect(w.document.querySelectorAll("#pins .pin")).toHaveLength(pins.length)
    const md = w.brainstormAnswers()
    expect(md).toContain("### Comments I pinned on the board")
    expect(md).toContain("is this testable?")
    const items = w.brainstormItems().filter((i: any) => i.key.startsWith("p:"))
    expect(items.map((i: any) => i.text)).toContain("is this testable?")
    // once a send took them, they are not carried again
    w.brainstormTake(items)
    expect(w.brainstormItems().filter((i: any) => i.key.startsWith("p:"))).toEqual([])
    // and a page whose only comments were taken has nothing to copy
    expect(w.brainstormAnswers()).not.toContain("Already received")
    // and what was taken stays taken after a reload
    const after = w.localStorage.getItem(KEY)
    const w2 = await runPage(html(), url, (x) => x.localStorage.setItem(KEY, after))
    expect(w2.brainstormItems().filter((i: any) => i.key.startsWith("p:"))).toEqual([])
  })

  test("`pins: off` in the frontmatter takes them away", async () => {
    const off = c.src.replace(/^---\n/, "---\npins: off\n")
    const w = await runPage(c.build(off, out), url)
    expect(w.document.getElementById("pinMode")).toBeNull()
    expect(w.document.getElementById("pinpop")).toBeNull()
    expect(w.document.getElementById("errsMsg")?.textContent ?? "").toBe("")
    press(w, "c")
    expect(w.document.body.classList.contains("picking")).toBe(false)
  })
}) }
