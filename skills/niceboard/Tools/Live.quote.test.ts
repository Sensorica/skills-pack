// Quoting in the drawer. Reply… quotes a whole message, Quote a selection inside one, Ask keeps the
// selection's lines, all three through shared/contextmenu.js's one drawer writer; the CHAT event carries the quote.
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { drain, inject, serve } from "./Live.ts"
import { ERRS_HTML } from "./render/ErrorBanner.ts"
import { runPage } from "./shared/pintest.ts"
import { drawerGate } from "./shared/drawer-secret.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503): secretPath() reads this variable
// lazily, at each call, so setting it here, after the imports, still redirects every later read of the secret
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
// These tests exercise the endpoints directly, not the served page that carries the secret (Live.drawer-secret.test.ts covers that).
drawerGate.enforce = false
import { CONTEXTMENU_JS } from "./shared/contextmenu.ts"

const MSG = "Voici ma réponse.\nDeuxième ligne avec **gras**.\n\n- un point\n- un autre point"
const board = (lang: string) => `<!doctype html><html><head><title>t</title></head><body data-lang="${lang}"><nav class="bar"><span id="saved"></span><button class="btn" id="copyAll">copy</button></nav>${ERRS_HTML}
<section id="z1"><p id="para">Une note</p></section><script>window.BRAINSTORM_KEY="brainstorm:x.html";</script></body></html>`

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
const tick = () => new Promise((r) => setTimeout(r, 0))

async function page(lang = "fr", replies: any[] = [{ at: "2026-11-15T03:49:15.000Z", time: "22:49:15", who: "me", text: MSG }]) {
  const sent: string[] = []
  globalThis.fetch = (async (u: any, o: any = {}) => {
    const url = String(u)
    if (url.includes("/live/send")) { sent.push(String(o.body)); return new Response(JSON.stringify({ at: "x" })) }
    if (url.includes("/live/replies")) return new Response(JSON.stringify(replies))
    return new Response("{}")
  }) as any
  const w = await runPage(inject(board(lang), "/d/x.html", "1"), "http://127.0.0.1:4390/x.html")
  for (let i = 0; i < 5; i++) await tick()
  const d = w.document
  const ta = d.querySelector("#liveChat textarea")
  const msg = () => d.querySelector("#liveMsgs .m.me")
  const select = (node: any, from?: number, to?: number) => {
    const r = d.createRange()
    if (from == null) r.selectNodeContents(node); else { r.setStart(node, from); r.setEnd(node, to) }
    const s = w.getSelection(); s.removeAllRanges(); s.addRange(r)
  }
  const right = (el: any) => el.dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50, button: 2 }))
  const item = (id: string) => d.querySelector(`#nbcm [data-act="${id}"]`)
  return { w, d, ta, msg, select, right, item, sent }
}
// the reference chips in the drawer's draft (attach-client.js, liveAddRef)
const chipsOf = (d: any) => [...d.querySelectorAll("#liveFiles .ref-chip")] as any[]
// the text node of the message body that holds `s`
function textNode(el: any, s: string): any {
  const walk = el.ownerDocument.createTreeWalker(el, 4)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent.includes(s) && !n.parentElement.closest("small")) return n
  return null
}

describe("Reply… quotes one of the agent's messages whole into the chat", () => {
  test("each of my messages carries Reply… (Répondre… on a French board), the reader's own do not", async () => {
    const p = await page("fr", [{ at: "a", time: "22:49", who: "me", text: "un" }, { at: "b", time: "22:50", who: "you", text: "deux" }])
    expect(p.d.querySelectorAll("#liveMsgs .m-reply")).toHaveLength(1)
    expect(p.msg().querySelector(".m-reply").textContent).toBe("Répondre…")
    expect(p.d.querySelector("#liveMsgs .m.you .m-reply")).toBeNull()
    const en = await page("en")
    expect(en.msg().querySelector(".m-reply").textContent).toBe("Reply…")
  })
  test("a click puts the message as a markdown blockquote, then a blank line, the caret after it, and sends nothing", async () => {
    const p = await page()
    p.msg().querySelector(".m-reply").click()
    const want = "> Voici ma réponse.\n> Deuxième ligne avec **gras**.\n> \n> - un point\n> - un autre point\n\n"
    expect(p.ta.value).toBe(want)
    expect(p.ta.selectionStart).toBe(want.length)
    expect(p.d.activeElement).toBe(p.ta)
    expect(p.sent).toHaveLength(0)
  })
  test("quotes stack, and what was already written stays first", async () => {
    const p = await page()
    p.ta.value = "déjà écrit"
    p.msg().querySelector(".m-reply").click()
    p.msg().querySelector(".m-reply").click()
    expect(p.ta.value.startsWith("déjà écrit\n\n> Voici ma réponse.\n")).toBe(true)
    expect(p.ta.value.split("> Voici ma réponse.").length).toBe(3)
  })
})

