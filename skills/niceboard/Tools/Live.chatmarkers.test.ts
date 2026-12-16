// What the drawer chat's markdown reaches and what it must not: a file or zone marker is decorated wherever it stands in a
// message, and only as text (never by rewriting the message's html, so an attribute cannot carry one); code is left as written;
// a remote image is a link and never loads; a protocol-relative link is no link.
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
const dir = mkdtempSync(join(tmpdir(), "chatmarkers-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const html = buildBoard(parseBoard(SRC), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "CustomEvent", "navigator"]

const MESSAGES = [
  { at: "2026-11-19T21:29:00.000Z", time: "21:29", who: "me", text: '![p](pic.png "AAA [image: NAME](attachments/a.png) <img src=x onerror=window.__x=1>")\n[image: real.png](attachments/real.png)' },
  { at: "2026-11-19T21:30:00.000Z", time: "21:30", who: "you", text: "tail\n[image: shot.png](attachments/shot.png)\n[zone: 0.1,0.1,0.2,0.2](attachments/shot.png) a zone comment" },
  { at: "2026-11-19T21:31:00.000Z", time: "21:31", who: "you", text: "```\n&gt; inside code\n[x](/f.html#liveMsgs)\n> q\n```\n\n&gt; outside" },
  { at: "2026-11-19T21:32:00.000Z", time: "21:32", who: "me", text: "![t](https://tracker.example/p.gif) [rel](//evil.example/x) [back](\\\\\\\\evil.example/y) [a](#f=Board.ts:10)" },
  { at: "2026-11-19T21:33:00.000Z", time: "21:33", who: "you", text: "- [image: inlist.png](attachments/inlist.png)\n> [file: q.pdf](attachments/q.pdf)\n\nmid sentence [image: mid.png](attachments/mid.png) here" },
  { at: "2026-11-19T21:34:00.000Z", time: "21:34", who: "me", text: "![u](HTTPS://tracker.example/q.gif) ![v](hTtPs://tracker.example/r.gif)" },
  { at: "2026-11-19T21:35:00.000Z", time: "21:35", who: "you", text: "as typed: `[image: code.png](attachments/code.png)`\n\n```\n[image: fenced.png](attachments/fenced.png)\n[zone: 0.1,0.1,0.2,0.2](attachments/fenced.png) in code\n```" },
  { at: "2026-11-19T21:36:00.000Z", time: "21:36", who: "you", text: "[zone: 0.1,0.2,0.3,0.4 · bug](attachments/shot.png) the <b>whole</b> comment, a < b and c > d" },
]

async function drawer() {
  const page = inject(html, "f.html", "v1")
  const w = new Window({ url: "http://localhost/f.html" }) as any
  w.document.write(page.replace(/<script[\s\S]*?<\/script>/g, ""))
  w.BRAINSTORM_KEY = "brainstorm:f.html"
  const run = (code: string) => new Function(...GLOBALS, code)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  const fetch = (u: string) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(u.startsWith("/live/replies") ? MESSAGES : u.startsWith("/live/listeners") ? { listeners: [] } : {}), text: () => Promise.resolve("v1") })
  w.fetch = fetch
  run([...page.matchAll(/<script id="mdclient">\n([\s\S]*?)\n<\/script>/g)].map((m) => m[1]!)[0]!)
  run(PLACE_JS + "\n" + page.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!)
  const live = page.slice(page.lastIndexOf("<script>(function(){var D=") + 8, page.lastIndexOf("</script>"))
  new Function("window", "document", "location", "localStorage", "fetch", "setInterval", live)(w, w.document, w.location, w.localStorage, fetch, () => 0)
  for (let i = 0; i < 6; i++) { for (let j = 0; j < 8; j++) await Promise.resolve(); await Bun.sleep(0) }
  // the attachment layer decorates what the drawer drew (attach-client.js), as the page runs it
  const att = page.match(/<script>(\(function\(F\)\{[\s\S]*?\}\)\("f\.html"\))<\/script>/)
  expect(att).not.toBeNull()
  new Function("window", "document", "location", "localStorage", "fetch", "MutationObserver", att![1]!)(w, w.document, w.location, w.localStorage, fetch, undefined)
  return w
}
const msg = (w: any, i: number) => w.document.querySelectorAll("#liveMsgs .m")[i]

