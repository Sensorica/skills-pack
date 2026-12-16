// A "write your answer" box that lives beside the Claude drawer chat (demo#561). A board-reply renders its reply
// box with the live drawer on, as with it off: the chat no longer swallows it. One box, one implementation, both ways.
import { PLACE_JS } from "./shared/place.ts"
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import { chatHint, correctReply, inject, keepSent, saveState, stateOf } from "./Live.ts"
import { drawerGate } from "./shared/drawer-secret.ts"
import { discordThread, frenchText } from "./shared/pastedtext.fixtures.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
drawerGate.enforce = false

const SRC = "# Facts\n\n## The thread\n\n```board-stickies\n- title: A fact\n  kind: fact\n```\n\n## Reply\n\n```board-reply\nto: \"Ada on #9\"\nlang: English\nhint: Your words, the pass fixes **typos** only.\n```\n"
const dir = mkdtempSync(join(tmpdir(), "rdrawer-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
const build = (src: string, extra: object = {}) => buildBoard(parseBoard(src), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true, ...extra })

const KEY = "brainstorm:f.html:v1"
const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
function open(html: string, stored: string | null = null, w = new Window({ url: "http://localhost/f.html" }) as any) {
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  if (stored) w.localStorage.setItem(KEY, stored)
  w.BRAINSTORM_KEY = "brainstorm:f.html"
  new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  return w
}
const type = (w: any, text: string) => {
  const ta = w.document.querySelector(".reply-box")
  ta.value = text
  ta.dispatchEvent(new w.Event("input"))
  return ta
}

// drawer on is the default build; drawer off is `--no-drawer`, `drawer: off`, and a public page
const ON = { "drawer on (the default)": build(SRC) }
const OFF = { "--no-drawer": build(SRC, { drawer: false }), "drawer: off": build("---\ndrawer: off\n---\n" + SRC), "a public page": build(SRC, { public: true }) }

for (const [name, html] of Object.entries({ ...ON, ...OFF })) {
  describe(`the reply box, ${name}`, () => {
    test("renders in its side drawer, with its stub in the zone, the bar button and its hint", () => {
      expect(html).toContain('id="replyDrawer"')
      expect(html).toContain('id="drawerToggle"')
      const zone = html.match(/<section class="zone" id="z2"[^>]*>[\s\S]*?<\/section>/)![0]
      expect(zone).toContain('<div class="reply-stub" data-r="1"><b>Your reply to Ada on #9</b>')
      const drawer = html.match(/<aside class="drawer" id="replyDrawer"[\s\S]*?<\/aside>/)![0]
      expect(drawer).toMatch(/<div class="reply" data-r="1">[\s\S]*<p class="hint">Your words, the pass fixes <strong>typos<\/strong> only\.<\/p>[\s\S]*<textarea class="reply-box"/)
      // the hint is the box's own, never moved to the chat field
      expect(html).not.toContain("BRAINSTORM_CHAT_HINT")
      expect(html).not.toContain("reply-hint-live")
    })
    test("what the reader types is counted, kept as typed through a reload, and leads the export under its addressee", () => {
      const w = open(html)
      type(w, "Hi Ada,\n\nThe fix  is in.\n")
      expect(w.document.querySelector('.reply-stub[data-r="1"] .reply-count').textContent).toBe("6 words")
      const again = open(html, w.localStorage.getItem(KEY))
      expect(again.document.querySelector(".reply-box").value).toBe("Hi Ada,\n\nThe fix  is in.\n")
      const out = again.brainstormAnswers()
      expect(out).toContain("### My reply to Ada on #9\n\nHi Ada,\n\nThe fix  is in.\n")
      expect(out.split("\n").findIndex((l: string) => l.startsWith("### "))).toBe(out.split("\n").indexOf("### My reply to Ada on #9"))
    })
    test("`r` and the stub open the drawer on the box", () => {
      const w = open(html, JSON.stringify({ drawer: false }))
      expect(w.document.body.classList.contains("drawer-open")).toBe(false)
      w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true }))
      expect(w.document.body.classList.contains("drawer-open")).toBe(true)
      w.document.querySelector("#drawerClose").dispatchEvent(new w.Event("click"))
      w.document.querySelector(".reply-open").dispatchEvent(new w.Event("click"))
      expect(w.document.body.classList.contains("drawer-open")).toBe(true)
    })
    test("Live.ts correct can still put a typo pass into it, one undo away", () => {
      const w = open(html)
      type(w, "teh fix")
      expect(w.brainstormReplySet(1, "the fix", "teh fix", "2999-01-01T00:00:00.000Z")).toBe(true)
      expect(w.document.querySelector(".reply-box").value).toBe("the fix")
      expect(w.document.querySelector('.reply[data-r="1"] .reply-undo')).not.toBeNull()
    })
    test("Ctrl+Enter (Cmd+Enter) in the box sends through the live layer; Enter and Shift+Enter do not", () => {
      const w = new Window({ url: "http://localhost/f.html" }) as any
      let sent = 0
      w.liveSend = () => { sent++ }
      open(html, null, w)
      const ta = type(w, "my words")
      const key = (o: object) => ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", cancelable: true, ...o }))
      key({}); key({ shiftKey: true })
      expect(sent).toBe(0)
      key({ ctrlKey: true }); key({ metaKey: true })
      expect(sent).toBe(2)
      // a held key repeats: one press is one send
      key({ ctrlKey: true, repeat: true })
      expect(sent).toBe(2)
    })
    test("Ctrl+Enter on a page that is not served live says so instead of doing nothing", () => {
      const w = open(html)
      const ta = type(w, "my words")
      ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, cancelable: true }))
      expect(w.document.getElementById("saved").textContent).toContain("not served live")
    })
    test("a Send that carried the reply leaves it in the box: a reload brings it back, and the next export names it unchanged instead of repeating it", () => {
      const w = open(html)
      type(w, "Hi Ada")
      expect(w.brainstormReplyTaken(w.brainstormReplies(), "2026-11-19T20:41:00.000Z")).toEqual(["1"])
      expect(w.document.querySelector(".reply-box").value).toBe("Hi Ada")
      expect(w.document.querySelector('.reply-stub[data-r="1"] .reply-count').textContent).toBe("2 words")
      const again = open(html, w.localStorage.getItem(KEY))
      expect(again.document.querySelector(".reply-box").value).toBe("Hi Ada")
      const out = again.brainstormAnswers()
      expect(out).not.toContain("### My reply")
      expect(out).toMatch(/^- Already received: my reply to Ada on #9, unchanged since \d\d:\d\d$/m)
      // the page does not post it again to the sent copy, and shift-click copy my answers has it whole
      expect(again.brainstormReplies()).toEqual({})
      expect(again.brainstormAnswers(true)).toContain("### My reply to Ada on #9\n\nHi Ada")
    })
    test("a reply changed since the Send leaves again, whole, and is then unchanged again", () => {
      const w = open(html)
      type(w, "Hi Ada")
      w.brainstormReplyTaken(w.brainstormReplies(), "2026-11-19T20:41:00.000Z")
      type(w, "Hi Ada, and one more thing")
      expect(w.brainstormAnswers()).toContain("### My reply to Ada on #9\n\nHi Ada, and one more thing")
      expect(Object.keys(w.brainstormReplies())).toEqual(["1"])
      w.brainstormReplyTaken(w.brainstormReplies(), "2026-11-19T20:50:00.000Z")
      expect(w.brainstormAnswers()).toMatch(/- Already received: my reply to Ada on #9, unchanged since/)
    })
    test("a trailing newline or space is not a change", () => {
      const w = open(html)
      type(w, "Hi Ada")
      w.brainstormReplyTaken(w.brainstormReplies())
      type(w, "Hi Ada\n")
      expect(w.brainstormReplies()).toEqual({})
    })
    test("a box the reader typed in since the Send keeps what the reader typed", () => {
      const w = open(html)
      type(w, "Hi Ada")
      const sent = w.brainstormReplies()
      type(w, "Hi Ada, and one more thing")
      expect(w.brainstormReplyTaken(sent)).toEqual([])
      expect(w.document.querySelector(".reply-box").value).toBe("Hi Ada, and one more thing")
      expect(w.brainstormAnswers()).toContain("### My reply to Ada on #9\n\nHi Ada, and one more thing")
    })
  })
}

