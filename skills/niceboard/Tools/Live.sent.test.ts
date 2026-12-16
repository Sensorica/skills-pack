// What was sent from a reply box shows on the board, under that box's stub, from the server's copy of the latest Send:
// never older than the last Send, a "Title:" first line split into its own copy block, and the session's correction
// shown in its place with the touches it made.
import { PLACE_JS } from "./shared/place.ts"
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import { correctReply, inject, liveResponse, saveState } from "./Live.ts"
import { drawerGate, readDrawerSecret, signReply, verifyReply, verifySend } from "./shared/drawer-secret.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
// These tests exercise the endpoints directly, not the served page that carries the secret (Live.drawer-secret.test.ts covers that).
drawerGate.enforce = false

const SRC = "# Facts\n\n## The thread\n\n```board-stickies\n- title: A fact\n  kind: fact\n```\n\n## Reply\n\n```board-reply\nto: Ada\nlang: English\n```\n"
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "live-sent-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  // built with the drawer off; the reply box is the same with it on (Board.replydrawer.test.ts, demo#561)
  const html = buildBoard(parseBoard(SRC), { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true, drawer: false })
  writeFileSync(join(dir, "f.html"), html)
  return { dir, html }
}
const post = (dir: string, path: string, body: string) => liveResponse(dir, new Request(`http://127.0.0.1${path}?f=f.html`, { method: "POST", body }), path, new Map())
const get = async (dir: string, path: string) => (await liveResponse(dir, new Request(`http://127.0.0.1${path}?f=f.html`), path, new Map()))!.json()

