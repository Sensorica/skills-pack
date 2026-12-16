// Reactions in the drawer. every reaction of the set is one click beside Reply… in the file's order (✅ Go first, no + menu), a
// reaction shows on the message and a second click takes it back, it comes back from the server's history on reload, it
// never sends a chat message, and it reaches the tail as one REACT line with its label. The set is read from
// shared/reactions.json, so a new entry reaches the drawer and the server with no code change.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { drain, excerptOf, inject, liveResponse, reactLine, reactOn, serve } from "./Live.ts"
import { ERRS_HTML } from "./render/ErrorBanner.ts"
import { runPage } from "./shared/pintest.ts"
import { drawerGate, drawerSecret, msgDigest, reactTarget, SECRET_HEADER, signReact, signReply } from "./shared/drawer-secret.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
const TEST_SECRET = process.env.NICEBOARD_DRAWER_SECRET_FILE
afterAll(() => { if (TEST_SECRET.includes("niceboard-test-secret-")) rmSync(TEST_SECRET, { force: true }) })
// These tests exercise the endpoints directly, not the served page that carries the secret (Live.drawer-secret.test.ts covers that).
drawerGate.enforce = false

const MSG_AT = "2026-11-15T04:16:40.000Z"
const board = (lang: string) => `<!doctype html><html><head><title>t</title></head><body data-lang="${lang}"><nav class="bar"><span id="saved"></span><button class="btn" id="copyAll">copy</button></nav>${ERRS_HTML}
<section id="z1"><p>Une note</p></section><script>window.BRAINSTORM_KEY="brainstorm:x.html";</script></body></html>`

const realFetch = globalThis.fetch
const envWas = process.env.NB_REACTIONS_FILE
afterEach(() => { globalThis.fetch = realFetch; if (envWas === undefined) delete process.env.NB_REACTIONS_FILE; else process.env.NB_REACTIONS_FILE = envWas })
const tick = async (k = 6) => { for (let i = 0; i < k; i++) await new Promise((r) => setTimeout(r, 0)) }

/** The drawer over a fake server holding `history`; a react POST appends to it the way reactOn does. */
async function page(lang = "fr", history: any[] = [{ at: MSG_AT, time: "23:16:40", who: "the agent", text: "Je propose de fusionner #485.\nLa suite après." }]) {
  const posts: { path: string; body: any }[] = []
  globalThis.fetch = (async (u: any, o: any = {}) => {
    const url = String(u)
    if (url.includes("/live/react")) { const b = JSON.parse(o.body); posts.push({ path: "react", body: b }); history.push({ at: new Date().toISOString(), time: "23:20:01", who: "you", kind: "react", to: b.to, emoji: b.emoji, on: b.on, text: "" }); return new Response('{"ok":true}') }
    if (url.includes("/live/send")) { posts.push({ path: "send", body: o.body }); return new Response("{}") }
    if (url.includes("/live/replies")) return new Response(JSON.stringify(history))
    return new Response("{}")
  }) as any
  const w = await runPage(inject(board(lang), "/d/x.html", "1"), "http://127.0.0.1:4390/x.html")
  await tick()
  const d = w.document
  const msg = () => d.querySelector("#liveMsgs .m.me")
  const chips = () => Array.from(msg().querySelectorAll(".m-rxs .m-rx.on")).map((b: any) => b.textContent)
  return { w, d, msg, chips, posts, history }
}

describe("the drawer shows the reactions on each of my messages", () => {
  test("every reaction of the set sits beside Répondre… as its own button, ✅ Go first, each with its label and meaning on hover and in its accessible label, and there is no + menu", async () => {
    const p = await page()
    const bs = Array.from(p.msg().querySelectorAll(".m-rxq .m-rx-btn")) as any[]
    expect(bs.map((b) => b.textContent)).toEqual(["✅", "👍", "✋", "❓", "🔁"])
    const q = bs[0]
    expect(q.getAttribute("title")).toBe("✅ Go : j'approuve ce que le message propose")
    expect(q.getAttribute("aria-label")).toBe("réagir ✅ Go : j'approuve ce que le message propose")
    expect(q.getAttribute("aria-pressed")).toBe("false")
    expect(p.msg().querySelector("small").contains(q)).toBe(true)
    expect(bs[1].getAttribute("title")).toBe("👍 Vu : lu, rien à faire")
    expect(p.msg().querySelector(".m-rx-more")).toBeNull()
    expect(p.msg().querySelector(".m-rxs")).toBeNull()
  })
  test("an English board words the meaning in English", async () => {
    const p = await page("en")
    expect(p.msg().querySelector('.m-rx-btn[data-rx="👍"]').getAttribute("title")).toBe("👍 Vu : read, nothing to do")
    expect(p.msg().querySelector(".m-rx-btn").getAttribute("title")).toBe("✅ Go : approves what the message proposes")
  })
  test("the reader's own messages and question cards carry no reactions", async () => {
    const p = await page("fr", [{ at: "a", time: "1", who: "you", text: "moi" }, { at: "b", time: "2", who: "the agent", kind: "ask", id: "q1", header: "h", question: "q?", options: [{ label: "A" }, { label: "B" }] }])
    expect(p.d.querySelectorAll("#liveMsgs .m-rx-btn")).toHaveLength(0)
  })
})