// The served page in a DOM: the board's runtime, then the live layer, against a scripted server that records each Send.
function served(html: string, stored: string | null = null, sentOk = true) {
  const page = inject(html, "f.html", "v1")
  const w = open(page, stored)
  const sends: string[] = []
  const fetch = (u: string, o?: { method?: string; body?: string }) => {
    if (u.startsWith("/live/send") && o?.method === "POST") sends.push(String(o.body))
    const body = u.startsWith("/live/send") ? { at: new Date().toISOString() } : u.startsWith("/live/replies") ? [] : u.startsWith("/live/listeners") ? { listeners: [] } : {}
    // the server refusing to keep the sent copy (a full disk, a stale secret): /live/sent answers 500
    if (!sentOk && u.startsWith("/live/sent") && o?.method === "POST") return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve("") })
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body), text: () => Promise.resolve("v1") })
  }
  w.fetch = fetch
  const script = page.slice(page.lastIndexOf("<script>(function(){var D=") + 8, page.lastIndexOf("</script>"))
  new Function("window", "document", "location", "localStorage", "fetch", "setInterval", script)(w, w.document, w.location, w.localStorage, fetch, () => 0)
  return { w, sends }
}
const settle = async () => { for (let i = 0; i < 4; i++) { for (let j = 0; j < 6; j++) await Promise.resolve(); await Bun.sleep(0) } }
const liveBox = (w: any) => w.document.querySelector(".reply .reply-live")
const press = (w: any, el: any, o: object) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...o }))

