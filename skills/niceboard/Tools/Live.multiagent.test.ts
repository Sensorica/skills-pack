// Multi-agent Live: two agents tail one board, each by its --as label, and every
// send names who it is for: one label, or all.
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { addressedTo, answerOn, askerOf, askOn, beat, drain, event, inject, receivedAt, recipient, recipients, serve, STALE_MS, toField } from "./Live.ts"
import { drawerGate } from "./shared/drawer-secret.ts"

// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
process.on("exit", () => { try { rmSync(process.env.NICEBOARD_DRAWER_SECRET_FILE!, { force: true }) } catch { /* already gone */ } })
// the endpoints are exercised directly, not through the served page that carries the secret
drawerGate.enforce = false

const BOARD = `<!doctype html><html lang="fr"><head><title>t</title></head><body data-lang="fr"><nav class="bar"><span id="saved"></span><button class="btn" id="copyAll">copy my answers</button></nav>
<script>window.BRAINSTORM_KEY="brainstorm:x.html";</script></body></html>`

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "live-ma-"))
  writeFileSync(join(dir, "x.html"), BOARD)
  return dir
}

const SOUSHAI = { id: "soushai-x", boards: ["x.html"], label: "the agent" }
const HERMES = { id: "hermes-x", boards: ["x.html"], label: "Hermes (Salt)" }
const more = (lines: string[]) => lines.filter((l) => l.startsWith("MORE")).map((l) => l.slice(5))
const send = (dir: string, text: string, to?: string, kind = "SEND") => event(dir, { kind, board: "x.html", text, sent: new Date().toISOString(), ...(to === undefined ? {} : { to: recipient(to) }) })

/**
 * The way Hermes's watcher (`scripts/niceboard_wait.py` under Hermes's home) reads a tail's log: skip lines until one starts with SEND, CHAT or
 * ANSWER, then keep every line up to the next such header. Each block's header must still be `<KIND> <time> <board> <n> lines`, with
 * its optional `skill=` and `to=` at the end, and exactly <n> counted MORE lines (a `MORE ↪` continues the one above).
 */
function watcherBlocks(log: string[]): { header: string; to: string | null; lines: string[] }[] {
  const out: { header: string; to: string | null; lines: string[] }[] = []
  for (const l of log) {
    if (/^(SEND|CHAT|ANSWER) /.test(l)) out.push({ header: l, to: null, lines: [] })
    else if (out.length) out.at(-1)!.lines.push(l)
  }
  for (const b of out) {
    const h = /^(?:SEND|CHAT) \d\d:\d\d:\d\d [\w.-]+\.html (\d+) lines(?: skill=\S+)?(?: to=((?:"[^"]+"|[^\s",]+)(?:,(?:"[^"]+"|[^\s",]+))*))?$/.exec(b.header) ?? /^ANSWER \d\d:\d\d:\d\d [\w.-]+\.html \S+ (\d+) lines(?: to=((?:"[^"]+"|[^\s",]+)(?:,(?:"[^"]+"|[^\s",]+))*))?$/.exec(b.header)
    if (!h) throw new Error(`header moved: ${b.header}`)
    const counted = b.lines.filter((l) => l.startsWith("MORE ") && !l.startsWith("MORE ↪")).length
    if (counted !== Number(h[1])) throw new Error(`${b.header}: ${counted} MORE lines`)
    // several recipients come joined by commas; read here as "A + B"
    b.to = h[2] ? (h[2].match(/"[^"]+"|[^,]+/g) ?? []).map((x) => x.replace(/^"|"$/g, "")).join(" + ") : null
  }
  return out
}

