// NB.dictate (demo#716): the microphone beside a text box. This file tests the module alone, on a manual clock and a fake
// MediaRecorder; Live.transcribe.test.ts tests the route and the served drawer.
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Window } from "happy-dom"

const SRC = readFileSync(join(import.meta.dir, "dictate.js"), "utf8")
const PAGE = readFileSync(join(import.meta.dir, "page.js"), "utf8")
const THREADS = readFileSync(join(import.meta.dir, "threads.js"), "utf8")
const real = globalThis.fetch

/** a clock the test turns by hand */
function clock() {
  let t = 0, id = 0
  const timers = new Map<number, { at: number; fn: () => void; every?: number }>()
  return {
    now: () => t,
    setTimeout: (fn: () => void, ms: number) => { timers.set(++id, { at: t + ms, fn }); return id },
    clearTimeout: (i: number) => { timers.delete(i) },
    setInterval: (fn: () => void, ms: number) => { timers.set(++id, { at: t + ms, fn, every: ms }); return id },
    clearInterval: (i: number) => { timers.delete(i) },
    async advance(ms: number) {
      const end = t + ms
      for (;;) {
        const next = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) break
        const [i, x] = next
        t = x.at
        if (x.every) x.at += x.every; else timers.delete(i)
        x.fn()
        await Promise.resolve()
      }
      t = end
      await new Promise((r) => setTimeout(r, 0))
    },
  }
}

class Rec {
  static made: Rec[] = []
  state = "inactive"; mimeType = "audio/webm;codecs=opus"
  ondataavailable: any = null; onstop: any = null
  constructor(public stream: unknown, public opts: any) { Rec.made.push(this) }
  static isTypeSupported(t: string) { return /webm/.test(t) }
  start() { this.state = "recording" }
  stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob([new Uint8Array(100)]) }); this.onstop?.() }
}

let posts: { url: string; type: string }[] = []
let answer: any = { ok: true, text: "bonjour" }
let probeAnswer: any = { ok: true, model: "small", models: ["small"], max: 120, langs: ["fr", "en"] }
let denied = false
let gate: Promise<void> | null = null
beforeEach(() => {
  Rec.made = []; posts = []; gate = null; answer = { ok: true, text: "bonjour" }; denied = false
  probeAnswer = { ok: true, model: "small", models: ["small"], max: 120, langs: ["fr", "en"] }
  globalThis.fetch = (async (u: any, init?: any) => {
    const url = String(u)
    if (init?.method === "POST") { posts.push({ url, type: init.headers?.["content-type"] }); return Response.json(answer) }
    return Response.json(probeAnswer)
  }) as any
})
afterEach(() => { globalThis.fetch = real })

async function page(o: { lang?: string; ta?: string; html?: string } = {}) {
  const w = new Window({ url: "http://127.0.0.1:4390/x.html" }) as any
  w.document.write(o.html ?? '<body><div id="host"><textarea id="ta"></textarea></div></body>')
  if (o.lang) w.document.documentElement.lang = o.lang
  w.MediaRecorder = Rec
  Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => denied ? Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })) : (gate ?? Promise.resolve()).then(() => ({ getTracks: () => [{ stop() {} }] })) } })
  new Function("window", "document", SRC)(w, w.document)
  const c = clock()
  w.NB.dictate.config({ file: "x.html", key: "brainstorm:x.html:v1" })
  const ta = w.document.getElementById("ta")
  const d = ta ? w.NB.dictate.mount(ta, { clock: c }) : null
  await c.advance(5)
  const bar = w.document.querySelector(".nb-dict"), mic = bar?.querySelector(".nb-dict-mic")
  return { w, c, ta, d, bar, mic }
}
/** the language the switch shows as chosen: the one segment marked on */
function spoken(el: any) { const on = (el.matches?.(".nb-dict-lang") ? el : el.querySelector(".nb-dict-lang")).querySelectorAll(".nb-dict-v.on"); expect(on).toHaveLength(1); return on[0].textContent }

