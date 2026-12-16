// Pasted text: a long paste into a text box on shared/attachments.js becomes an attachment chip, a short one stays inline.
// This file tests the module alone; Live.attach.test.ts (drawer, server) and Board.replydrawer.test.ts (reply box) test it mounted.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Window } from "happy-dom"
import { discordThread, frenchText } from "./pastedtext.fixtures.ts"

const SRC = readFileSync(join(import.meta.dir, "attachments.js"), "utf8")
function load(lang = "") {
  const w = new Window({ url: "http://localhost/x.html" }) as any
  if (lang) w.document.documentElement.lang = lang
  new Function("window", "document", SRC)(w, w.document)
  return w
}
const tick = () => new Promise((r) => setTimeout(r, 40))

describe("what counts as a long paste", () => {
  const A = load().NB.attachments
  test("the exact 131-line Discord thread is long, and counts its 131 lines", () => {
    const t = discordThread()
    expect(t.split("\n")).toHaveLength(131)
    expect(A.isLongText(t)).toBe(true)
    expect(A.textLabel(t)).toBe("Pasted text · 131 lines")
  })
  test("the threshold is stated by the module: 12 lines or 1500 characters", () => {
    expect(A.LONG_LINES).toBe(12)
    expect(A.LONG_CHARS).toBe(1500)
  })
  test("11 lines stay inline, 12 become a chip; a trailing newline is not a line", () => {
    expect(A.isLongText(discordThread(11))).toBe(false)
    expect(A.isLongText(discordThread(12))).toBe(true)
    expect(A.isLongText(discordThread(11) + "\n\n")).toBe(false)
  })
  test("one very long paragraph is long by its characters, and a short sentence never is", () => {
    expect(A.isLongText("x".repeat(1499))).toBe(false)
    expect(A.isLongText("x".repeat(1500))).toBe(true)
    expect(A.isLongText("a few words")).toBe(false)
    expect(A.isLongText("")).toBe(false)
  })
  test("a Windows clipboard counts the same lines", () => {
    expect(A.textLabel(discordThread(20).replace(/\n/g, "\r\n"))).toBe("Pasted text · 20 lines")
  })
  test("a French page labels it in French, and one line is singular", () => {
    const fr = load("fr").NB.attachments
    expect(fr.textLabel(frenchText(14))).toBe("Texte collé · 14 lignes")
    expect(A.textLabel("x".repeat(1600))).toBe("Pasted text · 1 line")
    expect(fr.textLabel("x".repeat(1600))).toBe("Texte collé · 1 ligne")
  })
  test("the excerpt is the first lines, short, and the whole text is never in it", () => {
    const t = discordThread()
    const e = A.textExcerpt(t)
    expect(e.split("\n").length).toBeLessThanOrEqual(6)
    expect(e.length).toBeLessThanOrEqual(400)
    expect(t.startsWith(e.replace(/…$/, ""))).toBe(true)
  })
})