describe("multi-agent Live: who a send is for", () => {
  test("recipient, addressedTo and toField: all is everyone, a label is one agent, case aside, and the header field quotes a label with spaces", () => {
    for (const v of [undefined, "", "*", "all", "Tous", "ALL"]) expect(recipient(v)).toBe("all")
    expect(recipient('  Hermes  "(Salt)"\n')).toBe("Hermes (Salt)")
    expect(addressedTo(undefined, HERMES)).toBe(true)
    expect(addressedTo("all", HERMES)).toBe(true)
    expect(addressedTo("hermes (salt)", HERMES)).toBe(true)
    expect(addressedTo("hermes-x", HERMES)).toBe(true)
    expect(addressedTo("the agent", HERMES)).toBe(false)
    expect(addressedTo("the agent", {})).toBe(false)
    expect(toField(undefined)).toBe("")
    expect(toField("all")).toBe(" to=all")
    expect(toField("the agent")).toBe(" to=the agent")
    expect(toField("Hermes (Salt)")).toBe(' to="Hermes (Salt)"')
  })

  test("two tails on one board: a send to one reaches only it, a send to all reaches both, an old event without to reaches both", () => {
    const dir = fixture()
    drain(dir, SOUSHAI); drain(dir, HERMES); drain(dir, { id: "nobody" })
    send(dir, "pour Hermes", "Hermes (Salt)")
    send(dir, "pour the agent", "the agent", "CHAT")
    send(dir, "pour les deux", "all")
    send(dir, "ancien format")
    const s = drain(dir, SOUSHAI), h = drain(dir, HERMES)
    expect(more(s)).toEqual(["pour the agent", "pour les deux", "ancien format"])
    expect(more(h)).toEqual(["pour Hermes", "pour les deux", "ancien format"])
    // the header says who it is for, so each knows whether the other got it too
    expect(watcherBlocks(h).map((b) => b.to)).toEqual(["Hermes (Salt)", "all", null])
    expect(watcherBlocks(s).map((b) => b.to)).toEqual(["the agent", "all", null])
    // a tail without a label hears only what is for all
    expect(more(drain(dir, { id: "nobody" }))).toEqual(["pour les deux", "ancien format"])
  })

  test("a send to an agent that is not listening is kept for its next tail, and its own receipt says when it took it", () => {
    const dir = fixture()
    drain(dir, SOUSHAI)
    send(dir, "Hermes, quand tu reviens", "Hermes (Salt)")
    send(dir, "à tous", "all")
    expect(more(drain(dir, SOUSHAI))).toEqual(["à tous"])
    // the agent's drain moved the board's receipt, never Hermes's
    expect(receivedAt(dir, "x.html")).not.toBe("")
    expect(receivedAt(dir, "x.html", "Hermes (Salt)")).toBe("")
    // Hermes starts later, with an identity new to the folder: the send for it waits; what the agent already took for all is not told again
    expect(more(drain(dir, HERMES))).toEqual(["Hermes, quand tu reviens"])
    expect(receivedAt(dir, "x.html", "Hermes (Salt)")).not.toBe("")
    expect(drain(dir, HERMES)).toEqual([])
  })

  test("Hermes's watcher reads the tail unchanged: header then counted MORE lines, a long line continued, FILE lines kept with their message", () => {
    const dir = fixture()
    drain(dir, HERMES)
    send(dir, "un\ndeux", "Hermes (Salt)", "CHAT")
    event(dir, { kind: "CHAT", board: "x.html", text: "x".repeat(20) + " " + "mot ".repeat(120), sent: new Date().toISOString(), to: "all", files: ["/tmp/a.png"], skill: "ExampleSkill" })
    const blocks = watcherBlocks(drain(dir, HERMES))
    expect(blocks.map((b) => b.header.replace(/\d\d:\d\d:\d\d/, "T"))).toEqual(['CHAT T x.html 2 lines to="Hermes (Salt)"', "CHAT T x.html 1 lines skill=ExampleSkill to=all"])
    expect(blocks[0]!.lines).toEqual(["MORE un", "MORE deux"])
    expect(blocks[1]!.lines.at(-1)).toBe("FILE /tmp/a.png")
    expect(blocks[1]!.lines.some((l) => l.startsWith("MORE ↪"))).toBe(true)
  })

  test("a Send for several agents (pins on steps held by different agents) reaches each of them and nobody else", () => {
    expect(recipients(["the agent", "Hermes (Salt)", "demo"])).toEqual(["the agent", "Hermes (Salt)"])
    expect(recipients(["the agent", "all"])).toBe("all")
    expect(recipients(["the agent"])).toBe("the agent")
    expect(toField(["the agent", "Hermes (Salt)"])).toBe(' to=the agent,"Hermes (Salt)"')
    const dir = fixture(), OTHER = { id: "other-x", boards: ["x.html"], label: "Other" }
    drain(dir, SOUSHAI); drain(dir, HERMES); drain(dir, OTHER)
    event(dir, { kind: "SEND", board: "x.html", text: "- 1. [p1 · to Hermes (Salt)] On **S1**: a\n- 2. [p2 · to the agent] On **U3**: b", sent: new Date().toISOString(), to: recipients(["Hermes (Salt)", "the agent"]) })
    for (const t of [SOUSHAI, HERMES]) expect(watcherBlocks(drain(dir, t)).map((b) => b.to)).toEqual(["Hermes (Salt) + the agent"])
    expect(drain(dir, OTHER)).toEqual([])
  })

  test("a message for one agent moves only that agent's receipt: it never marks an all-send as taken for another agent's new tail", () => {
    const dir = fixture()
    const t = (n: number) => new Date(Date.UTC(2026, 11, 1, 1, n)).toISOString()
    drain(dir, SOUSHAI)
    // a send for all, then a chat for the agent alone whose time is later; the all-send is written after it (two posts racing)
    event(dir, { kind: "CHAT", board: "x.html", text: "pour the agent", sent: t(2), to: "the agent" })
    expect(more(drain(dir, SOUSHAI))).toEqual(["pour the agent"])
    expect(receivedAt(dir, "x.html")).toBe("")
    expect(receivedAt(dir, "x.html", "the agent")).toBe(t(2))
    event(dir, { kind: "SEND", board: "x.html", text: "à tous", sent: t(1), to: "all" })
    // Hermes's new tail still gets the all-send: before, the agent's private chat had moved the board's receipt to t(2)
    expect(more(drain(dir, HERMES))).toEqual(["à tous"])
    // a message addressed to a tail by its --id moves that id's receipt, and still not the board's
    const dir2 = fixture()
    drain(dir2, HERMES)
    event(dir2, { kind: "CHAT", board: "x.html", text: "par id", sent: t(3), to: "hermes-x" })
    expect(more(drain(dir2, HERMES))).toEqual(["par id"])
    expect(receivedAt(dir2, "x.html")).toBe("")
    expect(receivedAt(dir2, "x.html", "hermes-x")).toBe(t(3))
  })

  test("an ask without --as carries the label of this session's own tail on the board, so the reader's answer goes back to it alone", () => {
    const dir = fixture(), sub = join(dir, "pr"), since = new Date().toISOString()
    mkdirSync(sub)
    writeFileSync(join(sub, "p.html"), BOARD)
    const me = (label: string, session: string, boards: string[] = ["x.html"]) => ({ label, session, cwd: "c", boards, since, beat: "" })
    beat(dir, me("the agent", "sess0a12"), "1")
    beat(dir, me("Hermes (Salt)", "hermes00"), "2")
    expect(askerOf(dir, "x.html", "sess0a12-5678")).toBe("the agent")
    expect(askerOf(dir, "x.html", "hermes00")).toBe("Hermes (Salt)")
    // no session, or a session with no tail here: no label, the ask stays for all
    expect(askerOf(dir, "x.html", "")).toBeUndefined()
    expect(askerOf(dir, "x.html", "zzzzzzzz")).toBeUndefined()
    // a tail bound to another board is not this board's
    expect(askerOf(dir, "y.html", "sess0a12")).toBeUndefined()
    // a folder-wide tail one folder up hears a board in a subfolder
    beat(dir, me("the agent", "folder00", []), "3")
    expect(askerOf(sub, "p.html", "folder00")).toBe("the agent")
    // a session tailing under two labels there is ambiguous: for all
    beat(dir, me("Other", "sess0a12"), "4")
    expect(askerOf(dir, "x.html", "sess0a12")).toBeUndefined()
    // a stale beat is not a tail
    expect(askerOf(dir, "x.html", "hermes00", Date.now() + STALE_MS + 1000)).toBeUndefined()
  })

  test("the ask command without --as: from a session whose tail is the agent, the answer reaches the agent's tail and not Hermes's", () => {
    const dir = fixture(), since = new Date().toISOString()
    beat(dir, { label: "the agent", session: "sess0001", cwd: "c", boards: ["x.html"], since, beat: "" }, "1")
    drain(dir, SOUSHAI); drain(dir, HERMES)
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "ask", join(dir, "x.html"), "--header", "Choix", "--question", "Lequel ?", "--option", "A", "--option", "B"], { env: { ...process.env, CLAUDE_CODE_SESSION_ID: "sess0001-rest" } })
    const said = r.stdout.toString()
    expect(said).toMatch(/^asked (\S+) on x as the agent$/m)
    const id = /^asked (\S+)/.exec(said)![1]!
    expect(answerOn(dir, "x.html", { id, picks: ["B"] }).ok).toBe(true)
    expect(drain(dir, HERMES)).toEqual([])
    const s = drain(dir, SOUSHAI)
    expect(s[0]).toMatch(new RegExp(`^ANSWER \\d\\d:\\d\\d:\\d\\d x\\.html ${id} 1 lines to=the agent$`))
  })

  test("a question asked under a label: the card names the agent, and the reader's answer goes to that agent alone, to= on the header", () => {
    const dir = fixture()
    const secret = process.env.NICEBOARD_DRAWER_SECRET_FILE!
    expect(secret).toBeTruthy()
    drain(dir, SOUSHAI); drain(dir, HERMES)
    const ask = askOn(dir, "x.html", { from: "Hermes (Salt)", header: "Choix", question: "Lequel ?", options: [{ label: "A" }, { label: "B" }] })
    const r = answerOn(dir, "x.html", { id: ask.id, picks: ["A"] })
    expect(r.ok).toBe(true)
    expect(drain(dir, SOUSHAI)).toEqual([])
    const h = drain(dir, HERMES)
    expect(h[0]).toMatch(new RegExp(`^ANSWER \\d\\d:\\d\\d:\\d\\d x\\.html ${ask.id} 1 lines to="Hermes \\(Salt\\)"$`))
    expect(h[1]).toBe("MORE picked: A")
  })
})