const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
function open(html: string) {
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const w = new Window({ url: "http://localhost/f.html" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  w.BRAINSTORM_KEY = "brainstorm:f.html"
  new Function(...GLOBALS, PLACE_JS + "\n" + runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
  return w
}

describe("the server keeps the latest sent text of each box", () => {
  test("two Sends in a row: the second is what it hands back", async () => {
    const { dir } = fixture()
    await post(dir, "/live/sent", JSON.stringify({ at: "2026-11-09T23:12:00.000Z", replies: { "1": { to: "Ada", text: "first version" } } }))
    await post(dir, "/live/sent", JSON.stringify({ at: "2026-11-09T23:17:00.000Z", replies: { "1": { to: "Ada", text: "second version, with [a link](https://x.org)" } } }))
    const s = await get(dir, "/live/sent")
    expect(s["1"]).toMatchObject({ at: "2026-11-09T23:17:00.000Z", to: "Ada", text: "second version, with [a link](https://x.org)" })
  })
  test("an older Send arriving late never replaces a newer one", async () => {
    const { dir } = fixture()
    await post(dir, "/live/sent", JSON.stringify({ at: "2026-11-09T23:17:00.000Z", replies: { "1": { to: "Ada", text: "newer" } } }))
    await post(dir, "/live/sent", JSON.stringify({ at: "2026-11-09T23:12:00.000Z", replies: { "1": { to: "Ada", text: "older" } } }))
    expect((await get(dir, "/live/sent"))["1"].text).toBe("newer")
  })
  test("Live.ts correct puts the corrected text in that place, with the touches", async () => {
    const { dir } = fixture()
    saveState(dir, "f.html", JSON.stringify({ reply: { "1": "Hi teh" } }))
    await post(dir, "/live/sent", JSON.stringify({ at: "2026-11-09T23:17:00.000Z", replies: { "1": { to: "Ada", text: "Hi teh" } } }))
    correctReply(dir, "f.html", 1, "Hi the", "teh → the")
    const s = await get(dir, "/live/sent")
    expect(s["1"]).toMatchObject({ text: "Hi the", touches: "teh → the" })
    expect(typeof s["1"].correctedAt).toBe("string")
    expect(JSON.parse(readFileSync(join(dir, "f.sent.json"), "utf8"))["1"].text).toBe("Hi the")
  })
  test("a correction of a box never sent keeps no send time", async () => {
    const { dir } = fixture()
    saveState(dir, "f.html", JSON.stringify({ reply: { "1": "Hi teh" } }))
    correctReply(dir, "f.html", 1, "Hi the", "teh → the")
    const s = await get(dir, "/live/sent")
    expect(s["1"].at).toBeUndefined()
    expect(s["1"]).toMatchObject({ text: "Hi the", touches: "teh → the" })
  })
})

describe("the board shows it", () => {
  test("under the box's stub, the latest of two Sends, headed by its time", () => {
    const { html } = fixture()
    const w = open(html), d = w.document
    w.brainstormSent({ "1": { at: "2026-11-09T23:12:00.000Z", to: "Ada", text: "first version" } })
    w.brainstormSent({ "1": { at: "2026-11-09T23:17:00.000Z", to: "Ada", text: "second version" } })
    const zones = d.querySelectorAll(".reply-sent[data-r='1']")
    expect(zones.length).toBe(1)
    const z = zones[0]
    expect(z.previousElementSibling.classList.contains("reply-stub")).toBe(true)
    expect(z.querySelector(".rs-head").textContent).toMatch(/^sent \d\d:\d\d/)
    expect(z.querySelector(".rs-text").textContent).toBe("second version")
  })
  test("a text that opens with Title: shows the title and the body as two blocks, each with its copy button", () => {
    const { html } = fixture()
    const w = open(html), d = w.document
    w.brainstormSent({ "1": { at: "2026-11-09T23:17:00.000Z", to: "Ada", text: "Title: The README is up\n\nBody line one.\nBody line two." } })
    const blocks = [...d.querySelectorAll(".reply-sent[data-r='1'] .rs-text")].map((b: any) => b.textContent)
    expect(blocks).toEqual(["The README is up", "Body line one.\nBody line two."])
    expect(d.querySelectorAll(".reply-sent[data-r='1'] button.rs-copy").length).toBe(2)
  })
  test("a correction shows its time and its touches", () => {
    const { html } = fixture()
    const w = open(html), d = w.document
    w.brainstormSent({ "1": { at: "2026-11-09T23:17:00.000Z", to: "Ada", text: "Hi the", correctedAt: "2026-11-09T23:20:00.000Z", touches: "teh → the" } })
    expect(d.querySelector(".reply-sent[data-r='1'] .rs-head").textContent).toMatch(/corrected \d\d:\d\d: teh → the/)
  })
  test("a box never sent but corrected is headed corrected, never sent", () => {
    const { html } = fixture()
    const w = open(html), d = w.document
    w.brainstormSent({ "1": { to: "", text: "Hi the", correctedAt: "2026-11-09T23:20:00.000Z", touches: "teh → the" } })
    expect(d.querySelector(".reply-sent[data-r='1'] .rs-head").textContent).toMatch(/^corrected \d\d:\d\d: teh → the$/)
  })
  test("the Copy button of a sent or corrected zone puts the reply text on the clipboard, never the button", async () => {
    const { html } = fixture()
    const w = open(html), d = w.document
    const copied: unknown[] = []
    Object.defineProperty(w, "isSecureContext", { value: true, configurable: true })
    Object.defineProperty(w.navigator, "clipboard", { value: { writeText: (t: unknown) => { copied.push(t); return Promise.resolve() } }, configurable: true })
    w.brainstormSent({ "1": { at: "2026-11-09T23:17:00.000Z", to: "Ada", text: "Title: The README is up\n\nBody line one.\nBody line two." } })
    const [titleBtn, bodyBtn] = [...d.querySelectorAll(".reply-sent[data-r='1'] button.rs-copy")] as any[]
    titleBtn.click()
    bodyBtn.click()
    w.brainstormSent({ "1": { at: "2026-11-09T23:17:00.000Z", to: "Ada", text: "Hi the", correctedAt: "2026-11-09T23:20:00.000Z", touches: "teh → the" } })
    ;(d.querySelector(".reply-sent[data-r='1'] button.rs-copy") as any).click()
    expect(copied.map((t) => (typeof t === "string" ? t : String(t)))).toEqual(["The README is up", "Body line one.\nBody line two.", "Hi the"])
  })
  test("the page lists its reply boxes for the live layer, and the live layer posts them after a Send and polls them back", () => {
    const { html } = fixture()
    const w = open(html), ta = w.document.querySelector(".reply-box")
    ta.value = "my words"; ta.dispatchEvent(new w.Event("input"))
    expect(w.brainstormReplies()).toEqual({ "1": { to: "Ada", text: "my words", atts: [] } })
    const out = inject(html, "/d/f.html", "1")
    expect(out).toContain("/live/sent?f=")
    expect(out).toContain("brainstormReplies")
    expect(out).toContain("brainstormSent")
  })
})

describe("a Send is logged with the signature BoardReplyGate checks", () => {
  test("the SEND event carries the folder and a signature that verifies as the sender's, and only for these words", async () => {
    const { dir } = fixture()
    await post(dir, "/live/send", "### Décisions\n\n- G3: Par projet")
    const ev = readFileSync(join(dir, ".live", "events.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((e) => e.kind === "SEND")
    expect(ev.board).toBe("f.html")
    const secret = readDrawerSecret()!
    const where = { folder: ev.folder, board: "f.html" }
    expect(verifySend(ev, secret, where)).toBe(true)
    expect(verifySend({ ...ev, text: "- G3: Par urgence" }, secret, where)).toBe(false)
    expect(verifySend(ev, secret, { ...where, board: "g.html" })).toBe(false)
    // under its own prefix: it is no chat line's signature, and a chat line's signature is no Send's
    const rec = { kind: "chat", at: ev.sent, who: "you", text: ev.text, board: ev.board, folder: ev.folder, sig: ev.sig }
    expect(verifyReply(rec, secret, where)).toBe(false)
    expect(verifySend({ ...ev, sig: signReply({ at: ev.sent, who: "you", text: ev.text, board: ev.board, folder: ev.folder }, secret) }, secret, where)).toBe(false)
  })
})