describe("bind: a long text paste is handed to onText, never a short one, never with Ctrl+Shift+V", () => {
  function setup(onText: (t: string, e: any) => boolean) {
    const w = load()
    const host = w.document.createElement("div"), ta = w.document.createElement("textarea")
    host.appendChild(ta); w.document.body.appendChild(host)
    const off = w.NB.attachments.bind({ paste: host, drop: host, onFiles: () => {}, onText })
    const paste = (text: string, target = ta) => {
      const e = new w.Event("paste", { bubbles: true, cancelable: true })
      Object.defineProperty(e, "clipboardData", { value: { files: [], getData: (k: string) => (k === "text/plain" ? text : "") } })
      target.dispatchEvent(e)
      return e
    }
    return { w, host, ta, off, paste }
  }
  test("a long paste goes to onText and is not left to the box when onText takes it", () => {
    const got: string[] = []
    const { paste } = setup((t) => { got.push(t); return true })
    const e = paste(discordThread())
    expect(got).toEqual([discordThread()])
    expect(e.defaultPrevented).toBe(true)
  })
  test("a short paste never reaches onText and is left to paste as text", () => {
    const got: string[] = []
    const { paste } = setup((t) => { got.push(t); return true })
    const e = paste("just a line")
    expect(got).toEqual([])
    expect(e.defaultPrevented).toBe(false)
  })
  test("onText answering false leaves the paste to the box", () => {
    const { paste } = setup(() => false)
    expect(paste(discordThread()).defaultPrevented).toBe(false)
  })
  test("Ctrl+Shift+V pastes inline, once: the next long paste is a chip again", () => {
    const got: string[] = []
    const { w, ta, paste } = setup((t) => { got.push(t); return true })
    ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "V", code: "KeyV", ctrlKey: true, shiftKey: true, bubbles: true }))
    expect(paste(discordThread()).defaultPrevented).toBe(false)
    expect(got).toEqual([])
    expect(paste(discordThread()).defaultPrevented).toBe(true)
    expect(got).toHaveLength(1)
  })
  test("Cmd+Shift+V and a lower-case v (a French layout reports either) do the same", () => {
    const { w, ta, paste } = setup(() => true)
    ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "v", code: "KeyV", metaKey: true, shiftKey: true, bubbles: true }))
    expect(paste(discordThread()).defaultPrevented).toBe(false)
  })
  test("a paste during an IME composition is left to the box", () => {
    const { w, ta, paste } = setup(() => true)
    ta.dispatchEvent(new w.Event("compositionstart", { bubbles: true }))
    expect(paste(discordThread()).defaultPrevented).toBe(false)
    ta.dispatchEvent(new w.Event("compositionend", { bubbles: true }))
    expect(paste(discordThread()).defaultPrevented).toBe(true)
  })
  test("a paste into something that is not a text box (a button, the page) is left alone", () => {
    const { w, host, paste } = setup(() => true)
    const b = w.document.createElement("button"); host.appendChild(b)
    expect(paste(discordThread(), b).defaultPrevented).toBe(false)
  })
  test("a file paste still goes to onFiles, text or not", () => {
    const w = load(), host = w.document.createElement("div"), ta = w.document.createElement("textarea")
    host.appendChild(ta); w.document.body.appendChild(host)
    const files: any[] = []
    w.NB.attachments.bind({ paste: host, onFiles: (f: any[]) => files.push(...f), onText: () => true })
    const e = new w.Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(e, "clipboardData", { value: { files: [new w.File(["x"], "a.png", { type: "image/png" })], getData: () => discordThread() } })
    ta.dispatchEvent(e)
    expect(files).toHaveLength(1)
  })
})