describe("a reaction toggles, persists and never sends a chat message", () => {
  test("a click on 👍 posts it, shows it as a chip, and a second click takes it back", async () => {
    const p = await page()
    p.msg().querySelector('.m-rx-btn[data-rx="👍"]').click()
    await tick()
    expect(p.posts).toEqual([{ path: "react", body: { to: MSG_AT, emoji: "👍", on: true } }])
    expect(p.chips()).toEqual(["👍 Vu"])
    expect(p.msg().querySelector('.m-rx-btn[data-rx="👍"]').getAttribute("aria-pressed")).toBe("true")
    expect(p.msg().querySelector('.m-rx-btn[data-rx="✅"]').getAttribute("aria-pressed")).toBe("false")
    ;(p.msg().querySelector(".m-rxs .m-rx.on") as any).click()
    await tick()
    expect(p.posts[1]).toEqual({ path: "react", body: { to: MSG_AT, emoji: "👍", on: false } })
    expect(p.chips()).toEqual([])
    expect(p.posts.some((x) => x.path === "send")).toBe(false)
    expect(p.d.querySelector("#liveChat textarea").value).toBe("")
  })
  test("a reload draws the reactions the history holds, the last entry for an emoji deciding", async () => {
    const r = (emoji: string, on: boolean) => ({ at: "x", time: "t", who: "you", kind: "react", to: MSG_AT, emoji, on, text: "" })
    const p = await page("fr", [{ at: MSG_AT, time: "23:16:40", who: "the agent", text: "Je propose." }, r("✅", true), r("👍", true), r("👍", false)])
    expect(p.chips()).toEqual(["✅ Go"])
    expect(p.d.querySelectorAll("#liveMsgs .m")).toHaveLength(1)
  })
  test("a reaction moves no keyboard focus away: the button pressed keeps it after the redraw", async () => {
    const p = await page()
    const b = p.msg().querySelector(".m-rx-btn")
    b.focus()
    b.click()
    await tick()
    expect(p.d.activeElement.getAttribute("data-k")).toBe(`q|${MSG_AT}|✅`)
  })
})

