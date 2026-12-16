// Quick search in the the agent drawer's conversation. The field sits in the drawer's header; Ctrl+F, or / outside a box, opens it while the
// drawer has focus; Escape closes it before it closes the drawer; typing highlights both sides of the conversation, loose on
// case and accents; the count reads "3 / 12"; Enter and Shift+Enter step through the matches. The module is shared/chatsearch.js.
import { PLACE_JS } from "./shared/place.ts"
import { expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import { inject } from "./Live.ts"
import { drawerGate } from "./shared/drawer-secret.ts"
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
drawerGate.enforce = false

const SRC = "# Facts\n\n## The thread\n\n```board-stickies\n- title: A fact\n  kind: fact\n```\n"
const dir = mkdtempSync(join(tmpdir(), "chatsearch-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const html = buildBoard(parseBoard(SRC), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "CustomEvent", "navigator"]

const MESSAGES: any[] = [
  { at: "2026-11-20T21:00:00.000Z", time: "21:00", who: "me", text: "La **décision** est prise.\n\n> une DÉCISION citée\n\n- un point\n- un autre" },
  { at: "2026-11-20T21:01:00.000Z", time: "21:01", who: "you", text: "ma decision a moi, et rien d'autre" },
  { at: "2026-11-20T21:02:00.000Z", time: "21:02", who: "me", text: "Tout va bien." },
]

async function drawer(messages = MESSAGES) {
  const page = inject(html, "f.html", "v1")
  const w = new Window({ url: "http://localhost/f.html" }) as any
  w.document.write(page.replace(/<script[\s\S]*?<\/script>/g, ""))
  w.BRAINSTORM_KEY = "brainstorm:f.html"
  const jumps: any[] = []
  w.HTMLElement.prototype.scrollIntoView = function (this: any) { jumps.push(this) }
  const dialogs: string[] = []
  for (const k of ["alert", "confirm", "prompt"]) w[k] = () => { dialogs.push(k); return null }
  const run = (code: string) => new Function(...GLOBALS, code)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  const fetch = (u: string) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(u.startsWith("/live/replies") ? messages.slice() : u.startsWith("/live/listeners") ? { listeners: [] } : {}), text: () => Promise.resolve("") })
  w.fetch = fetch
  const scripts = [...page.matchAll(/<script id="mdclient">\n([\s\S]*?)\n<\/script>/g)].map((m) => m[1]!)
  run(scripts[0]!)
  const cs = page.match(/<script id="chatsearch">\n([\s\S]*?)\n<\/script>/)
  if (cs) run(cs[1]!)
  run(PLACE_JS + "\n" + page.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!)
  const ticks: Array<() => void> = []
  const live = page.slice(page.lastIndexOf("<script>(function(){var D=") + 8, page.lastIndexOf("</script>"))
  new Function("window", "document", "location", "localStorage", "fetch", "setInterval", live)(w, w.document, w.location, w.localStorage, fetch, (f: () => void) => { ticks.push(f); return 0 })
  const settle = async () => { for (let i = 0; i < 6; i++) { for (let j = 0; j < 8; j++) await Promise.resolve(); await Bun.sleep(0) } }
  await settle()
  const d = w.document
  const key = (target: any, k: string, o: any = {}) => { const e = new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); target.dispatchEvent(e); return e }
  return { w, d, jumps, dialogs, ticks, settle, key, find: d.querySelector("#liveSay header #liveFind"), q: d.getElementById("liveFindQ"), n: d.getElementById("liveFindN"), msgs: d.getElementById("liveMsgs"), box: d.getElementById("liveSay"), ta: d.querySelector("#liveChat textarea"), tab: d.getElementById("liveTab") }
}
const type = (t: any, w: any, v: string) => { t.q.value = v; t.q.dispatchEvent(new w.Event("input", { bubbles: true })) }

test("the search field is part of the drawer's header, hidden until asked for, with a button to ask", async () => {
  const t = await drawer()
  expect(t.find).not.toBeNull()
  expect(t.find.hidden).toBe(true)
  expect(t.d.querySelector("#liveSay header .s")).not.toBeNull()
  // the step buttons belong to the search bar inside the header, never loose in it (compared as html: a failed match on a
  // happy-dom element makes bun print the whole page's object graph, minutes and gigabytes, and then drop the failure)
  expect(t.d.querySelector("#liveSay header > #liveFindPrev")?.outerHTML ?? null).toBeNull()
  expect(t.find.querySelector("#liveFindPrev")).not.toBeNull()
  expect(t.find.querySelector("#liveFindNext")).not.toBeNull()
})

test("the header button, and Ctrl+F while the drawer has focus (even in the chat box), open it and focus the field; the browser's own Ctrl+F is kept back", async () => {
  const t = await drawer()
  t.tab.click(); await t.settle()
  t.d.querySelector("#liveSay header .s").click()
  expect(t.find.hidden).toBe(false)
  expect(t.d.activeElement).toBe(t.q)
  t.find.hidden = true
  t.ta.focus()
  const e = t.key(t.ta, "f", { ctrlKey: true })
  expect(e.defaultPrevented).toBe(true)
  expect(t.find.hidden).toBe(false)
  expect(t.d.activeElement).toBe(t.q)
})