describe("a pasted-text item", () => {
  const A = load().NB.attachments
  const t = discordThread()
  const item = { name: "Pasted text · 131 lines", type: "text/plain", src: "attachments/f-pasted-text-2026-11-21-0246.txt", size: t.length, marker: "[text: Pasted text · 131 lines](attachments/f-pasted-text-2026-11-21-0246.txt)", paste: true }
  test("is a good item, with its text marker", () => {
    expect(A.good(item)).toBe(true)
    expect(A.good({ ...item, marker: "[text: a<b](attachments/x.txt)" })).toBe(false)
  })
  test("show() draws a chip card with the label, the first lines and a view button, and view opens the whole text", async () => {
    const w = load(), row = w.document.createElement("div"); w.document.body.appendChild(row)
    const real = globalThis.fetch
    globalThis.fetch = (async (u: string) => ({ ok: true, text: async () => (String(u).endsWith("0246.txt") ? t : "") })) as any
    try {
      w.NB.attachments.show(row, [{ ...item, excerpt: w.NB.attachments.textExcerpt(t) }], {})
      const card = row.querySelector(".nb-att-textcard")
      expect(card).not.toBeNull()
      expect(card.querySelector(".nb-att-name").textContent).toBe("Pasted text · 131 lines")
      expect(card.querySelector(".nb-att-excerpt").textContent).toContain("Discord thread")
      expect(card.querySelector(".nb-att-excerpt").title.length).toBeGreaterThan(20)
      expect(card.querySelector(".nb-att-full").hidden).toBe(true)
      card.querySelector(".nb-att-view").click()
      await tick()
      expect(card.querySelector(".nb-att-full").hidden).toBe(false)
      expect(card.querySelector(".nb-att-full").textContent).toBe(t)
      expect(card.querySelector(".nb-att-view").getAttribute("aria-expanded")).toBe("true")
      card.querySelector(".nb-att-view").click()
      expect(card.querySelector(".nb-att-full").hidden).toBe(true)
    } finally { globalThis.fetch = real }
  })
  test("the card carries a remove only when the box can change", () => {
    const w = load(), row = w.document.createElement("div"); w.document.body.appendChild(row)
    w.NB.attachments.show(row, [item], {})
    expect(row.querySelector(".nb-att-x")).toBeNull()
    const gone: number[] = []
    w.NB.attachments.show(row, [item], { onRemove: (i: number) => gone.push(i) })
    row.querySelector(".nb-att-x").click()
    expect(gone).toEqual([0])
  })
  test("the whole text is drawn as text, never as markup", async () => {
    const w = load(), row = w.document.createElement("div"); w.document.body.appendChild(row)
    const evil = '<img src=x onerror="window.hit=1"> & <script>window.hit=2</script>\n' + "x\n".repeat(20)
    const real = globalThis.fetch
    globalThis.fetch = (async () => ({ ok: true, text: async () => evil })) as any
    try {
      w.NB.attachments.show(row, [item], {})
      row.querySelector(".nb-att-view").click()
      await tick()
      expect(row.querySelector(".nb-att-full").textContent).toBe(evil)
      expect(row.querySelector(".nb-att-full img")).toBeNull()
      expect(w.hit).toBeUndefined()
    } finally { globalThis.fetch = real }
  })
  test("a data-URL item (a page opened from disk) opens from its own bytes, accents intact", async () => {
    const w = load(), row = w.document.createElement("div"); w.document.body.appendChild(row)
    const fr = frenchText(14)
    const src = "data:text/plain;base64," + Buffer.from(fr, "utf8").toString("base64")
    w.NB.attachments.show(row, [{ name: "Texte collé · 14 lignes", type: "text/plain", src, size: fr.length, paste: true }], {})
    row.querySelector(".nb-att-view").click()
    await tick()
    expect(row.querySelector(".nb-att-full").textContent).toBe(fr)
  })
})