test("a marker typed inside a markdown image title cannot break out of its attribute: no element takes a handler, the real marker still shows", async () => {
  const w = await drawer()
  const m = msg(w, 0)
  expect(w.__x).toBeUndefined()
  expect(w.document.querySelectorAll("#liveMsgs [onerror], #liveMsgs [onmouseover]").length).toBe(0)
  for (const el of m.querySelectorAll("*")) for (const a of el.getAttributeNames()) expect(/^on/i.test(a)).toBe(false)
  expect(m.querySelectorAll(".att-img").length).toBe(1)
  expect(m.querySelector(".att-img img").getAttribute("src")).toBe("attachments/real.png")
  expect(m.querySelector(".att-img").getAttribute("title")).toBe("real.png")
})

test("markers are decorated wherever they stand: on a line of their own, after a list or quote mark, in the middle of a sentence, and zones", async () => {
  const w = await drawer()
  const a = msg(w, 1)
  expect(a.querySelector(".att-img img").getAttribute("src")).toBe("attachments/shot.png")
  expect(a.querySelector(".att-zone")).not.toBeNull()
  const b = msg(w, 4)
  expect([...b.querySelectorAll(".att-img img")].map((i: any) => i.getAttribute("src"))).toEqual(["attachments/inlist.png", "attachments/mid.png"])
  expect(b.querySelector(".att-file").getAttribute("href")).toBe("attachments/q.pdf")
  expect(b.querySelector("li .att-img")).not.toBeNull()
  expect(b.querySelector("blockquote .att-file")).not.toBeNull()
})

test("code is left as written: an escaped quote mark or a conversation link inside a fence is not rewritten, outside it is", async () => {
  const w = await drawer()
  const m = msg(w, 2)
  expect(m.querySelector("pre code").textContent).toBe("&gt; inside code\n[x](/f.html#liveMsgs)\n> q")
  expect(m.querySelectorAll("blockquote").length).toBe(1)
  expect(m.querySelector("blockquote").textContent.trim()).toBe("outside")
})

test("a remote image is a link and never loads; a protocol-relative or backslash link is not a link", async () => {
  const w = await drawer()
  const m = msg(w, 3)
  expect(w.document.querySelectorAll('#liveMsgs img[src^="http"], #liveMsgs img[src^="//"]').length).toBe(0)
  expect(m.querySelector('a[href="https://tracker.example/p.gif"]')).not.toBeNull()
  // the message spells the backslash host `\\\\evil.example/y`: CommonMark reads `\\` as one escaped backslash (shared/mdgfm.ts
  // since the hardening of the href check), so this is the href `\\evil.example/y`, another host to a browser. Compared as html: a failed match on a
  // happy-dom element makes bun print the whole page's object graph, minutes and gigabytes, and then drop the failure
  expect(m.querySelector('a[href^="//"], a[href^="\\\\"]')?.outerHTML ?? null).toBeNull()
  expect(m.textContent).toContain("rel")
  expect(m.querySelector('a[href="#f=Board.ts:10"]')).not.toBeNull()
})

test("a picture whose scheme is written in capitals is still a remote picture: a link, never loaded", async () => {
  const w = await drawer()
  const m = msg(w, 5)
  expect(m.querySelectorAll("img").length).toBe(0)
  expect([...m.querySelectorAll("a")].map((a: any) => a.getAttribute("href").toLowerCase())).toEqual(["https://tracker.example/q.gif", "https://tracker.example/r.gif"])
})

test("code stays as typed: a marker in a code span or a fenced block is text, not a thumbnail or a zone", async () => {
  const w = await drawer()
  const m = msg(w, 6)
  expect(m.querySelectorAll(".att-img, .att-zone, .att-file").length).toBe(0)
  expect(m.querySelector("p code").textContent).toBe("[image: code.png](attachments/code.png)")
  expect(m.querySelector("pre code").textContent).toBe("[image: fenced.png](attachments/fenced.png)\n[zone: 0.1,0.1,0.2,0.2](attachments/fenced.png) in code")
})

test("a zone comment keeps all its words, a < or a > included", async () => {
  const w = await drawer()
  const z = msg(w, 7).querySelector(".att-zone")
  expect(!!z).toBe(true)
  expect(z.querySelector(".ztext").textContent).toBe("the <b>whole</b> comment, a < b and c > d")
  expect(z.getAttribute("data-text")).toBe("the <b>whole</b> comment, a < b and c > d")
  expect(msg(w, 7).querySelectorAll("b").length).toBe(0)
})
