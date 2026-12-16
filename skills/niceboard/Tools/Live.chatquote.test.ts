// The drawer chat draws a message, the reader's and the session's, through the board's markdown renderer and the allowlist of a reply's
// Preview (shared/mdcore.ts, shared/mdclient.ts): a quote is a blockquote, a list a list, a line break stays. A message
// stored with its quote HTML-escaped, or with the doubled form an older drawer wrote, is drawn as the one quote it was.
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
const dir = mkdtempSync(join(tmpdir(), "chatquote-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const html = buildBoard(parseBoard(SRC), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "CustomEvent", "navigator"]

const MESSAGES = [
  { at: "2026-11-19T21:29:00.000Z", time: "21:29", who: "me", text: "> 2) The Keep mine bar should only appear when this browser holds text.\n\nSecond paragraph,\nsame paragraph, next line.\n\n- one\n- two\n\n1. first\n2. second" },
  { at: "2026-11-19T21:30:00.000Z", time: "21:30", who: "you", text: "&gt; 2) The Keep mine bar should only appear when this browser holds text.\n\nstored escaped" },
  { at: "2026-11-19T21:31:00.000Z", time: "21:31", who: "you", text: "[2) The Keep mine bar should only appear when this browser…](/f.html#liveMsgs)\n\n> 2) The Keep mine bar should only appear when this browser holds text.\n\nthe doubled form" },
  { at: "2026-11-19T21:32:00.000Z", time: "21:32", who: "you", text: "> 2) The Keep mine bar [↩ the agent 21:29](#liveMsg-20261119212900000)\n\nthe quote with its link" },
  { at: "2026-11-19T21:34:00.000Z", time: "21:34", who: "you", text: "look at this\n[image: shot.png](attachments/shot.png)\n> a quote after it" },
  { at: "2026-11-19T21:33:00.000Z", time: "21:33", who: "me", text: '<script>window.__x=1</script> <img src=x onerror="window.__x=2"> [m](javascript:alert(1)) [ok](https://example.com/p)' },
]

async function drawer() {
  const page = inject(html, "f.html", "v1")
  const w = new Window({ url: "http://localhost/f.html" }) as any
  w.document.write(page.replace(/<script[\s\S]*?<\/script>/g, ""))
  w.BRAINSTORM_KEY = "brainstorm:f.html"
  const run = (code: string) => new Function(...GLOBALS, code)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  const fetch = (u: string) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(u.startsWith("/live/replies") ? MESSAGES : u.startsWith("/live/listeners") ? { listeners: [] } : {}), text: () => Promise.resolve("v1") })
  w.fetch = fetch
  const scripts = [...page.matchAll(/<script id="mdclient">\n([\s\S]*?)\n<\/script>/g)].map((m) => m[1]!)
  expect(scripts.length).toBe(1)
  run(scripts[0]!)
  run(PLACE_JS + "\n" + page.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!)
  const live = page.slice(page.lastIndexOf("<script>(function(){var D=") + 8, page.lastIndexOf("</script>"))
  new Function("window", "document", "location", "localStorage", "fetch", "setInterval", live)(w, w.document, w.location, w.localStorage, fetch, () => 0)
  for (let i = 0; i < 6; i++) { for (let j = 0; j < 8; j++) await Promise.resolve(); await Bun.sleep(0) }
  return w
}
const text = (el: any) => String(el.textContent).replace(/\s+/g, " ").trim()

test("the session's message is drawn as markdown: a blockquote, paragraphs with their line break, a bullet list and a numbered one", async () => {
  const w = await drawer()
  const m = w.document.querySelectorAll("#liveMsgs .m")[0]
  expect(m.querySelector("blockquote")).not.toBeNull()
  // CommonMark reads "2) The Keep..." as an ordered list item numbered 2, inside the quote, as a forge does
  expect(text(m.querySelector("blockquote"))).toBe("The Keep mine bar should only appear when this browser holds text.")
  expect(m.querySelector("blockquote ol")?.getAttribute("start")).toBe("2")
  expect(m.innerHTML).not.toContain("&gt;")
  expect(m.querySelectorAll("ul li").length).toBe(2)
  expect([...m.querySelectorAll("ol li")].filter((li: any) => !li.closest("blockquote")).length).toBe(2)
  expect([...m.querySelectorAll("p")].some((p: any) => text(p).startsWith("Second paragraph"))).toBe(true)
  expect(m.innerHTML).toContain("Second paragraph,<br>")
})