describe("the controls' look", () => {
  test("the language switch shows both values, FR and EN, with the spoken one marked, and stays one button", async () => {
    const { bar } = await page({ lang: "fr" })
    const lb = bar.querySelector(".nb-dict-lang")
    expect(lb.tagName).toBe("BUTTON")
    expect([...lb.querySelectorAll(".nb-dict-v")].map((s: any) => s.textContent)).toEqual(["FR", "EN"])
    expect(spoken(bar)).toBe("FR")
    expect(lb.getAttribute("aria-label")).toMatch(/FR/)
    lb.click()
    expect(spoken(bar)).toBe("EN")
    expect(lb.getAttribute("aria-label")).toMatch(/EN/)
  })

  test("every colour comes from the board's theme tokens: no literal colour outside a var() fallback or a shadow", async () => {
    const { w } = await page()
    const css = w.document.getElementById("nb-dict-css").textContent as string
    const bare = css.replace(/var\(--[\w-]+,[^)]*\)/g, "var()").replace(/box-shadow:[^;}]*/g, "")
    expect(bare.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? []).toEqual([])
  })

  test("the mic and the switch look like buttons: a border, a hover and a visible focus, in the composer and in Threads alike", async () => {
    const { w } = await page()
    const css = w.document.getElementById("nb-dict-css").textContent as string
    for (const sel of [".nb-dict-mic", ".nb-dict-lang"]) {
      expect(css).toMatch(new RegExp("\\" + sel + "[^{]*\\{[^}]*border:1px solid var\\(--line"))
    }
    expect(css).toMatch(/\.nb-dict button:hover/)
    expect(css).toMatch(/\.nb-dict button:focus-visible\{outline:2px solid var\(--accent/)
  })

  test("in the composer's column, Send fills what the controls leave, so the column has no empty space", async () => {
    const { w } = await page({ html: '<body><form id="f"><textarea id="ta"></textarea><button type="submit" id="send">Send</button></form></body>' })
    const css = w.document.getElementById("nb-dict-css").textContent as string
    // the drawer's own #liveChat .btn rule sets flex:none and align-self:flex-end: the column's rule has to outrank it
    expect(css).toMatch(/#liveChat \.nb-dict-col>\[type=submit\][^{]*\{[^}]*flex:1 1 auto[^}]*align-self:stretch/)
  })
})

/** a key as the browser sends it: the default action (a typed space) is done by the test when nothing prevented it */
function key(w: any, ta: any, type: "keydown" | "keyup", init: Record<string, unknown>, typed = true) {
  const e = new w.KeyboardEvent(type, { bubbles: true, cancelable: true, ...init })
  ta.dispatchEvent(e)
  if (type === "keydown" && !e.defaultPrevented && typed && init.key === " " && !init.ctrlKey && !init.metaKey && !init.altKey && !init.shiftKey) {
    const s = ta.selectionStart, v = ta.value
    ta.value = v.slice(0, s) + " " + v.slice(ta.selectionEnd); ta.setSelectionRange(s + 1, s + 1)
    ta.dispatchEvent(new w.Event("input", { bubbles: true }))
  }
  return e
}
const SPACE = { key: " ", code: "Space" }

describe("the limits", () => {
  test("120 s at most, amber in the last 15 s", async () => {
    const { w } = await page()
    expect(w.NB.dictate.LIMITS).toEqual({ max: 120, warn: 15 })
  })
})

describe("the button", () => {
  test("a press starts, shows a running timer, a second press stops and transcribes; the states are visible", async () => {
    const { c, mic, bar, ta } = await page()
    ta.value = "ok "
    ta.setSelectionRange(3, 3)
    mic.click(); await c.advance(10)
    expect(bar.getAttribute("data-state")).toBe("recording")
    expect(mic.getAttribute("aria-pressed")).toBe("true")
    await c.advance(7000)
    expect(mic.textContent).toContain("0:07")
    mic.click()
    expect(bar.getAttribute("data-state")).toBe("transcribing")
    expect(mic.getAttribute("aria-busy")).toBe("true")
    await c.advance(10)
    expect(bar.getAttribute("data-state")).toBe("idle")
    expect(ta.value).toBe("ok bonjour")
    expect(posts).toHaveLength(1)
    expect(posts[0]!.type).toBe("audio/webm;codecs=opus")
  })

  test("at 120 s it stops by itself and transcribes; the timer is amber for the last 15 s only", async () => {
    const { c, mic, bar } = await page()
    mic.click(); await c.advance(10)
    await c.advance(104_000)
    expect(bar.classList.contains("warn")).toBe(false)
    await c.advance(1500)
    expect(bar.classList.contains("warn")).toBe(true)
    expect(Rec.made[0]!.state).toBe("recording")
    await c.advance(15_000)
    expect(Rec.made[0]!.state).toBe("inactive")
    expect(posts).toHaveLength(1)
    expect(bar.classList.contains("warn")).toBe(false)
  })

  test("an empty answer says nothing was heard and types nothing; a failure says why, and where the clip is kept", async () => {
    const { c, mic, ta, bar } = await page()
    answer = { ok: true, text: "" }
    mic.click(); await c.advance(10); mic.click(); await c.advance(10)
    const msg = bar.querySelector(".nb-dict-msg")
    expect(msg.hidden).toBe(false)
    expect(msg.textContent).toMatch(/Nothing was heard/)
    expect(ta.value).toBe("")
    answer = { ok: false, error: "the speech engine failed: boom", kept: "attachments/x-dictation-2026-11-23-1700.webm" }
    mic.click(); await c.advance(10); mic.click(); await c.advance(10)
    expect(msg.textContent).toContain("boom")
    expect(msg.textContent).toContain("attachments/x-dictation-2026-11-23-1700.webm")
    expect(ta.value).toBe("")
  })

  test("a French page says it in French, and a refused microphone is a message, not a dialog", async () => {
    denied = true
    const { c, mic, bar, w } = await page({ lang: "fr" })
    let dialogs = 0
    w.alert = w.confirm = w.prompt = () => { dialogs++ }
    mic.click(); await c.advance(10)
    expect(bar.querySelector(".nb-dict-msg").textContent).toMatch(/Micro refusé/)
    expect(spoken(bar)).toBe("FR")
    expect(dialogs).toBe(0)
    expect(Rec.made).toHaveLength(0)
  })

  test("the language switch changes what is asked for and is remembered for the board", async () => {
    const { c, mic, bar, w } = await page({ lang: "fr" })
    const lb = bar.querySelector(".nb-dict-lang")
    expect(spoken(bar)).toBe("FR")
    lb.click()
    expect(spoken(bar)).toBe("EN")
    expect(w.localStorage.getItem("brainstorm:x.html:v1:dictlang")).toBe("en")
    mic.click(); await c.advance(10); mic.click(); await c.advance(10)
    expect(posts[0]!.url).toContain("lang=en")
    expect(posts[0]!.url).toContain("model=small")
  })

  test("without a probe answer, or with a missing engine, the microphone is disabled with the reason, and no key records", async () => {
    probeAnswer = { ok: false, reason: "the speech model \"small\" is not in the Hugging Face cache", models: [] }
    const { c, mic, ta, w } = await page()
    expect(mic.disabled).toBe(true)
    expect(mic.title).toContain("Hugging Face cache")
    key(w, ta, "keydown", { ...SPACE, ctrlKey: true, shiftKey: true })
    await c.advance(10)
    expect(Rec.made).toHaveLength(0)
    // a space still types: the module takes nothing over while it cannot record
    key(w, ta, "keydown", SPACE); await c.advance(1000)
    expect(ta.value).toBe(" ")
  })

  test("a server that does not answer disables it too, and says so", async () => {
    globalThis.fetch = (async () => { throw new Error("down") }) as any
    const { mic, bar } = await page()
    expect(mic.disabled).toBe(true)
    expect(bar.querySelector(".nb-dict-msg").textContent).toMatch(/not answering/)
  })

  test("the speech model is a menu on the microphone, only when more than one model is cached, remembered per board; there is no select in the composer", async () => {
    probeAnswer = { ok: true, model: "small", models: ["small", "medium"], max: 120, langs: ["fr", "en"] }
    const { bar, c, mic, w } = await page()
    expect(bar.querySelector("select")).toBeNull()
    expect(mic.title).toContain("speech model")
    const menu = bar.querySelector(".nb-dict-menu")
    expect(menu.hidden).toBe(true)
    mic.dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
    expect(menu.hidden).toBe(false)
    expect([...menu.querySelectorAll("[data-m]")].map((b: any) => b.textContent)).toEqual(["small", "medium"])
    menu.querySelector('[data-m="medium"]').click()
    await c.advance(10)
    expect(menu.hidden).toBe(true)
    expect(w.localStorage.getItem("brainstorm:x.html:v1:dictmodel")).toBe("medium")
    mic.click(); await c.advance(10); mic.click(); await c.advance(10)
    expect(posts[0]!.url).toContain("model=medium")
  })

  // ElevenLabs Scribe as an opt-in engine: local stays the default, Scribe is an explicit pick in the setting
  test("the engine is local by default: the probe and every clip ask for local, and nothing says the clip leaves", async () => {
    probeAnswer = { ok: true, engine: "local", engines: { local: { ok: true }, scribe: { ok: true } }, model: "small", models: ["small"], max: 120, langs: ["fr", "en"] }
    const urls: string[] = []
    const inner = globalThis.fetch
    globalThis.fetch = (async (u: any, init?: any) => { urls.push(String(u)); return inner(u, init) }) as any
    const { c, mic, bar, w } = await page()
    expect(urls[0]).toContain("engine=local")
    expect(bar.getAttribute("data-engine")).toBe("local")
    expect(bar.querySelector(".nb-dict-cloud").hidden).toBe(true)
    expect(mic.title).not.toMatch(/leaves this machine/)
    mic.click(); await c.advance(10); mic.click(); await c.advance(10)
    expect(posts[0]!.url).toContain("engine=local")
    expect(w.localStorage.getItem("brainstorm:x.html:v1:dictengine")).toBeNull()
  })

  test("Scribe is picked in the right-click menu, said plainly to leave the machine, remembered per board, and sent with each clip", async () => {
    probeAnswer = { ok: true, engine: "local", engines: { local: { ok: true }, scribe: { ok: true } }, model: "small", models: ["small"], max: 120, langs: ["fr", "en"] }
    const { c, mic, bar, w } = await page()
    expect(mic.title).toContain("speech model")
    mic.dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
    const menu = bar.querySelector(".nb-dict-menu")
    expect(menu.hidden).toBe(false)
    const items = [...menu.querySelectorAll("[data-e]")] as any[]
    expect(items.map((b) => b.getAttribute("data-e"))).toEqual(["local", "scribe"])
    expect(items[0].getAttribute("aria-checked")).toBe("true")
    expect(items[1].textContent).toMatch(/leaves this machine/)
    menu.querySelector('[data-e="scribe"]').click()
    await c.advance(10)
    expect(w.localStorage.getItem("brainstorm:x.html:v1:dictengine")).toBe("scribe")
    expect(bar.querySelector(".nb-dict-msg").textContent).toMatch(/leaves this machine/)
    expect(bar.getAttribute("data-engine")).toBe("scribe")
    const cloud = bar.querySelector(".nb-dict-cloud")
    expect(cloud.hidden).toBe(false)
    expect(cloud.title).toMatch(/leaves this machine/)
    expect(mic.title).toMatch(/Scribe: the clip leaves this machine/)
    mic.click(); await c.advance(10); mic.click(); await c.advance(10)
    expect(posts[0]!.url).toContain("engine=scribe")
  })

  test("a Scribe without a key is shown disabled with the reason, and cannot be picked", async () => {
    probeAnswer = { ok: true, engine: "local", engines: { local: { ok: true }, scribe: { ok: false, reason: "ElevenLabs Scribe needs ELEVENLABS_API_KEY, which is not set" } }, model: "small", models: ["small"], max: 120, langs: ["fr", "en"] }
    const { c, mic, bar, w } = await page()
    mic.dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
    const s = bar.querySelector('[data-e="scribe"]')
    expect(s.disabled).toBe(true)
    expect(s.title).toContain("ELEVENLABS_API_KEY")
    s.click(); await c.advance(10)
    expect(w.localStorage.getItem("brainstorm:x.html:v1:dictengine")).toBeNull()
    expect(bar.getAttribute("data-engine")).toBe("local")
  })

  test("with one model cached, a right-click on the microphone opens nothing", async () => {
    const { bar, mic, w } = await page()
    mic.dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
    expect(bar.querySelector(".nb-dict-menu").hidden).toBe(true)
    expect(mic.title).not.toContain("speech model")
  })
})

// Push-to-talk on a held Space fired while the reader typed, even at 3 s; it is gone, the button and Ctrl+Shift+Space stay
describe("Space is only a space", () => {
  test("a tap types a space, once, and records nothing", async () => {
    const { w, c, ta } = await page()
    ta.value = "ab"; ta.setSelectionRange(2, 2)
    key(w, ta, "keydown", SPACE)
    await c.advance(150)
    key(w, ta, "keyup", SPACE)
    await c.advance(1000)
    expect(ta.value).toBe("ab ")
    expect(Rec.made).toHaveLength(0)
  })

  test("held for 10 s with its auto-repeat, it records nothing and the module prevents none of it", async () => {
    const { w, c, ta, bar } = await page()
    ta.value = "ab"; ta.setSelectionRange(2, 2)
    const first = key(w, ta, "keydown", SPACE)
    expect(first.defaultPrevented).toBe(false)
    for (let i = 0; i < 300; i++) { await c.advance(33); const e = key(w, ta, "keydown", { ...SPACE, repeat: true }, false); expect(e.defaultPrevented).toBe(false) }
    key(w, ta, "keyup", SPACE)
    await c.advance(1000)
    expect(Rec.made).toHaveLength(0)
    expect(posts).toHaveLength(0)
    expect(bar.getAttribute("data-state")).toBe("idle")
    expect(ta.value).toBe("ab ")
  })

  test("shifted, alted, metaed and composing spaces are left alone", async () => {
    const { w, c, ta } = await page()
    for (const init of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) {
      const e = key(w, ta, "keydown", { ...SPACE, ...init }, false)
      expect(e.defaultPrevented).toBe(false)
    }
    await c.advance(5000)
    expect(Rec.made).toHaveLength(0)
  })
})

describe("Ctrl+Shift+Space", () => {
  test("toggles the microphone while the box has the focus: start, then stop", async () => {
    const { w, c, ta, bar } = await page()
    const e = key(w, ta, "keydown", { ...SPACE, ctrlKey: true, shiftKey: true })
    expect(e.defaultPrevented).toBe(true)
    await c.advance(10)
    expect(bar.getAttribute("data-state")).toBe("recording")
    key(w, ta, "keydown", { ...SPACE, ctrlKey: true, shiftKey: true })
    expect(bar.getAttribute("data-state")).toBe("transcribing")
    await c.advance(10)
    expect(posts).toHaveLength(1)
  })

  test("is not heard anywhere else on the page", async () => {
    const { w, c, bar } = await page()
    for (const el of [w.document.body, w.document.querySelector(".nb-dict-lang")]) {
      el.dispatchEvent(new w.KeyboardEvent("keydown", { ...SPACE, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    }
    await c.advance(50)
    expect(Rec.made).toHaveLength(0)
    expect(bar.getAttribute("data-state")).toBe("idle")
  })
})

describe("Threads reply boxes", () => {
  const html = '<body><div class="thr-draft"><textarea class="thr-in" data-md></textarea><div class="thr-acts"></div></div><div class="thr-draft"><textarea class="thr-in" data-md></textarea></div></body>'
  test("scan mounts each reply box once, each with its own microphone, all on one language setting", async () => {
    const { w } = await page({ html })
    w.NB.dictate.scan(w.document)
    w.NB.dictate.scan(w.document)
    const mics = w.document.querySelectorAll(".nb-dict-mic")
    expect(mics).toHaveLength(2)
    const langs = w.document.querySelectorAll(".nb-dict-lang")
    langs[0].click()
    expect(spoken(langs[1])).toBe(spoken(langs[0]))
  })

  test("the controls sit in the box's action row, first, and add no row of their own", async () => {
    const { w } = await page({ html })
    w.NB.dictate.scan(w.document)
    const acts = w.document.querySelector(".thr-acts")
    expect(acts.firstElementChild.classList.contains("nb-dict")).toBe(true)
    expect(w.document.querySelectorAll(".thr-draft")[0].querySelector(":scope > .nb-dict")).toBeNull()
  })

  test("a form with a Send button gets the controls in Send's column, under it", async () => {
    const { w } = await page({ html: '<body><form id="f"><textarea id="ta"></textarea><button type="submit" id="send">Send</button></form></body>' })
    const col = w.document.querySelector("#f > .nb-dict-col")
    expect([...col.children].map((c: any) => c.id || c.className)).toEqual(["send", "nb-dict"])
    expect(w.document.querySelectorAll("#f > .nb-dict")).toHaveLength(0)
  })

  test("a reply box dictates exactly as the drawer's: same keys, same limits, the text at the caret", async () => {
    const { w, c } = await page({ html })
    w.NB.dictate.config({ file: "x.html", key: "brainstorm:x.html:v1" })
    w.NB.dictate.scan(w.document)
    const [a] = w.document.querySelectorAll("textarea.thr-in")
    a.value = "x"; a.setSelectionRange(1, 1)
    key(w, a, "keydown", { ...SPACE, ctrlKey: true, shiftKey: true })
    await c.advance(10)
    expect(Rec.made).toHaveLength(1)
    expect(Rec.made[0]!.opts.audioBitsPerSecond).toBe(32000)
  })
})

describe("a server that was not up yet is not remembered as down", () => {
  test("the probe that failed is asked again by the next box", async () => {
    globalThis.fetch = (async () => { throw new Error("down") }) as any
    const { w, c, mic } = await page({ html: '<body><textarea id="ta"></textarea><textarea id="tb"></textarea></body>' })
    expect(mic.disabled).toBe(true)
    globalThis.fetch = (async () => Response.json(probeAnswer)) as any
    w.NB.dictate.mount(w.document.getElementById("tb"), { clock: c })
    await c.advance(10)
    expect(w.document.querySelectorAll(".nb-dict-mic")[1].disabled).toBe(false)
  })
})

describe("a redraw of a reply box", () => {
  test("stops a recording going into the box it replaces, and releases the microphone: no open microphone into a detached box", async () => {
    const w = new Window({ url: "http://127.0.0.1:4390/x.html" }) as any
    w.document.write('<div id="root"></div>')
    let stopped = 0
    w.MediaRecorder = Rec
    Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() { stopped++ } }] }) } })
    new Function("window", "document", PAGE + "\n" + THREADS + "\n" + SRC)(w, w.document)
    w.NB.dictate.config({ file: "x.html", key: "k" })
    const st: any = { threads: {}, taken: {} }
    const T = w.NB.threads.create({ state: () => st, save: () => {}, answers: {}, actions: [{ intent: "discuss", label: "Discuss", heading: "Discuss" }], send: () => {}, label: (a: string) => a })
    const root = w.document.getElementById("root")
    const wait = () => new Promise((r) => setTimeout(r, 25))
    T.mount(root, "r:P1")
    await wait()
    root.querySelector(".nb-dict-mic").click(); await wait()
    expect(Rec.made).toHaveLength(1)
    expect(Rec.made[0]!.state).toBe("recording")
    // the thread draws again (an entry sent, an edit opened): the old box goes
    T.mount(root, "r:P1")
    await wait()
    expect(Rec.made[0]!.state).toBe("inactive")
    expect(stopped).toBe(1)
    expect(posts).toHaveLength(0)
    expect(root.querySelectorAll(".nb-dict-mic")).toHaveLength(1)
    expect(root.querySelector(".nb-dict").getAttribute("data-state")).toBe("idle")
  })
})