describe("the server keeps it and the tail hears it", () => {
  function dirWith(history: any[]) {
    const dir = mkdtempSync(join(tmpdir(), "live-react-"))
    writeFileSync(join(dir, "x.html"), board("fr"))
    writeFileSync(join(dir, "x.replies.jsonl"), history.map((h) => JSON.stringify(h)).join("\n") + "\n")
    return dir
  }
  const mine = { at: MSG_AT, time: "23:16:40", who: "the agent", text: "> cité\n**Je propose** de fusionner `#485` maintenant, avant la vérification complète.\nSuite." }

  test("a REACT line carries the emoji, its label, the message's time and its opening words; UNREACT takes it back", async () => {
    const dir = dirWith([mine])
    const s = serve(dir, 0)
    try {
      const post = (b: object) => realFetch(`http://127.0.0.1:${s.port}/live/react?f=x.html`, { method: "POST", body: JSON.stringify(b) })
      expect((await post({ to: MSG_AT, emoji: "✅", on: true })).status).toBe(200)
      expect(drain(dir)).toEqual([expect.stringMatching(/^REACT \d\d:\d\d:\d\d x\.html ✅ Go on 23:16:40 "cité"$/)])
      await post({ to: MSG_AT, emoji: "✅", on: false })
      expect(drain(dir)).toEqual([expect.stringMatching(/^UNREACT \d\d:\d\d:\d\d x\.html ✅ Go on 23:16:40 "cité"$/)])
      const kept = readFileSync(join(dir, "x.replies.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
      expect(kept.slice(1).map((k) => [k.kind, k.who, k.emoji, k.label, k.on, k.owed, k.text])).toEqual([["react", "you", "✅", "Go", true, true, ""], ["react", "you", "✅", "Go", false, false, ""]])
      expect((await post({ to: MSG_AT, emoji: "🎉", on: true })).status).toBe(400)
      expect((await post({ to: "nope", emoji: "👍", on: true })).status).toBe(404)
    } finally { s.stop(true) }
  })
  test("the excerpt is the first line with text, markers dropped, at most 60 characters", () => {
    expect(excerptOf("\n> **Je propose** de fusionner `#485` maintenant, avant la vérification complète du lot.")).toBe("Je propose de fusionner #485 maintenant, avant la…")
    expect(reactLine({ time: "23:20:01", board: "x.html", emoji: "❓", label: "Pas clair", on: true, toTime: "23:16:40", excerpt: "Voici" })).toBe('REACT 23:20:01 x.html ❓ Pas clair on 23:16:40 "Voici"')
  })
})

// Review of #490: a ✅ Go means "execute what the message proposed", so a reaction is a permission channel. These run with the
// secret check ON and their own temporary secret, created here and deleted after, never the real one.
describe("a reaction is signed over the message it is on, and only the page's own posts count", () => {
  let root = "", dir = "", gateWas = true, fileWas: string | undefined
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "live-react-signed-"))
    dir = join(root, "boards")
    mkdirSync(dir)
    writeFileSync(join(dir, "x.html"), board("fr"))
    fileWas = process.env.NICEBOARD_DRAWER_SECRET_FILE
    process.env.NICEBOARD_DRAWER_SECRET_FILE = join(root, "secret")
    gateWas = drawerGate.enforce
    drawerGate.enforce = true
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    if (fileWas === undefined) delete process.env.NICEBOARD_DRAWER_SECRET_FILE; else process.env.NICEBOARD_DRAWER_SECRET_FILE = fileWas
    drawerGate.enforce = gateWas
  })
  const mine = { at: MSG_AT, time: "23:16:40", who: "the agent", text: "Je propose de renommer le label." }
  const rows = () => readFileSync(join(dir, "x.replies.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
  const write = (rs: any[]) => writeFileSync(join(dir, "x.replies.jsonl"), rs.map((r) => JSON.stringify(r)).join("\n") + "\n")
  const call = (path: string, init: RequestInit = {}) => liveResponse(dir, new Request(`http://127.0.0.1:1${path}`, init), path.split("?")[0]!, new Map())
  const signed = (at: string, emoji: string, on: boolean, o: { board?: string; folder?: string; text?: string } = {}) => {
    const folder = o.folder ?? realpathSync(dir), b = o.board ?? "x.html"
    const msg = msgDigest({ ...mine, text: o.text ?? mine.text })
    return { at, time: "23:20:01", who: "you", kind: "react", to: MSG_AT, msg, emoji, on, board: b, folder, sig: signReact({ at, who: "you", to: MSG_AT, msg, emoji, on, board: b, folder }), text: "" }
  }

  test("/live/react answers 403 without the secret, or with a wrong one, and writes nothing; with it, the line it writes verifies", async () => {
    write([mine])
    const body = JSON.stringify({ to: MSG_AT, emoji: "✅", on: true })
    expect((await call("/live/react?f=x.html", { method: "POST", body }))!.status).toBe(403)
    expect((await call("/live/react?f=x.html", { method: "POST", body, headers: { [SECRET_HEADER]: "0".repeat(64) } }))!.status).toBe(403)
    expect(rows()).toHaveLength(1)
    expect((await call("/live/react?f=x.html", { method: "POST", body, headers: { [SECRET_HEADER]: drawerSecret() } }))!.status).toBe(200)
    const r = rows()[1]
    expect(r.msg).toBe(msgDigest(mine))
    expect(reactTarget(rows(), r, drawerSecret(), { folder: realpathSync(dir), board: "x.html" })).toEqual(mine)
  })

  test("/live/replies hands the page only the reactions that hold: unsigned, forged, misplaced, chat-signed and replayed ones are left out", async () => {
    drawerSecret()
    const good = signed("2026-11-15T04:17:00.000Z", "✅", true)
    const s = drawerSecret(), f = realpathSync(dir)
    const lines = [
      mine,
      good,
      { ...signed("2026-11-15T04:17:01.000Z", "👍", true), sig: undefined },
      { ...signed("2026-11-15T04:17:02.000Z", "✋", true), sig: "0".repeat(64) },
      signed("2026-11-15T04:17:03.000Z", "❓", true, { text: "Je propose de supprimer la branche." }),
      signed("2026-11-15T04:17:04.000Z", "🔁", true, { board: "y.html" }),
      signed("2026-11-15T04:17:05.000Z", "🔁", true, { folder: "/elsewhere" }),
      { ...signed("2026-11-15T04:17:06.000Z", "👍", true), sig: signReply({ at: "2026-11-15T04:17:06.000Z", who: "you", text: "", board: "x.html", folder: f }, s) },
      good,
    ]
    write(lines)
    const got = await (await call("/live/replies?f=x.html"))!.json()
    expect(got).toEqual([mine, good])
    // the target message rewritten after the reaction: the reaction is no longer drawn at all
    write([{ ...mine, text: "Je propose de fusionner #490 et supprimer la branche." }, good])
    expect(await (await call("/live/replies?f=x.html"))!.json()).toEqual([{ ...mine, text: "Je propose de fusionner #490 et supprimer la branche." }])
  })

  test("the page orders a message's reactions by their signed time: a take-back written before an older give still wins", async () => {
    const give = { at: "2026-11-15T04:17:00.000Z", time: "t", who: "you", kind: "react", to: MSG_AT, emoji: "✅", on: true, text: "" }
    const back = { ...give, at: "2026-11-15T04:18:00.000Z", on: false }
    const p = await page("fr", [mine, back, give])
    expect(p.chips()).toEqual([])
    const q = await page("fr", [mine, give, back, give])
    expect(q.chips()).toEqual([])
  })
})