describe("multi-agent Live over the real server", () => {
  test("the page's send carries to=, each tail hears only its own, the receipt is per recipient, and say --as signs the reply", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      drain(dir, SOUSHAI); drain(dir, HERMES)
      const toHermes = await (await fetch(`${base}/live/send?kind=chat&f=x.html&to=${encodeURIComponent("Hermes (Salt)")}`, { method: "POST", body: "Hermes, regarde la carte 3" })).json()
      expect(toHermes.to).toBe("Hermes (Salt)")
      await fetch(`${base}/live/send?f=x.html&to=all`, { method: "POST", body: "## réponses\n\n- tout le monde" })
      // the same words to another recipient are another send, never dropped as a repeat
      await fetch(`${base}/live/send?kind=chat&f=x.html&to=the agent`, { method: "POST", body: "Hermes, regarde la carte 3" })
      // nobody drained yet: the receipt for Hermes is empty
      expect((await (await fetch(`${base}/live/received?f=x.html&to=${encodeURIComponent("Hermes (Salt)")}`)).json()).at).toBe("")
      const s1 = watcherBlocks(drain(dir, SOUSHAI)), h1 = watcherBlocks(drain(dir, HERMES))
      expect(h1.map((b) => [b.header.split(" ")[0], b.to])).toEqual([["CHAT", "Hermes (Salt)"], ["SEND", "all"]])
      expect(s1.map((b) => [b.header.split(" ")[0], b.to])).toEqual([["SEND", "all"], ["CHAT", "the agent"]])
      expect((await (await fetch(`${base}/live/received?f=x.html&to=${encodeURIComponent("Hermes (Salt)")}`)).json()).at >= toHermes.at).toBe(true)
      // the conversation shows the reader's message with its recipient
      const conv0 = await (await fetch(`${base}/live/replies?f=x.html`)).json()
      expect(conv0.filter((m: any) => m.kind === "chat").map((m: any) => m.to)).toEqual(["Hermes (Salt)", "the agent"])

      const say = Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "say", join(dir, "x.html"), "Vu, je", "regarde", "--as", "Hermes (Salt)", "--to", "the agent"])
      expect(say.exitCode).toBe(0)
      expect(say.stdout.toString()).toContain("as Hermes (Salt) to the agent")
      Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "say", join(dir, "x.html"), "Et moi aussi"])
      const conv = (await (await fetch(`${base}/live/replies?f=x.html`)).json()).filter((m: any) => m.who !== "you")
      expect(conv.map((m: any) => [m.who, m.re ?? null, m.text])).toEqual([["Hermes (Salt)", "the agent", "Vu, je regarde"], ["the agent", null, "Et moi aussi"]])
    } finally {
      s.stop(true)
    }
  })
})