describe("words that arrive after their box was redrawn", () => {
  /** a threads page with the real module and a POST held open until the test lets the answer through */
  async function held() {
    const w = new Window({ url: "http://127.0.0.1:4390/x.html" }) as any
    w.document.write('<div id="root"></div>')
    w.MediaRecorder = Rec
    Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }] }) } })
    new Function("window", "document", PAGE + "\n" + THREADS + "\n" + SRC)(w, w.document)
    w.NB.dictate.config({ file: "x.html", key: "k" })
    const st: any = { threads: {}, taken: {} }
    const T = w.NB.threads.create({ state: () => st, save: () => {}, answers: {}, actions: [{ intent: "discuss", label: "Discuss", heading: "Discuss" }], send: () => {}, label: (a: string) => a })
    const root = w.document.getElementById("root")
    let letIn!: (text: string) => void
    globalThis.fetch = (async (u: any, init?: any) => {
      if (init?.method === "POST") return new Promise((res) => { letIn = (text) => res(Response.json({ ok: true, text })) })
      return Response.json(probeAnswer)
    }) as any
    const wait = () => new Promise((r) => setTimeout(r, 25))
    T.mount(root, "r:P1"); await wait()
    const first = root.querySelector("textarea.thr-in")
    first.value = "my draft"; first.dispatchEvent(new w.Event("input", { bubbles: true }))
    root.querySelector(".nb-dict-mic").click(); await wait()
    root.querySelector(".nb-dict-mic").click(); await wait()
    expect(root.querySelector(".nb-dict").getAttribute("data-state")).toBe("transcribing")
    return { w, st, T, root, first, wait, letIn: (t: string) => letIn(t) }
  }

  test("a redraw while the transcription is in flight: the words land in the new box of the same thread, and the draft keeps them", async () => {
    const h = await held()
    h.T.mount(h.root, "r:P1")
    const fresh = h.root.querySelector("textarea.thr-in")
    expect(fresh).not.toBe(h.first)
    expect(h.root.contains(h.first)).toBe(false)
    h.letIn("the words said")
    await h.wait()
    expect(fresh.value).toBe("my draft the words said")
    expect(h.st.threads["r:P1"].draft).toBe("my draft the words said")
    expect(h.first.value).toBe("my draft")
  })

  test("when the thread's box is gone altogether, the words join the thread's draft, never dropped", async () => {
    const h = await held()
    h.root.innerHTML = ""
    h.letIn("the words said")
    await h.wait()
    expect(h.st.threads["r:P1"].draft).toBe("my draft the words said")
  })

  test("with no thread to keep them (a box that is simply gone), they are kept in localStorage under the board", async () => {
    const w = new Window({ url: "http://127.0.0.1:4390/x.html" }) as any
    w.document.write('<div id="host"><textarea id="ta"></textarea></div>')
    w.MediaRecorder = Rec
    Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }] }) } })
    new Function("window", "document", SRC)(w, w.document)
    w.NB.dictate.config({ file: "x.html", key: "brainstorm:x.html:v1", ephemeral: true })
    let letIn!: (text: string) => void
    globalThis.fetch = (async (u: any, init?: any) => init?.method === "POST" ? new Promise((res) => { letIn = (t) => res(Response.json({ ok: true, text: t })) }) : Response.json(probeAnswer)) as any
    const wait = () => new Promise((r) => setTimeout(r, 25))
    w.NB.dictate.mount(w.document.getElementById("ta")); await wait()
    const mic = w.document.querySelector(".nb-dict-mic")
    mic.click(); await wait(); mic.click(); await wait()
    w.document.getElementById("host").innerHTML = ""
    letIn("lost no more"); await wait()
    expect(w.localStorage.getItem("brainstorm:x.html:v1:dictation:kept")).toBe("lost no more")
  })
})