test("/ opens it when the focus is in the drawer but not in a box, and types a slash in the chat box as before", async () => {
  const t = await drawer()
  t.tab.click(); await t.settle()
  t.ta.focus()
  const typed = t.key(t.ta, "/")
  expect(typed.defaultPrevented).toBe(false)
  expect(t.find.hidden).toBe(true)
  t.msgs.setAttribute("tabindex", "-1"); t.msgs.focus()
  const e = t.key(t.msgs, "/")
  expect(e.defaultPrevented).toBe(true)
  expect(t.find.hidden).toBe(false)
  expect(t.d.activeElement).toBe(t.q)
})

test("Ctrl+F and / do nothing when the focus is outside the drawer", async () => {
  const t = await drawer()
  t.tab.click(); await t.settle()
  t.d.body.focus()
  expect(t.key(t.d.body, "f", { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(t.key(t.d.body, "/").defaultPrevented).toBe(false)
  expect(t.find.hidden).toBe(true)
})

test("Escape closes the search first, clears its marks, and only a second Escape closes the drawer", async () => {
  const t = await drawer()
  t.tab.click(); await t.settle()
  t.d.querySelector("#liveSay header .s").click()
  type(t, t.w, "decision")
  expect(t.msgs.querySelectorAll("mark.nbs-hit").length).toBe(3)
  t.key(t.q, "Escape")
  expect(t.find.hidden).toBe(true)
  expect(t.msgs.querySelectorAll("mark").length).toBe(0)
  expect(t.box.classList.contains("open")).toBe(true)
  t.key(t.d.body, "Escape")
  expect(t.box.classList.contains("open")).toBe(false)
})

test("typing highlights both sides, « decision » finds « décision » and « DÉCISION », and the count reads 1 / 3", async () => {
  const t = await drawer()
  t.tab.click(); await t.settle()
  t.d.querySelector("#liveSay header .s").click()
  type(t, t.w, "decision")
  const marks = [...t.msgs.querySelectorAll("mark.nbs-hit")]
  expect(marks.map((m: any) => m.textContent)).toEqual(["décision", "DÉCISION", "decision"])
  expect(t.msgs.querySelectorAll(".m.me mark").length).toBe(2)
  expect(t.msgs.querySelectorAll(".m.you mark").length).toBe(1)
  expect(t.n.textContent).toBe("1 / 3")
})

test("the highlight never breaks the markdown: the bold, the blockquote and the list are where they were", async () => {
  const t = await drawer()
  t.tab.click(); await t.settle()
  const before = [...t.msgs.querySelectorAll("*")].map((e: any) => e.tagName).join()
  t.d.querySelector("#liveSay header .s").click()
  type(t, t.w, "decision")
  expect([...t.msgs.querySelectorAll("*")].filter((e: any) => e.tagName !== "MARK").map((e: any) => e.tagName).join()).toBe(before)
  expect(t.msgs.querySelector("strong mark, b mark")).not.toBeNull()
  expect(t.msgs.querySelector("blockquote mark")).not.toBeNull()
  expect(t.msgs.querySelectorAll("ul li").length).toBe(2)
  type(t, t.w, "")
  expect([...t.msgs.querySelectorAll("*")].map((e: any) => e.tagName).join()).toBe(before)
})

test("Enter steps to the next match and Shift+Enter to the previous, each scrolled into view, and wraps", async () => {
  const t = await drawer()
  t.tab.click(); await t.settle()
  t.d.querySelector("#liveSay header .s").click()
  type(t, t.w, "decision")
  const hits = [...t.msgs.querySelectorAll("mark.nbs-hit")]
  expect(t.msgs.querySelector("mark.nbs-cur")).toBe(hits[0])
  expect(t.key(t.q, "Enter").defaultPrevented).toBe(true)
  expect(t.n.textContent).toBe("2 / 3")
  expect(t.msgs.querySelector("mark.nbs-cur")).toBe(hits[1])
  expect(t.jumps[t.jumps.length - 1]).toBe(hits[1])
  t.key(t.q, "Enter"); t.key(t.q, "Enter")
  expect(t.n.textContent).toBe("1 / 3")
  t.key(t.q, "Enter", { shiftKey: true })
  expect(t.n.textContent).toBe("3 / 3")
  expect(t.jumps[t.jumps.length - 1]).toBe(hits[2])
  t.d.getElementById("liveFindNext").click()
  expect(t.n.textContent).toBe("1 / 3")
  t.d.getElementById("liveFindPrev").click()
  expect(t.n.textContent).toBe("3 / 3")
})

test("a message that arrives while the search is open is highlighted too, and the reader's place in the matches is kept", async () => {
  const msgs = MESSAGES.slice()
  const t = await drawer(msgs)
  t.tab.click(); await t.settle()
  t.d.querySelector("#liveSay header .s").click()
  type(t, t.w, "decision")
  t.key(t.q, "Enter")
  msgs.push({ at: "2026-11-20T21:03:00.000Z", time: "21:03", who: "me", text: "une autre décision" })
  for (const f of t.ticks) f()
  await t.settle()
  expect(t.msgs.querySelectorAll("mark.nbs-hit").length).toBe(4)
  expect(t.n.textContent).toBe("2 / 4")
})

test("the search keeps nothing in localStorage and calls no native dialog; it does not touch the chat box draft", async () => {
  const t = await drawer()
  t.tab.click(); await t.settle()
  const keys = () => Array.from({ length: t.w.localStorage.length }, (_, i) => t.w.localStorage.key(i)).join("|")
  const was = keys()
  t.d.querySelector("#liveSay header .s").click()
  type(t, t.w, "decision")
  t.key(t.q, "Enter")
  expect(keys()).toBe(was)
  expect(keys()).not.toContain("decision")
  expect(t.dialogs).toEqual([])
  expect(t.ta.value).toBe("")
})