describe("a selection inside one of the agent's messages offers Quote beside Ask, in the menu and on the chip", () => {
  test("the context menu lists Quote (Citer) and Ask on it; Quote puts only the selected words", async () => {
    const p = await page()
    const n = textNode(p.msg(), "Deuxième ligne")
    const at = n.textContent.indexOf("Deuxième")
    p.select(n, at, at + "Deuxième ligne".length)
    p.right(n.parentElement)
    expect(p.item("quote").textContent).toBe("Citer")
    expect(p.item("ask")).not.toBeNull()
    p.item("quote").click()
    expect(p.ta.value).toBe("> Deuxième ligne\n\n")
    expect(p.sent).toHaveLength(0)
  })
  test("the selection chip carries the same two actions, and a selection on the board shows no chip and no Quote", async () => {
    const p = await page()
    const n = textNode(p.msg(), "un autre point")
    const at = n.textContent.indexOf("un autre point")
    p.select(n, at, at + "un autre point".length)
    expect(p.w.NB.contextmenu.chip()).toEqual(["quote", "ask"])
    p.d.querySelector('#nbcmChip [data-act="quote"]').click()
    expect(p.ta.value).toBe("> un autre point\n\n")
    expect(p.d.getElementById("nbcmChip").hidden).toBe(true)
    p.select(p.d.getElementById("para"))
    expect(p.w.NB.contextmenu.chip()).toEqual([])
    p.right(p.d.getElementById("para"))
    expect(p.item("quote")).toBeNull()
  })
  test("the selection chip is placed through NB.place (inside the viewport), never by hand", async () => {
    const p = await page()
    const calls: any[] = []
    const real = p.w.NB.place.apply
    p.w.NB.place.apply = (el: any, anchor: any, opts: any) => { calls.push({ el, anchor, opts }); return real(el, anchor, opts) }
    const n = textNode(p.msg(), "un autre point")
    const at = n.textContent.indexOf("un autre point")
    p.select(n, at, at + "un autre point".length)
    expect(p.w.NB.contextmenu.chip()).toEqual(["quote", "ask"])
    const c = calls.find((x) => x.el.id === "nbcmChip")
    expect(c).toBeDefined()
    expect(c.opts).toEqual({ gap: 6 })
    expect(typeof c.anchor.right).toBe("number")
    expect(/chip\.style\.(left|top)\s*=/.test(CONTEXTMENU_JS)).toBe(false)
  })
  test("a selection over the whole message leaves out its header line and the Reply button", async () => {
    const p = await page()
    p.select(p.msg())
    p.w.NB.contextmenu.chip()
    p.d.querySelector('#nbcmChip [data-act="quote"]').click()
    expect(p.ta.value).not.toContain("22:49")
    expect(p.ta.value).not.toContain("Répondre")
    expect(p.ta.value.startsWith("> Voici ma réponse.\n> Deuxième ligne")).toBe(true)
  })
})

describe("the header is left out without losing the message's line breaks (review of #485)", () => {
  test("a message with a blockquote then a paragraph, selected whole, quotes as two lines, never glued", async () => {
    const p = await page("fr", [{ at: "a", time: "22:49:15", who: "me", text: "> ce que tu as dit\n\nma réponse" }])
    p.select(p.msg())
    expect(p.w.NB.contextmenu.chip()).toEqual(["quote", "ask"])
    p.d.querySelector('#nbcmChip [data-act="quote"]').click()
    expect(p.ta.value).toBe("> ce que tu as dit\n> ma réponse\n\n")
  })
  test("a selection of only the header line shows no chip, and the menu offers no Quote", async () => {
    const p = await page()
    const small = p.msg().querySelector("small")
    p.select(small)
    expect(p.w.NB.contextmenu.chip()).toEqual([])
    expect(p.d.getElementById("nbcmChip")?.hidden ?? true).toBe(true)
    p.right(small)
    expect(p.item("quote")).toBeNull()
  })
})