describe("multi-agent Live: the page", () => {
  const since = new Date().toISOString()
  const two = [{ label: "the agent", session: "a", cwd: "c", since, beat: since }, { label: "Hermes (Salt)", session: "b", cwd: "c", since, beat: since }]
  // the pick is kept under the board's own key (its BRAINSTORM_KEY + ":v1:to"), never under one key for the whole origin
  const TO_KEY = "brainstorm:x.html:v1:to"
  async function page(o: { listeners: unknown[]; stored?: string; conv?: unknown[]; answers?: string; keep?: string | null; store?: Record<string, string>; board?: string; en?: boolean; hint?: string; onSend?: (u: string, body: string) => void }) {
    const name = o.board ?? "x.html"
    let html = o.en ? BOARD.replace('lang="fr"', 'lang="en"').replace('data-lang="fr"', 'data-lang="en"') : BOARD
    if (o.hint) html = html.replace("</body>", `<script>window.BRAINSTORM_CHAT_HINT=${JSON.stringify(o.hint)}</script></body>`)
    const out = inject(html.replace('"brainstorm:x.html"', JSON.stringify(`brainstorm:${name}`)), `/d/${name}`, "123")
    const script = out.slice(out.lastIndexOf("<script>(function(){var D=") + 8, out.lastIndexOf("</script>"))
    const w = new Window({ url: "http://127.0.0.1/x.html" }) as any
    w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
    for (const [k, v] of Object.entries(o.store ?? {})) w.localStorage.setItem(k, v)
    if (o.stored) w.localStorage.setItem(TO_KEY, o.stored)
    if (o.keep) w.localStorage.setItem("niceboard:live:seen", o.keep)
    // the board's export, as a template's runtime provides it
    if (o.answers) { const t = o.answers; w.brainstormAnswers = () => t }
    const calls: string[] = []
    const timers: (() => void)[] = []
    const fetch = (u: string, init?: { body?: string }) => {
      calls.push(u)
      if (u.startsWith("/live/send?f=") && o.onSend) o.onSend(u, String(init?.body ?? ""))
      const body = u.startsWith("/live/listeners") ? { listeners: o.listeners, staleMs: STALE_MS } : u.startsWith("/live/replies") ? (o.conv ?? []) : u.startsWith("/live/send") ? { at: new Date().toISOString() } : { at: "" }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body), text: () => Promise.resolve("123") })
    }
    const G = ["window", "document", "location", "localStorage", "fetch", "setInterval"]
    new Function(...G, script)(w, w.document, w.location, w.localStorage, fetch, (f: () => void) => (timers.push(f), 0))
    const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await Bun.sleep(0) }
    await settle()
    return { w, d: w.document, calls, settle, timers }
  }

  test("the chat box names who it goes to: the agent picked in « To », every listening agent for Tous, the agent when it is the only one", async () => {
    const box = (p: { d: any }) => String(p.d.querySelector("#liveChat textarea").getAttribute("placeholder"))
    const pick = async (p: any, v: string) => { const s = p.d.querySelector("#liveToRow select"); s.value = v; s.dispatchEvent(new p.w.Event("change")); await p.settle() }
    const p = await page({ listeners: two })
    expect(box(p)).toStartWith("Commentaires généraux pour tous les agents qui écoutent · Entrée envoie")
    await pick(p, "Hermes (Salt)")
    expect(box(p)).toStartWith("Commentaires généraux pour Hermes (Salt) · Entrée envoie")
    await pick(p, "the agent")
    expect(box(p)).toStartWith("Commentaires généraux pour the agent · ")
    // an agent picked earlier that stopped listening is still the one named: what is sent waits for its next tail
    const away = await page({ listeners: [two[0]], stored: "Hermes (Salt)" })
    expect(box(away)).toStartWith("Commentaires généraux pour Hermes (Salt) · ")
    // one listener and Tous: the box keeps its own words, unchanged since before multi-agent Live
    const one = await page({ listeners: [two[0]] })
    expect(box(one)).toStartWith("Commentaires généraux pour the agent · ")
    // an English board says it in English
    // a board that asks for its own hint (an old board-reply) keeps it whoever « To » names
    const hinted = await page({ listeners: two, stored: "Hermes (Salt)", hint: "Your reply to the plan" })
    expect(box(hinted)).toStartWith("Your reply to the plan · ")
    const en = await page({ listeners: two, stored: "Hermes (Salt)", en: true })
    expect(box(en)).toStartWith("General comments for Hermes (Salt) · Enter sends")
    await pick(en, "all")
    expect(box(en)).toStartWith("General comments for every listening agent · Enter sends")
  })

  test("the « À / Tous » choice shows only when there is a choice: hidden with zero or one listener, shown at two, hidden again when one leaves (demo#1091)", async () => {
    const row = (p: { d: any }) => p.d.querySelector("#liveToRow")
    const lab = (p: { d: any }) => p.d.querySelector("#liveToRow .liveTo")
    const none = await page({ listeners: [] })
    expect(row(none).hidden).toBe(true)
    expect(lab(none).hidden).toBe(true)
    const one = await page({ listeners: [two[0]] })
    expect(row(one).hidden).toBe(true)
    expect(lab(one).hidden).toBe(true)
    expect(one.d.querySelector(".bar .liveTo").hidden).toBe(true)
    // a message sent while it is hidden still goes to the one listener, addressed to all as before
    const ta = one.d.querySelector("#liveChat textarea")
    ta.value = "bonjour"
    one.d.getElementById("liveChat").onsubmit({ preventDefault() {} })
    await one.settle()
    expect(one.calls.find((u: string) => u.startsWith("/live/send?kind=chat"))).toContain("&to=all")
    // a second agent starts listening: the next poll shows the choice in the drawer and the bar
    const listeners: unknown[] = [two[0]]
    const live = await page({ listeners })
    expect(row(live).hidden).toBe(true)
    listeners.push(two[1])
    for (const t of live.timers) t()
    await live.settle()
    expect(row(live).hidden).toBe(false)
    expect(lab(live).hidden).toBe(false)
    expect(live.d.querySelector(".bar .liveTo").hidden).toBe(false)
    // it leaves: the choice hides again
    listeners.pop()
    for (const t of live.timers) t()
    await live.settle()
    expect(row(live).hidden).toBe(true)
    expect(lab(live).hidden).toBe(true)
    // a pick of an agent that stopped listening keeps the row, so the note saying so stays visible
    const away = await page({ listeners: [two[0]], stored: "Hermes (Salt)" })
    expect(row(away).hidden).toBe(false)
    expect(lab(away).hidden).toBe(false)
  })

  test("the drawer and the bar offer each listener by its label plus Tous; the pick is kept in localStorage and every send carries it", async () => {
    const p = await page({ listeners: two })
    const sels = [...p.d.querySelectorAll(".liveTo select")] as any[]
    expect(sels.length).toBe(2)
    expect(p.d.querySelector("#liveToRow .liveTo")).not.toBeNull()
    expect([...sels[0].options].map((o: any) => [o.value, o.textContent])).toEqual([["all", "Tous (2)"], ["the agent", "the agent"], ["Hermes (Salt)", "Hermes (Salt)"]])
    // with two listeners the bar shows its choice too
    expect(p.d.querySelector(".bar .liveTo").hidden).toBe(false)
    expect(p.d.querySelector("#liveSend .l").textContent).toBe("Envoyer à tous")
    sels[0].value = "Hermes (Salt)"
    sels[0].dispatchEvent(new p.w.Event("change"))
    expect(p.w.localStorage.getItem(TO_KEY)).toBe("Hermes (Salt)")
    expect(p.w.localStorage.getItem("niceboard:live:to")).toBeNull()
    expect(sels[1].value).toBe("Hermes (Salt)")
    expect(p.d.querySelector("#liveSend .l").textContent).toBe("Envoyer à Hermes (Salt)")
    // the drawer's chat sends to the pick
    const ta = p.d.querySelector("#liveChat textarea")
    ta.value = "Hermes, regarde"
    p.d.getElementById("liveChat").onsubmit({ preventDefault() {} })
    await p.settle()
    expect(p.calls.find((u) => u.startsWith("/live/send?kind=chat"))).toContain("&to=Hermes%20(Salt)")
  })

  test("the last pick comes back on load; a pick that is not listening is said plainly, and an old page with one listener keeps its Send to the agent", async () => {
    const away = await page({ listeners: [two[0]], stored: "Hermes (Salt)" })
    const sel = away.d.querySelector("#liveToRow select")
    expect(sel.value).toBe("Hermes (Salt)")
    expect([...sel.options].map((o: any) => o.textContent)).toContain("Hermes (Salt) (n'écoute pas)")
    const note = away.d.querySelector("#liveToRow .note")
    expect(note.hidden).toBe(false)
    expect(note.textContent).toContain("Hermes (Salt) n'écoute pas ce board")
    const one = await page({ listeners: [two[0]] })
    expect(one.d.querySelector(".bar .liveTo").hidden).toBe(true)
    expect(one.d.querySelector("#liveSend .l").textContent).toBe("Envoyer à the agent")
    expect(one.d.querySelector("#liveToRow .note").hidden).toBe(true)
  })

  test("the pick is kept per board: Hermes picked on one board does not carry over to another board on the same origin, and each board keeps its own across reloads", async () => {
    const x = await page({ listeners: two })
    const sel = x.d.querySelector("#liveToRow select")
    sel.value = "Hermes (Salt)"
    sel.dispatchEvent(new x.w.Event("change"))
    const store: Record<string, string> = {}
    for (let i = 0; i < x.w.localStorage.length; i++) { const k = x.w.localStorage.key(i); store[k] = x.w.localStorage.getItem(k) }
    // another board, same origin, same storage: only the agent listens there, and it sends to Tous, not to Hermes
    const y = await page({ listeners: [two[0]], board: "y.html", store })
    expect(y.d.querySelector("#liveToRow select").value).toBe("all")
    expect(y.d.querySelector("#liveToRow .note").hidden).toBe(true)
    expect(y.d.querySelector("#liveSend .l").textContent).toBe("Envoyer à the agent")
    // the first board, reloaded with that storage, still has Hermes
    const again = await page({ listeners: two, store })
    expect(again.d.querySelector("#liveToRow select").value).toBe("Hermes (Salt)")
  })

  test("Send splits by recipient: a pinned comment tagged for an agent leaves in that agent's send alone, the rest goes to the page's pick", async () => {
    const PINS = "### Comments I pinned on the board"
    const cases: [string, [string, string][]][] = [
      // only a pin for Hermes: one send, to Hermes
      [`## My answers: t\n\n${PINS}\n- 1. [p1 · to Hermes (Salt)] On **S1**: a`, [["Hermes (Salt)", `## My answers: t\n\n${PINS}\n- 1. [p1 · to Hermes (Salt)] On **S1**: a`]]],
      // a card answer and a pin for Hermes: the card to the page's pick, the pin (with its second line) to Hermes
      [`## My answers: t\n\n- **1. Qui ?** the agent\n\n${PINS}\n- 1. [p1 · to Hermes (Salt)] On **S1**: a\n  suite`, [["the agent", "## My answers: t\n\n- **1. Qui ?** the agent\n"], ["Hermes (Salt)", `## My answers: t\n\n${PINS}\n- 1. [p1 · to Hermes (Salt)] On **S1**: a\n  suite`]]],
      // pins for both agents and one untagged: each agent gets its own, the untagged one goes to the page's pick
      [`## My answers: t\n\n${PINS}\n- 1. [p1 · to Hermes (Salt)] On **S1**: a\n- 2. [p2 · to the agent] On **K1**: b\n- 3. [p3] On **U3**: c`, [["Hermes (Salt)", `## My answers: t\n\n${PINS}\n- 1. [p1 · to Hermes (Salt)] On **S1**: a`], ["the agent", `## My answers: t\n\n${PINS}\n- 2. [p2 · to the agent] On **K1**: b\n- 3. [p3] On **U3**: c`]]],
    ]
    for (const [text, want] of cases) {
      const bodies: [string, string][] = []
      const p = await page({ listeners: two, stored: "the agent", answers: text, onSend: (u, body) => bodies.push([new URL(u, "http://x").searchParams.get("to")!, body]) })
      p.d.getElementById("liveSend").click()
      await p.settle()
      expect(bodies.sort()).toEqual([...want].sort())
    }
  })

  test("a comment box defaults to the agent that holds the part, by its data-owner, matched to a listener's label", async () => {
    const p = await page({ listeners: two })
    const L = p.w.NB.liveTo
    expect(L.forOwner("Hermes (Salt)")).toBe("Hermes (Salt)")
    expect(L.forOwner("Hermes (sous-agent)")).toBe("Hermes (Salt)")
    expect(L.forOwner("me")).toBe("the agent")
    expect(L.forOwner("the user")).toBe(null)
    expect(L.forOwner("Quelqu'un")).toBe(null)
    // an agent seen once on this page stays the default for its steps after its tail stopped, and is offered as not listening
    const later = await page({ listeners: [two[0]], keep: p.w.localStorage.getItem("niceboard:live:seen") })
    expect(later.w.NB.liveTo.forOwner("Hermes (Salt)")).toBe("Hermes (Salt)")
    const sel = later.d.createElement("select")
    later.w.NB.liveTo.fill(sel, "Hermes (Salt)")
    expect(sel.value).toBe("Hermes (Salt)")
    expect([...sel.options].map((o: any) => o.textContent)).toEqual(["Tous", "the agent", "Hermes (Salt) (n'écoute pas)"])
  })

  test("each reply is signed with the agent that wrote it, names who it answers, and the reader's message names who it went to", async () => {
    const at = (n: number) => new Date(Date.UTC(2026, 10, 30, 23, n)).toISOString()
    const p = await page({ listeners: two, conv: [
      { at: at(1), time: "23:01", who: "you", kind: "chat", text: "à Hermes", to: "Hermes (Salt)" },
      { at: at(2), time: "23:02", who: "Hermes (Salt)", from: "Hermes (Salt)", re: "the agent", text: "Vu" },
      { at: at(3), time: "23:03", who: "the agent", text: "Bien" },
    ] })
    const heads = [...p.d.querySelectorAll("#liveMsgs .m small")].map((s: any) => s.textContent.replace(/^(Répondre…|Reply…)/, "").replace(/^[^A-Za-z]*/, ""))
    expect(heads.some((h) => h.endsWith("you \u2192 Hermes (Salt) · 23:01"))).toBe(true)
    expect(heads.some((h) => h.endsWith("Hermes (Salt) \u2192 the agent · 23:02"))).toBe(true)
    expect(heads.some((h) => h.endsWith("the agent · 23:03"))).toBe(true)
  })
})