describe("mount: a long paste in a reply box becomes a chip card", () => {
  function setup(live: string | null) {
    const w = load()
    const host = w.document.createElement("div"), ta = w.document.createElement("textarea")
    host.appendChild(ta); w.document.body.appendChild(host)
    const h = w.NB.attachments.mount(ta, { live: () => live, scope: host })
    const paste = (text: string) => {
      const e = new w.Event("paste", { bubbles: true, cancelable: true })
      Object.defineProperty(e, "clipboardData", { value: { files: [], getData: (k: string) => (k === "text/plain" ? text : "") } })
      ta.dispatchEvent(e)
      return e
    }
    return { w, host, ta, h, paste }
  }
  test("served live: the text goes to the server as a text attachment, the box stays empty, the chip names the lines", async () => {
    const { host, ta, h, paste } = setup("f.html")
    const real = globalThis.fetch, calls: { url: string; body: any }[] = []
    globalThis.fetch = (async (url: string, init: any) => {
      calls.push({ url: String(url), body: init.body })
      return { ok: true, json: async () => ({ ok: true, file: "f-pasted-text-2026-11-21-0246.txt", size: 9000, marker: "[text: Pasted text · 131 lines](attachments/f-pasted-text-2026-11-21-0246.txt)" }) }
    }) as any
    try {
      const e = paste(discordThread())
      expect(e.defaultPrevented).toBe(true)
      await tick()
    } finally { globalThis.fetch = real }
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toContain("/live/attach?f=f.html&name=pasted-text.txt&kind=text&label=" + encodeURIComponent("Pasted text · 131 lines"))
    expect(await calls[0]!.body.text()).toBe(discordThread())
    expect(ta.value).toBe("")
    expect(h.items()).toHaveLength(1)
    expect(h.markers()).toEqual(["[text: Pasted text · 131 lines](attachments/f-pasted-text-2026-11-21-0246.txt)"])
    expect(host.querySelector(".nb-att-textcard .nb-att-name").textContent).toBe("Pasted text · 131 lines")
  })
  test("a short paste stays text in the box: nothing uploaded", async () => {
    const { h, paste } = setup("f.html")
    const real = globalThis.fetch
    let hit = 0
    globalThis.fetch = (async () => { hit++; return { ok: true, json: async () => ({}) } }) as any
    try { expect(paste("a short note").defaultPrevented).toBe(false); await tick() } finally { globalThis.fetch = real }
    expect(hit).toBe(0)
    expect(h.items()).toHaveLength(0)
  })
  test("an upload that fails puts the text into the box, so nothing is lost", async () => {
    const { ta, h, paste } = setup("f.html")
    ta.value = "before  after"; ta.setSelectionRange(7, 7)
    const real = globalThis.fetch
    globalThis.fetch = (async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: "disk full" }) })) as any
    try { paste(frenchText(14)); await tick() } finally { globalThis.fetch = real }
    expect(h.items()).toHaveLength(0)
    expect(ta.value).toBe("before " + frenchText(14) + " after")
  })
  test("opened from disk: the text is kept as a data URL, and the export carries it whole, in a fence", async () => {
    const { h, host, paste } = setup(null)
    const fr = frenchText(14)
    expect(paste(fr).defaultPrevented).toBe(true)
    await tick()
    expect(h.items()).toHaveLength(1)
    expect(h.items()[0].src).toMatch(/^data:text\/plain;base64,/)
    expect(host.querySelector(".nb-att-name").textContent).toBe("Pasted text · 14 lines")
    expect(h.markers()).toEqual([])
    expect(h.lines()).toEqual(["```text\n" + fr + "\n```"])
  })
  test("opened from disk, a paste too big for the page is left inline instead of refused", async () => {
    const { h, paste } = setup(null)
    expect(paste("x".repeat(1048576 + 10)).defaultPrevented).toBe(false)
    await tick()
    expect(h.items()).toHaveLength(0)
  })
  test("the chip survives a reload through persist, with its card", async () => {
    const w = load(), kept: any[] = []
    const host = w.document.createElement("div"), ta = w.document.createElement("textarea")
    host.appendChild(ta); w.document.body.appendChild(host)
    const persist = { read: () => (kept.length ? JSON.parse(JSON.stringify(kept[kept.length - 1])) : null), write: (items: any[]) => { kept.push(JSON.parse(JSON.stringify(items))); return true } }
    const h = w.NB.attachments.mount(ta, { live: () => null, scope: host, persist })
    const e = new w.Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(e, "clipboardData", { value: { files: [], getData: () => frenchText(14) } })
    ta.dispatchEvent(e)
    await tick()
    h.destroy()
    const host2 = w.document.createElement("div"), ta2 = w.document.createElement("textarea"); host2.appendChild(ta2); w.document.body.appendChild(host2)
    const again = w.NB.attachments.mount(ta2, { live: () => null, scope: host2, persist })
    expect(again.items()).toHaveLength(1)
    expect(host2.querySelector(".nb-att-textcard")).not.toBeNull()
  })
})