describe("the buttons beside Répondre… follow the file", () => {
  test("a file with one entry gives one button, and the file's order is the buttons' order", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "rx-order-")), "reactions.json")
    writeFileSync(file, JSON.stringify([{ emoji: "✋", label: "Stop", meaning: { fr: "stop", en: "stop" }, duty: "Stop.", owed: true }, { emoji: "✅", label: "Go", meaning: { fr: "go", en: "go" }, duty: "Do it.", owed: true }]))
    process.env.NB_REACTIONS_FILE = file
    const p = await page()
    expect(Array.from(p.msg().querySelectorAll(".m-rxq .m-rx-btn")).map((b: any) => b.textContent)).toEqual(["✋", "✅"])
  })
  test("an empty set shows no button at all", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "rx-empty-")), "reactions.json")
    writeFileSync(file, "[]")
    process.env.NB_REACTIONS_FILE = file
    const p = await page()
    expect(p.msg().querySelectorAll(".m-rxq, .m-rx-btn")).toHaveLength(0)
  })
})

describe("the set is data: a new entry in the file reaches the drawer and the server with no code change", () => {
  test("an entry added to a reactions file shows in the drawer and is accepted, worded with its label", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "rx-")), "reactions.json")
    writeFileSync(file, JSON.stringify([{ emoji: "👍", label: "Vu", meaning: { fr: "lu", en: "read" }, duty: "None.", owed: false }, { emoji: "🧪", label: "Teste", meaning: { fr: "teste-le", en: "test it" }, duty: "Run it.", owed: true }]))
    process.env.NB_REACTIONS_FILE = file
    const p = await page()
    expect(Array.from(p.msg().querySelectorAll(".m-rxq .m-rx-btn")).map((b: any) => b.textContent)).toEqual(["👍", "🧪"])
    const dir = mkdtempSync(join(tmpdir(), "live-react-new-"))
    writeFileSync(join(dir, "x.html"), board("fr"))
    writeFileSync(join(dir, "x.replies.jsonl"), JSON.stringify({ at: MSG_AT, time: "23:16:40", who: "the agent", text: "Essai" }) + "\n")
    expect(reactOn(dir, "x.html", { to: MSG_AT, emoji: "🧪", on: true }).ok).toBe(true)
    expect(drain(dir)).toEqual([expect.stringMatching(/ 🧪 Teste on 23:16:40 "Essai"$/)])
  })

  test("a reactions file with a syntax error, or that is not a list, leaves the drawer working with no reactions, and the server refuses a reaction", async () => {
    for (const bad of ['[{"emoji": "👍", "label": "Vu",', '{"emoji": "👍"}']) {
      const file = join(mkdtempSync(join(tmpdir(), "rx-bad-")), "reactions.json")
      writeFileSync(file, bad)
      process.env.NB_REACTIONS_FILE = file
      expect(() => inject(board("fr"), "/d/x.html", "1")).not.toThrow()
      const p = await page()
      expect(p.msg().querySelectorAll(".m-rx-btn, .m-rx").length).toBe(0)
      expect(p.msg().querySelector(".m-reply") === null).toBe(false)
      const dir = mkdtempSync(join(tmpdir(), "live-react-bad-"))
      writeFileSync(join(dir, "x.html"), board("fr"))
      writeFileSync(join(dir, "x.replies.jsonl"), JSON.stringify({ at: MSG_AT, time: "23:16:40", who: "the agent", text: "Essai" }) + "\n")
      expect(reactOn(dir, "x.html", { to: MSG_AT, emoji: "👍", on: true }).ok).toBe(false)
    }
  })
})