test("the reader's message goes through the same renderer, and a quote the reader stored HTML-escaped is the quote it was meant to be", async () => {
  const w = await drawer()
  const m = w.document.querySelectorAll("#liveMsgs .m")[1]
  expect(m.classList.contains("you")).toBe(true)
  expect(text(m.querySelector("blockquote"))).toBe("The Keep mine bar should only appear when this browser holds text.")
  expect(m.querySelector("blockquote ol")?.getAttribute("start")).toBe("2")
  expect(text(m)).not.toContain("&gt;")
  expect(text(m)).toContain("stored escaped")
})

test("the doubled form an older drawer wrote is one quote: the conversation link line is gone, the words show once", async () => {
  const w = await drawer()
  const m = w.document.querySelectorAll("#liveMsgs .m")[2]
  expect(m.querySelectorAll("blockquote").length).toBe(1)
  expect(text(m).split("The Keep mine bar").length - 1).toBe(1)
  expect(m.querySelector('a[href$="#liveMsgs"]')).toBeNull()
  expect(text(m)).toContain("the doubled form")
})

test("each message has an id of its own, and a quote's ↩ link points at that message and stays in the page", async () => {
  const w = await drawer()
  const ids = [...w.document.querySelectorAll("#liveMsgs .m")].map((m: any) => m.id)
  expect(ids).toEqual(["liveMsg-20261119212900000", "liveMsg-20261119213000000", "liveMsg-20261119213100000", "liveMsg-20261119213200000", "liveMsg-20261119213400000", "liveMsg-20261119213300000"])
  const a = w.document.querySelectorAll("#liveMsgs .m")[3].querySelector("blockquote a")
  expect(a.getAttribute("href")).toBe("#liveMsg-20261119212900000")
  expect(a.getAttribute("target")).toBeNull()
  expect(a.textContent).toBe("↩ the agent 21:29")
  expect(w.document.getElementById("liveMsg-20261119212900000")).not.toBeNull()
})

test("the allowlist holds in the chat: a script, a handler and a javascript: link are text, a http(s) link is a link", async () => {
  const w = await drawer()
  const m = w.document.querySelectorAll("#liveMsgs .m")[5]
  expect(m.querySelector("script, img, style, iframe")).toBeNull()
  for (const el of m.querySelectorAll("*")) for (const a of el.getAttributeNames()) expect(/^on/i.test(a) || a === "style").toBe(false)
  expect(text(m)).toContain("<script>window.__x=1</script>")
  expect(m.querySelector('a[href^="javascript"]')).toBeNull()
  expect(m.querySelector('a[href="https://example.com/p"]')).not.toBeNull()
  expect(w.__x).toBeUndefined()
})

test("pressing the ↩ of a quote is the page's own in-page link: it goes to that message, and no new tab opens", async () => {
  const w = await drawer()
  const a = w.document.querySelectorAll("#liveMsgs .m")[3].querySelector("blockquote a")
  const ev = new w.MouseEvent("click", { bubbles: true, cancelable: true })
  a.dispatchEvent(ev)
  expect(ev.defaultPrevented).toBe(true)
  expect(a.getAttribute("target")).toBeNull()
})

test("a line that carries a file keeps its marker as text for attach-client.js, and a quote after it is still a quote", async () => {
  const w = await drawer()
  const m = w.document.getElementById("liveMsg-20261119213400000")
  expect(m.textContent).toContain("[image: shot.png](attachments/shot.png)")
  expect(m.querySelector("a")).toBeNull()
  expect(m.querySelector("blockquote")).not.toBeNull()
})
