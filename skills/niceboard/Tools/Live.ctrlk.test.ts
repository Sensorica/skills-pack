// Ctrl+K toggles the the agent drawer from wherever the focus is (demo#718).
// Why: the chat box is the live markdown box (shared/mdlive.js), a contenteditable that takes the textarea's place, so
// document.activeElement is that box and never the textarea; the close branch compared it with the textarea and never fired.
import { expect, test } from "bun:test"
import { Window } from "happy-dom"
import { inject } from "./Live.ts"
import { buildBoard, parseBoard } from "./Board.ts"
import { drawerGate } from "./shared/drawer-secret.ts"
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
drawerGate.enforce = false

const COMPILED = buildBoard(parseBoard("# Brain\n\n## Ideas\n\n```board-stickies\n- title: An idea\n```\n"), { out: "/tmp/x.html", source: "b.md", noDiagrams: true, noSketch: true })

function run(html: string) {
  const w = new Window({ url: "http://localhost/p.html?ephemeral", width: 1300, height: 900 }) as any
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  w.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]), text: () => Promise.resolve("1") })
  const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "globalThis", "setTimeout", "clearTimeout", "setInterval", "queueMicrotask"])
  const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
  w.BRAINSTORM_KEY = w.BRAINSTORM_KEY || "brainstorm:p.html"
  // the search bar is its own script of the page, loaded before the drawer's
  for (const m of html.matchAll(/<script id="chatsearch">\n([\s\S]*?)\n<\/script>/g)) new Function("window", "scope", "with (scope) {\n" + m[1] + "\n}")(w, scope)
  for (const m of html.matchAll(/<script(?: type="module")?>\n?([\s\S]*?)<\/script>/g)) new Function("window", "scope", "with (scope) {\n" + m[1] + "\n}")(w, scope)
  return w
}
const settle = () => new Promise((r) => setTimeout(r, 0))

async function page() {
  const w = run(inject(COMPILED, "/d/x.html", "1"))
  await settle()
  const d = w.document
  const tab = d.getElementById("liveTab")
  const ta = d.querySelector("#liveChat textarea")
  const press = (target: any, o: any = {}) => { const e = new w.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true, ...o }); target.dispatchEvent(e); return e }
  return { w, d, tab, ta, box: ta.__mdlive.box, open: () => tab.getAttribute("aria-expanded"), press }
}

test("Ctrl+K opens a closed drawer and puts the focus in the chat box", async () => {
  const t = await page()
  expect(t.open()).toBe("false")
  const e = t.press(t.d.body)
  expect(e.defaultPrevented).toBe(true)
  expect(t.open()).toBe("true")
  expect(t.d.activeElement).toBe(t.box)
})

test("Ctrl+K closes the open drawer while the chat box has the focus, and the next press opens it again", async () => {
  const t = await page()
  t.press(t.d.body)
  expect(t.open()).toBe("true")
  expect(t.d.activeElement).toBe(t.box)
  const closing = t.press(t.box)
  expect(closing.defaultPrevented).toBe(true)
  expect(t.open()).toBe("false")
  expect(t.d.activeElement).not.toBe(t.box)
  t.press(t.d.body)
  expect(t.open()).toBe("true")
})

test("Ctrl+K closes the open drawer when the focus is in the message list or on the board", async () => {
  const t = await page()
  t.press(t.d.body)
  const msgs = t.d.getElementById("liveMsgs")
  msgs.setAttribute("tabindex", "0"); msgs.focus()
  expect(t.d.activeElement).toBe(msgs)
  t.press(msgs)
  expect(t.open()).toBe("false")
  t.press(t.d.body)
  expect(t.open()).toBe("true")
  t.box.blur()
  t.press(t.d.body)
  expect(t.open()).toBe("false")
})

test("Cmd+K does the same, and Ctrl+Shift+K and Ctrl+Alt+K are left alone", async () => {
  const t = await page()
  t.press(t.d.body, { ctrlKey: false, metaKey: true })
  expect(t.open()).toBe("true")
  t.press(t.d.body, { shiftKey: true })
  t.press(t.d.body, { altKey: true })
  expect(t.open()).toBe("true")
  t.press(t.box, { ctrlKey: false, metaKey: true })
  expect(t.open()).toBe("false")
})

test("Ctrl+K with the search bar open closes the bar with the drawer, as Escape does, so the next open shows no old search", async () => {
  const t = await page()
  const find = t.d.getElementById("liveFind"), q = t.d.getElementById("liveFindQ")
  t.press(t.d.body)
  t.box.dispatchEvent(new t.w.KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true }))
  expect(find.hidden).toBe(false)
  q.value = "idea"
  q.dispatchEvent(new t.w.Event("input", { bubbles: true }))
  const closing = t.press(q)
  expect(closing.defaultPrevented).toBe(true)
  expect(t.open()).toBe("false")
  expect(find.hidden).toBe(true)
  expect(q.value).toBe("")
  t.press(t.d.body)
  expect(t.open()).toBe("true")
  expect(find.hidden).toBe(true)
  expect(q.value).toBe("")
})