describe("served live, a Send carries the reply once", () => {
  const html = ON["drawer on (the default)"]
  test("send, reload, send again: the box still holds the reply, and the second Send names it unchanged instead of carrying it", async () => {
    const one = served(html)
    type(one.w, "Hi Ada, the fix is in.")
    press(one.w, liveBox(one.w), { ctrlKey: true })
    await settle()
    expect(one.sends.length).toBe(1)
    expect(one.sends[0]).toContain("### My reply to Ada on #9\n\nHi Ada, the fix is in.")
    expect(one.w.document.querySelector(".reply-box").value).toBe("Hi Ada, the fix is in.")
    const two = served(html, one.w.localStorage.getItem(KEY))
    expect(two.w.document.querySelector(".reply-box").value).toBe("Hi Ada, the fix is in.")
    const c = two.w.document.getElementById("comment")
    c.value = "one more general note"; c.dispatchEvent(new two.w.Event("input"))
    two.w.liveSend()
    await settle()
    expect(two.sends.length).toBe(1)
    expect(two.sends[0]).toContain("one more general note")
    expect(two.sends[0]).not.toContain("### My reply")
    expect(two.sends[0]).toMatch(/- Already received: my reply to Ada on #9, unchanged since \d\d:\d\d/)
  })
  test("a Send with nothing new but the unchanged reply says there is nothing to send", async () => {
    const one = served(html)
    type(one.w, "Hi Ada, the fix is in.")
    one.w.liveSend()
    await settle()
    expect(one.sends.length).toBe(1)
    one.w.liveSend()
    await settle()
    expect(one.sends.length).toBe(1)
    expect(one.w.document.getElementById("saved").textContent).toContain("nothing to send yet")
  })
  test("a Send whose sent copy the server did not keep leaves the reply unmarked and says so", async () => {
    const one = served(html, null, false)
    type(one.w, "Hi Ada, the fix is in.")
    press(one.w, liveBox(one.w), { ctrlKey: true })
    await settle()
    expect(one.sends.length).toBe(1)
    expect(one.w.document.querySelector(".reply-box").value).toBe("Hi Ada, the fix is in.")
    expect(one.w.document.getElementById("saved").textContent).toContain("sent, but the copy was not kept: the next Send carries the reply again")
    // nothing was marked sent, so the next Send carries it whole
    expect(Object.keys(one.w.brainstormReplies())).toEqual(["1"])
  })
  test("Ctrl+Enter through the live Markdown box sends once, and so does Ctrl+Shift+Enter in the box", async () => {
    const a = served(html)
    expect(liveBox(a.w)).not.toBeNull()
    type(a.w, "first")
    press(a.w, liveBox(a.w), { ctrlKey: true })
    await settle()
    expect(a.sends.length).toBe(1)
    const b = served(html)
    type(b.w, "second")
    press(b.w, liveBox(b.w), { ctrlKey: true, shiftKey: true })
    await settle()
    expect(b.sends.length).toBe(1)
  })
})

describe("Live.ts correct after a Send", () => {
  test("a box the Send emptied is corrected from what it sent, and takes the corrected text back", () => {
    const d = mkdtempSync(join(tmpdir(), "rdrawer-correct-"))
    writeFileSync(join(d, "f.html"), ON["drawer on (the default)"])
    saveState(d, "f.html", JSON.stringify({ reply: { "1": "" } }))
    keepSent(d, "f.html", "2026-11-19T09:13:00.000Z", { "1": { to: "Ada on #9", text: "Hi teh fix" } })
    expect(correctReply(d, "f.html", 1, "Hi the fix").original).toBe("Hi teh fix")
    expect((stateOf(d, "f.html")!.state as any).reply["1"]).toBe("Hi the fix")
  })
  test("a box an older board emptied opens on the sent copy, and on its latest correction", () => {
    const html = ON["drawer on (the default)"]
    const w = open(html)
    expect(w.document.querySelector(".reply-box").value).toBe("")
    w.brainstormSent({ "1": { at: "2026-11-19T09:13:00.000Z", to: "Ada on #9", text: "Hi the fix", correctedAt: "2026-11-19T09:20:00.000Z" } })
    expect(w.document.querySelector(".reply-box").value).toBe("Hi the fix")
    // what the reader empties by hand afterwards stays empty on the next look
    type(w, "")
    w.brainstormSent({ "1": { at: "2026-11-19T09:13:00.000Z", to: "Ada on #9", text: "Hi the fix", correctedAt: "2026-11-19T09:20:00.000Z" } })
    expect(w.document.querySelector(".reply-box").value).toBe("")
  })
  test("a box that still holds the text as sent while the sent copy was corrected opens on the correction, their text one undo away, and the correction counts as delivered", () => {
    const html = ON["drawer on (the default)"]
    const w = open(html)
    type(w, "Hi teh fix")
    w.brainstormReplyTaken(w.brainstormReplies(), "2026-11-19T09:13:00.000Z")
    const again = open(html, w.localStorage.getItem(KEY))
    again.brainstormSent({ "1": { at: "2026-11-19T09:13:00.000Z", to: "Ada on #9", text: "Hi the fix", correctedAt: "2026-11-19T09:20:00.000Z" } })
    expect(again.document.querySelector(".reply-box").value).toBe("Hi the fix")
    expect(again.brainstormReplies()).toEqual({})
    again.document.querySelector(".reply-undo").dispatchEvent(new again.Event("click"))
    expect(again.document.querySelector(".reply-box").value).toBe("Hi teh fix")
    // their own text is not what the sent copy holds: the next Send carries it
    expect(Object.keys(again.brainstormReplies())).toEqual(["1"])
  })
  test("a box never written in and never sent is still refused", () => {
    const d = mkdtempSync(join(tmpdir(), "rdrawer-correct-"))
    writeFileSync(join(d, "f.html"), ON["drawer on (the default)"])
    expect(() => correctReply(d, "f.html", 1, "x")).toThrow(/holds nothing yet/)
  })
})

describe("a page built before #561", () => {
  test("its board-reply hint still becomes the chat's placeholder when served", () => {
    const old = ON["drawer on (the default)"].replace("window.BRAINSTORM_KEY=", 'window.BRAINSTORM_CHAT_HINT="Your words, the pass fixes typos only.";window.BRAINSTORM_KEY=')
    expect(chatHint(old)).toBe("Your words, the pass fixes typos only.")
    expect(inject(old, "f.html", "v1")).toContain('<textarea data-md rows="4" placeholder="Your words, the pass fixes typos only. · Enter sends, Shift+Enter new line')
  })
})

describe("served live, with the drawer on", () => {
  const served = inject(ON["drawer on (the default)"], "f.html", "v1")
  test("the drawer chat and the reply box are both on the page", () => {
    expect(served).toContain('id="liveSay"')
    expect(served).toContain('id="replyDrawer"')
    expect(served).toContain('<textarea class="reply-box"')
  })
  test("the chat keeps its own placeholder: the reply's hint stays in the box", () => {
    expect(chatHint(ON["drawer on (the default)"])).toBe("")
    expect(served).toMatch(/<textarea data-md rows="4" placeholder="General comments for Claude/)
  })
  test("the live layer hands its Send to the board, so the box's Ctrl+Enter is the board's Send", () => {
    expect(served).toContain("window.liveSend=send")
  })
})

// Images in the reply box: paste or drop, a thumbnail with a copy button, kept across a reload,
// carried by the Send. The module is shared/attachments.js; the drawer's chat mounts on the same one.
describe("images in the reply box", () => {
  const html = ON["drawer on (the default)"]
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  const tick = () => new Promise((r) => setTimeout(r, 80))
  const png = (w: any, name = "shot.png", bytes: Uint8Array = PNG) => new w.File([bytes], name, { type: "image/png" })
  function paste(w: any, files: any[], text = "") {
    const e = new w.Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(e, "clipboardData", { value: { files, getData: () => text } })
    w.document.querySelector(".reply-box").dispatchEvent(e)
    return e
  }
  const tiles = (w: any) => [...w.document.querySelectorAll(".reply .reply-atts .nb-att")] as any[]

  test("the build carries the module and a row under the box for the thumbnails", () => {
    expect(html).toContain("NB.attachments")
    expect(html).toContain('<div class="reply-atts" hidden></div>')
    expect(html.match(/\/\* nb-attachments \*\//g)!.length).toBe(1)
  })
  test("a pasted image becomes a thumbnail with a copy button and a remove, and the words are untouched", async () => {
    const w = open(html)
    type(w, "Hi Alex,")
    const e = paste(w, [png(w)])
    expect(e.defaultPrevented).toBe(true)
    await tick()
    expect(tiles(w)).toHaveLength(1)
    expect(tiles(w)[0].querySelector("img").getAttribute("src")).toMatch(/^data:image\/png;base64,/)
    expect(tiles(w)[0].querySelector(".nb-att-name").textContent).toBe("shot.png")
    expect(w.document.querySelector(".reply-box").value).toBe("Hi Alex,")
    tiles(w)[0].querySelector(".nb-att-x").click()
    expect(tiles(w)).toHaveLength(0)
  })
  test("text paste is left to paste text: no file, no attachment, not prevented", async () => {
    const w = open(html)
    const e = paste(w, [], "just words")
    expect(e.defaultPrevented).toBe(false)
    await tick()
    expect(tiles(w)).toHaveLength(0)
  })
  test("a dropped file attaches too, and the row survives a reload from the board's stored state", async () => {
    const w = open(html)
    const d = new w.Event("drop", { bubbles: true, cancelable: true })
    Object.defineProperty(d, "dataTransfer", { value: { files: [png(w, "dropped.png")], types: ["Files"] } })
    w.document.querySelector(".reply").dispatchEvent(d)
    await tick()
    expect(tiles(w)).toHaveLength(1)
    const stored = JSON.parse(w.localStorage.getItem(KEY))
    expect(stored.replyAtt["1"]).toHaveLength(1)
    expect(stored.replyAtt["1"][0].name).toBe("dropped.png")
    const again = open(html, w.localStorage.getItem(KEY))
    expect(tiles(again)).toHaveLength(1)
    expect(tiles(again)[0].querySelector(".nb-att-name").textContent).toBe("dropped.png")
    // a board stored before the field existed loads as before
    expect(tiles(open(html, JSON.stringify({ reply: { "1": "old" } })))).toHaveLength(0)
  })
  test("a file too big to keep in a page opened from disk is refused out loud, and nothing is attached", async () => {
    const w = open(html)
    paste(w, [png(w, "huge.png", new Uint8Array(1048576 + 10))])
    await tick()
    expect(tiles(w)).toHaveLength(0)
    expect(w.document.querySelector(".reply-atts .nb-att-note").textContent).toMatch(/huge\.png.*too big to keep in a page opened from disk.*serve the board live/)
  })
  test("copy image writes image/png to the clipboard; where it cannot, the button is a download link", async () => {
    const w = open(html)
    const wrote: any[] = []
    w.ClipboardItem = class { constructor(public items: Record<string, unknown>) {} }
    Object.defineProperty(w.navigator, "clipboard", { value: { write: (items: any[]) => { wrote.push(...items); return Promise.resolve() } }, configurable: true })
    paste(w, [png(w)])
    await tick()
    // the module reads the clipboard when it draws: a second paste draws the row again with the clipboard present
    paste(w, [png(w, "second.png", new Uint8Array([...PNG, 9]))])
    await tick()
    const copy = tiles(w)[1].querySelector(".nb-att-copy") as any
    expect(copy.textContent).toBe("copy image")
    copy.click()
    await tick()
    expect(wrote).toHaveLength(1)
    expect(Object.keys(wrote[0].items)).toEqual(["image/png"])
    expect(((await wrote[0].items["image/png"]) as Blob).type).toBe("image/png")
    // no clipboard image write: a download link with the file's own name
    const bare = open(html)
    Object.defineProperty(bare.navigator, "clipboard", { value: undefined, configurable: true })
    paste(bare, [png(bare)])
    await tick()
    const dl = tiles(bare)[0].querySelector("a.nb-att-dl") as any
    expect(dl.getAttribute("download")).toBe("shot.png")
    expect(tiles(bare)[0].querySelector(".nb-att-copy")).toBeNull()
  })
  test("served live: the file is uploaded, the export names it, the Send takes it out of the box and the sent stub keeps it", async () => {
    const w = open(html)
    w.liveSend = () => {}
    w.BRAINSTORM_LIVE_FILE = "f.html"
    const real = globalThis.fetch, calls: string[] = []
    globalThis.fetch = (async (url: string) => {
      calls.push(String(url))
      return { ok: true, json: async () => ({ ok: true, file: "f-shot-2026-11-19-2004.png", size: 12, marker: "[image: shot.png](attachments/f-shot-2026-11-19-2004.png)" }) }
    }) as any
    try {
      type(w, "Look at this")
      paste(w, [png(w)])
      await tick()
    } finally { globalThis.fetch = real }
    expect(calls[0]).toContain("/live/attach?f=f.html&name=shot.png")
    expect(tiles(w)[0].querySelector("img").getAttribute("src")).toBe("attachments/f-shot-2026-11-19-2004.png")
    // the same upload twice is one tile
    expect(tiles(w)).toHaveLength(1)
    expect(w.brainstormAnswers()).toContain("### My reply to Ada on #9\n\nLook at this\n\n[image: shot.png](attachments/f-shot-2026-11-19-2004.png)\n")
    const sent = w.brainstormReplies()
    expect(sent["1"].atts[0]).toMatchObject({ name: "shot.png", src: "attachments/f-shot-2026-11-19-2004.png" })
    w.brainstormReplyTaken(sent)
    // the words stay in the box, marked as sent; the attachments left with the Send
    expect(w.document.querySelector(".reply-box").value).toBe("Look at this")
    expect(tiles(w)).toHaveLength(0)
    w.brainstormSent({ "1": { at: "2026-11-19T20:04:00.000Z", to: "Ada on #9", text: "Look at this", atts: sent["1"].atts } })
    const under = w.document.querySelector('.reply-sent[data-r="1"]')
    expect(under.querySelector(".nb-att img").getAttribute("src")).toBe("attachments/f-shot-2026-11-19-2004.png")
    expect(under.querySelector(".nb-att-x")).toBeNull()
    expect(under.querySelector(".nb-att-copy, .nb-att-dl")).not.toBeNull()
  })
  // A reply goes out when its text is new or an attachment is waiting: `(text.trim() && !sameSent) || atts.length`. The Send, the
  // sent record (brainstormReplyTaken) and copy my answers share it, so words already sent never hold back a new image.
  describe("sent words unchanged, and a new image", () => {
    const upload = (w: any) => {
      let n = 0
      return (async () => {
        n++
        return { ok: true, json: async () => ({ ok: true, file: `f-shot-${n}.png`, size: 12, marker: `[image: shot.png](attachments/f-shot-${n}.png)` }) }
      }) as any
    }
    const live = (w: any) => { w.liveSend = () => {}; w.BRAINSTORM_LIVE_FILE = "f.html" }

    test("Send again with the words unchanged and a new image: the image goes out and leaves, the words are not sent as new", async () => {
      const w = open(html)
      live(w)
      const real = globalThis.fetch
      globalThis.fetch = upload(w)
      try {
        type(w, "Look at this")
        expect(Object.keys(w.brainstormReplies())).toEqual(["1"])
        w.brainstormReplyTaken(w.brainstormReplies(), "2026-11-19T20:04:00.000Z")
        // words sent and unchanged, nothing waiting: nothing goes out, and copy my answers names the reply instead of repeating it
        expect(w.brainstormReplies()).toEqual({})
        expect(w.brainstormAnswers()).toContain("- Already received: my reply to Ada on #9, unchanged since")
        paste(w, [png(w)])
        await tick()
      } finally { globalThis.fetch = real }
      expect(tiles(w)).toHaveLength(1)
      // the image is waiting: the reply goes out, with the image
      const again = w.brainstormReplies()
      expect(Object.keys(again)).toEqual(["1"])
      expect(again["1"].atts[0]).toMatchObject({ name: "shot.png", src: "attachments/f-shot-1.png" })
      // and copy my answers carries it whole, image line included, instead of the "Already received" line
      const answers = w.brainstormAnswers()
      expect(answers).toContain("### My reply to Ada on #9\n\nLook at this\n\n[image: shot.png](attachments/f-shot-1.png)\n")
      expect(answers).not.toContain("Already received: my reply to Ada")
      // the Send took it: the image leaves the box, the words stay and are marked sent
      expect(w.brainstormReplyTaken(again, "2026-11-19T20:09:00.000Z")).toEqual(["1"])
      expect(tiles(w)).toHaveLength(0)
      expect(w.document.querySelector(".reply-box").value).toBe("Look at this")
      expect(w.brainstormReplies()).toEqual({})
    })
    test("an image added after the Send stays in the box when the Send is recorded", async () => {
      const w = open(html)
      live(w)
      const real = globalThis.fetch
      globalThis.fetch = upload(w)
      let sent: any
      try {
        type(w, "Look at this")
        paste(w, [png(w, "first.png")])
        await tick()
        sent = w.brainstormReplies()
        paste(w, [png(w, "second.png")])
        await tick()
      } finally { globalThis.fetch = real }
      expect(tiles(w)).toHaveLength(2)
      w.brainstormReplyTaken(sent, "2026-11-19T20:04:00.000Z")
      // the first image left with the Send; the second was added since, so it waits for the next one
      expect(tiles(w)).toHaveLength(1)
      expect(Object.keys(w.brainstormReplies())).toEqual(["1"])
    })
    test("a box with only an image and no words goes out and is recorded", async () => {
      const w = open(html)
      live(w)
      const real = globalThis.fetch
      globalThis.fetch = upload(w)
      try {
        paste(w, [png(w)])
        await tick()
      } finally { globalThis.fetch = real }
      const sent = w.brainstormReplies()
      expect(Object.keys(sent)).toEqual(["1"])
      expect(w.brainstormReplyTaken(sent)).toEqual(["1"])
      expect(tiles(w)).toHaveLength(0)
      expect(w.brainstormReplies()).toEqual({})
    })
  })
  test("a storage too full for an image refuses the image and keeps the words: the reply text still saves and reloads", async () => {
    // a browser whose storage holds 20 000 characters in all
    const store = new Map<string, string>()
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      removeItem: (k: string) => void store.delete(k),
      setItem: (k: string, v: string) => {
        const rest = [...store].filter(([key]) => key !== k).reduce((n, [, x]) => n + x.length, 0)
        if (rest + String(v).length > 20000) throw new Error("QuotaExceededError")
        store.set(k, String(v))
      },
    }
    const w = new Window({ url: "http://localhost/f.html" }) as any
    Object.defineProperty(w, "localStorage", { value: fake, configurable: true })
    open(html, null, w)
    type(w, "my words")
    paste(w, [png(w, "big.png", new Uint8Array(30000))])
    await tick()
    expect(tiles(w)).toHaveLength(0)
    expect(w.document.querySelector(".reply-atts .nb-att-note").textContent).toMatch(/big\.png.*too big to keep in this browser/)
    // the image left nothing behind: the words typed next are kept, and a reload gives them back
    type(w, "my words, and more")
    const kept = JSON.parse(store.get(KEY)!)
    expect(kept.reply["1"]).toBe("my words, and more")
    expect(kept.replyAtt?.["1"]).toBeUndefined()
    // a small image still fits beside them
    paste(w, [png(w, "small.png")])
    await tick()
    expect(tiles(w)).toHaveLength(1)
    type(w, "my words, and more, again")
    const again = JSON.parse(store.get(KEY)!)
    expect(again.reply["1"]).toBe("my words, and more, again")
    expect(again.replyAtt["1"]).toHaveLength(1)
  })
  test("a remove names the attachment its tile shows, whatever the list held before it", () => {
    const w = open(html), host = w.document.createElement("div")
    w.document.body.appendChild(host)
    const good = (name: string) => ({ name, type: "image/png", src: "attachments/" + name })
    const asked: number[] = []
    // the first item is not one the module draws (no usable src): the tiles still carry their place in the list
    w.NB.attachments.show(host, [{ name: "bad", src: "javascript:1" }, good("a.png"), good("b.png")], { onRemove: (i: number) => asked.push(i) })
    const xs = [...host.querySelectorAll(".nb-att-x")] as any[]
    expect(xs).toHaveLength(2)
    xs[0].click()
    xs[1].click()
    expect(asked).toEqual([1, 2])
  })
  test("Ctrl+Enter while a file is still going up does not send; once it is attached it does", async () => {
    const w = open(html)
    let sends = 0
    w.liveSend = () => { sends++ }
    w.BRAINSTORM_LIVE_FILE = "f.html"
    let land: (v: unknown) => void = () => {}, asked = false
    const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)) }
    const real = globalThis.fetch
    globalThis.fetch = (() => new Promise((r) => { asked = true; land = r })) as any
    const ta = type(w, "Look")
    const ctrlEnter = () => ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    try {
      paste(w, [png(w)])
      await until(() => asked)
      expect(w.NB.attachments.busy()).toBe(1)
      ctrlEnter()
      expect(sends).toBe(0)
      land({ ok: true, json: async () => ({ ok: true, file: "f-shot-2026-11-19-2040.png", size: 12, marker: "[image: shot.png](attachments/f-shot-2026-11-19-2040.png)" }) })
      await until(() => tiles(w).length === 1)
      expect(w.NB.attachments.busy()).toBe(0)
      expect(tiles(w)).toHaveLength(1)
      ctrlEnter()
      expect(sends).toBe(1)
    } finally { globalThis.fetch = real }
  })
  test("served live, the page names its board file, and the drawer's classic script has the module ahead of it (the board's own is a deferred module)", () => {
    const served = inject(html, "f.html", "v1")
    expect(served).toContain("window.BRAINSTORM_LIVE_FILE=F")
    // the board's copy, in its module script, and the live layer's, in a classic one before the drawer's script
    expect(served.match(/\/\* nb-attachments \*\//g)!.length).toBe(2)
    const live = served.lastIndexOf("/* nb-attachments */")
    expect(live).toBeLessThan(served.indexOf("window.liveAttachBlob"))
    expect(served.slice(served.lastIndexOf("<script", live), live)).not.toContain('type="module"')
  })
})

// Long text pasted into the reply box: a card under the box, the words left alone, the Send carrying
// the file's marker line, the sent stub keeping the card. Short text and Ctrl+Shift+V paste inline. The module is shared/attachments.js.
describe("long text in the reply box", () => {
  const html = ON["drawer on (the default)"]
  const tick = () => new Promise((r) => setTimeout(r, 80))
  function pasteText(w: any, t: string) {
    const e = new w.Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(e, "clipboardData", { value: { files: [], getData: (k: string) => (k === "text/plain" ? t : "") } })
    w.document.querySelector(".reply-box").dispatchEvent(e)
    return e
  }
  const cards = (w: any) => [...w.document.querySelectorAll(".reply .reply-atts .nb-att-textcard")] as any[]
  const MARKER = "[text: Pasted text · 131 lines](attachments/f-pasted-text-2026-11-21-0246.txt)"
  const stored = (t: string) => (async (_u: string, init: any) =>
    init && init.method === "POST"
      ? { ok: true, json: async () => ({ ok: true, file: "f-pasted-text-2026-11-21-0246.txt", size: t.length, marker: MARKER }) }
      : { ok: true, text: async () => t }) as any

  test("the 131-line thread served live is a card, the box keeps its words, the export names the file, never the thread", async () => {
    const w = open(html)
    w.liveSend = () => {}
    w.BRAINSTORM_LIVE_FILE = "f.html"
    const t = discordThread(), real = globalThis.fetch
    globalThis.fetch = stored(t)
    try {
      type(w, "Hi Ada,")
      expect(pasteText(w, t).defaultPrevented).toBe(true)
      await tick()
    } finally { globalThis.fetch = real }
    expect(cards(w)).toHaveLength(1)
    expect(cards(w)[0].querySelector(".nb-att-name").textContent).toBe("Pasted text · 131 lines")
    expect(w.document.querySelector(".reply-box").value).toBe("Hi Ada,")
    const answers = w.brainstormAnswers()
    expect(answers).toContain(`### My reply to Ada on #9\n\nHi Ada,\n\n${MARKER}\n`)
    expect(answers).not.toContain("conductor logs show")
    expect(answers.split("\n").length).toBeLessThan(20)
    // sent: the card goes under the stub, still openable, with no remove
    const sent = w.brainstormReplies()
    expect(sent["1"].atts[0]).toMatchObject({ name: "Pasted text · 131 lines", src: "attachments/f-pasted-text-2026-11-21-0246.txt", marker: MARKER })
    w.brainstormReplyTaken(sent)
    expect(cards(w)).toHaveLength(0)
    w.brainstormSent({ "1": { at: "2026-11-21T02:47:00.000Z", to: "Ada on #9", text: "Hi Ada,", atts: sent["1"].atts } })
    const under = w.document.querySelector('.reply-sent[data-r="1"]')
    expect(under.querySelector(".nb-att-textcard")).not.toBeNull()
    expect(under.querySelector(".nb-att-x")).toBeNull()
    globalThis.fetch = stored(t)
    try {
      under.querySelector(".nb-att-view").click()
      await tick()
    } finally { globalThis.fetch = real }
    expect(under.querySelector(".nb-att-full").textContent).toBe(t)
  })

  test("it survives a reload from the board's stored state", async () => {
    const w = open(html)
    w.liveSend = () => {}
    w.BRAINSTORM_LIVE_FILE = "f.html"
    const real = globalThis.fetch
    globalThis.fetch = stored(discordThread())
    try { pasteText(w, discordThread()); await tick() } finally { globalThis.fetch = real }
    const again = open(html, w.localStorage.getItem(KEY))
    expect(cards(again)).toHaveLength(1)
    expect(cards(again)[0].querySelector(".nb-att-excerpt").textContent).toContain("Discord thread")
  })

  test("a short paste and Ctrl+Shift+V land in the box as text", async () => {
    const w = open(html)
    expect(pasteText(w, "ls -la").defaultPrevented).toBe(false)
    const ta = w.document.querySelector(".reply-box")
    ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "V", code: "KeyV", ctrlKey: true, shiftKey: true, bubbles: true }))
    expect(pasteText(w, discordThread()).defaultPrevented).toBe(false)
    await tick()
    expect(cards(w)).toHaveLength(0)
  })

  test("a French text opened from disk is kept in the page, whole in the export, accents intact", async () => {
    const w = open(html)
    const fr = frenchText(14)
    type(w, "Bonjour,")
    expect(pasteText(w, fr).defaultPrevented).toBe(true)
    await tick()
    expect(cards(w)).toHaveLength(1)
    expect(w.document.querySelector(".reply-box").value).toBe("Bonjour,")
    expect(w.brainstormAnswers()).toContain("### My reply to Ada on #9\n\nBonjour,\n\n```text\n" + fr + "\n```\n")
  })

  test("a Send with only a pasted text goes out, and a Send while it is still going up waits", async () => {
    const w = open(html)
    let sends = 0
    w.liveSend = () => { sends++ }
    w.BRAINSTORM_LIVE_FILE = "f.html"
    const real = globalThis.fetch
    let land: (v: unknown) => void = () => {}
    globalThis.fetch = (async () => new Promise((r) => { land = r })) as any
    const ta = w.document.querySelector(".reply-box")
    const ctrlEnter = () => ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
    try {
      pasteText(w, discordThread())
      await tick()
      expect(w.NB.attachments.busy()).toBe(1)
      ctrlEnter()
      expect(sends).toBe(0)
      land({ ok: true, json: async () => ({ ok: true, file: "f-pasted-text-2026-11-21-0246.txt", size: 9, marker: MARKER }) })
      await tick()
      ctrlEnter()
      expect(sends).toBe(1)
    } finally { globalThis.fetch = real }
  })
})