describe("Ask the agent about the selection lands as a clean quoted block (22:48)", () => {
  // Ask on a drawer message follows main's quote of a chat message (#596, the user 2026-11-19 21:29): one blockquote ending in a link to that message
  // the reactions (#490) sit in the message's header (one button per reaction) and, once given, in a row under its words (data-cm-skip):
  // neither is part of who wrote it nor of what it says
  test("Ask on a message quotes neither the reaction buttons nor the row", async () => {
    const p = await page()
    expect(p.msg().querySelectorAll("small .m-rxq .m-rx-btn").length).toBeGreaterThan(1)
    expect(p.msg().querySelector("small .m-rxq")).not.toBeNull()
    p.right(p.msg())
    p.item("ask").click()
    expect(p.ta.value).toBe("> Voici ma réponse.\n> Deuxième ligne avec gras.\n> \n> - un point\n> - un autre point [↩ the agent 22:49:15](#liveMsg-20261115034915000)\n\n")
  })
  test("the lines are kept, the message is linked by its id, the draft's text stays first, the caret is on the empty line below", async () => {
    const p = await page()
    p.ta.value = "déjà écrit"
    p.select(p.msg())
    p.right(textNode(p.msg(), "Voici").parentElement)
    p.item("ask").click()
    expect(p.ta.value).toBe("déjà écrit\n\n> Voici ma réponse.\n> Deuxième ligne avec gras.\n> \n> - un point\n> - un autre point [↩ the agent 22:49:15](#liveMsg-20261115034915000)\n\n")
    expect(p.ta.selectionStart).toBe(p.ta.value.length)
    expect(p.ta.style.height).toMatch(/px$/)
    expect(chipsOf(p.d)).toHaveLength(0)
  })
  test("Ask on a selection in the user's own bubble adds no chip: nothing inside the drawer is a chip, the text carries it", async () => {
    const p = await page("fr", [{ at: "2026-11-15T03:50:00.000Z", time: "22:50:00", who: "you", text: "Ma propre phrase." }])
    const mine = p.d.querySelector("#liveMsgs .m.you")
    p.select(mine)
    p.right(textNode(mine, "Ma propre").parentElement)
    p.item("ask").click()
    expect(chipsOf(p.d)).toHaveLength(0)
    expect(p.ta.value).toBe("> Ma propre phrase. [↩ you 22:50:00](#liveMsg-20261115035000000)\n\n")
  })
  // happy-dom's Selection.toString puts no break between two blocks, as Chrome does: the real-browser check covers that
  // case; here the selection's own line break must survive, where the old Ask flattened it onto one line
  test("on the board, a selection's line breaks are kept and the part goes in as a chip, not as text", async () => {
    const p = await page()
    const a = p.d.getElementById("para")
    a.textContent = "Une note\nLigne un de la note."
    p.select(a)
    p.right(a)
    p.item("ask").click()
    expect(p.ta.value).toBe("> Une note\n> Ligne un de la note.\n\n")
    const chips = chipsOf(p.d)
    expect(chips).toHaveLength(1)
    expect(chips[0].getAttribute("data-kind")).toBe("section")
    expect(chips[0].getAttribute("title")).toContain("#para")
  })
})

describe("the sent message carries the quote, and shows it as one", () => {
  test("a quoted message is drawn with a blockquote in the reader's own bubble", async () => {
    const p = await page("fr", [{ at: "a", time: "22:51", who: "you", text: "> Deuxième ligne\n\nOui, d'accord." }])
    const you = p.d.querySelector("#liveMsgs .m.you")
    expect(you.querySelector("blockquote").textContent).toBe("Deuxième ligne")
    expect(you.textContent).toContain("Oui, d'accord.")
  })
  test("the CHAT event's MORE lines carry the quote verbatim, as markdown", async () => {
    const dir = mkdtempSync(join(tmpdir(), "live-quote-"))
    writeFileSync(join(dir, "x.html"), board("fr"))
    const s = serve(dir, 0)
    try {
      await realFetch(`http://127.0.0.1:${s.port}/live/send?kind=chat&f=x.html`, { method: "POST", body: "> Deuxième ligne\n> - un point\n\nOui, d'accord." })
      expect(drain(dir)).toEqual([expect.stringMatching(/^CHAT \d\d:\d\d:\d\d x\.html 4 lines$/), "MORE > Deuxième ligne", "MORE > - un point", "MORE ", "MORE Oui, d'accord."])
    } finally { s.stop(true) }
  })
})
