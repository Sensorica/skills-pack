// Two defects in the live drawer, both reported on 2026-11-20:
//   - the toast that previews a new the agent reply while the drawer is shut showed the raw markdown (**bold**, "- " bullets, [label](url))
//     where the drawer shows the same message formatted. The toast now draws the reply through the drawer's own renderer (mdm).
//   - the "+" (more reactions) opened its row under the message, and on a message taller than the drawer that row sits below the fold,
//     so the click looked like it did nothing. Opening the row now scrolls the drawer to it.
import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { rmSync } from "node:fs"
import { inject } from "./Live.ts"
import { ERRS_HTML } from "./render/ErrorBanner.ts"
import { runPage } from "./shared/pintest.ts"
import { MD_CLIENT_JS } from "./render/MdClient.ts"
import { Window } from "happy-dom"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
const TEST_SECRET = process.env.NICEBOARD_DRAWER_SECRET_FILE
afterAll(() => { if (TEST_SECRET.includes("niceboard-test-secret-")) rmSync(TEST_SECRET, { force: true }) })

const BOARD = `<!doctype html><html><head><title>t</title></head><body data-lang="en"><nav class="bar"><span id="saved"></span><button class="btn" id="copyAll">copy</button></nav>${ERRS_HTML}
<section id="z1"><p>A note</p></section><script>window.BRAINSTORM_KEY="brainstorm:x.html";</script></body></html>`

const realFetch = globalThis.fetch
const realSetInterval = globalThis.setInterval
afterEach(() => { globalThis.fetch = realFetch; globalThis.setInterval = realSetInterval })
const tick = async (k = 6) => { for (let i = 0; i < k; i++) await new Promise((r) => setTimeout(r, 0)) }

const MD = "Here is a **bold claim**.\n\n- first point\n- second point with [a link](https://example.com/x)\n\nThe end."
const msg = (at: string, text: string) => ({ at, time: "18:02:54", who: "the agent", text })

/** The drawer over a fake server holding `history`; the page's poll timers are captured so a test runs them by hand. */
async function page(history: any[]) {
  const timers: Function[] = []
  globalThis.setInterval = ((f: Function) => { timers.push(f); return 0 }) as any
  globalThis.fetch = (async (u: any) => (String(u).includes("/live/replies") ? new Response(JSON.stringify(history)) : new Response("{}"))) as any
  const html = inject(BOARD, "/d/x.html", "1")
  const w = await runPage(html, "http://127.0.0.1:4390/x.html")
  // runPage runs plain <script>s only: the page's markdown bundle (<script id="mdclient">) is run here, as a browser does before the drawer draws
  const G = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "CustomEvent", "navigator"]
  new Function(...G, html.match(/<script id="mdclient">\n([\s\S]*?)\n<\/script>/)![1]!)(...G.map((k) => (k === "window" ? w : w[k])))
  await tick()
  const poll = async () => { for (const f of timers) f(); await tick() }
  return { w, d: w.document, history, poll }
}

describe("the toast that previews a new the agent reply", () => {
  test("draws bold, a list and a link as the drawer does, not as raw markdown", async () => {
    const p = await page([])
    p.history.push(msg("2026-11-20T23:02:54.000Z", MD))
    await p.poll()
    const t = p.d.querySelector("#liveToasts .t")
    expect(t).not.toBeNull()
    expect(t.textContent).not.toContain("**")
    expect(t.textContent).not.toContain("](")
    expect(t.querySelector("strong, b:not(:first-child)")).not.toBeNull()
    expect(t.querySelectorAll("li")).toHaveLength(2)
    const a = t.querySelector("a")
    expect(a.getAttribute("href")).toBe("https://example.com/x")
    expect(a.textContent).toBe("a link")
    // the label stays the toast's own
    expect(t.firstElementChild.textContent).toBe("the agent")
  })

  // Assertions here are on counts and strings, never on a DOM node: when an expectation on a happy-dom element fails, bun spends
  // minutes (measured: past 60 s) printing the element's object graph, so a removed escape looked like a hang instead of a failure.
  test("goes through the drawer's allowlist: raw HTML in a reply is never markup", async () => {
    const p = await page([])
    p.history.push(msg("2026-11-20T23:02:54.000Z", 'hello <img src=x onerror="alert(1)"> **ok** <script>boom()</script>'))
    await p.poll()
    const t = p.d.querySelector("#liveToasts .t")
    expect(t.querySelectorAll("img, script, [onerror]").length).toBe(0)
    expect(t.textContent).toContain("<img src=x onerror")
    expect(t.querySelector("strong")?.textContent).toBe("ok")
  })

  test("the drawer's renderer turns the live payload into text, as a string and before any DOM sees it", () => {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    new Function("window", "document", MD_CLIENT_JS)(w, w.document)
    const html: string = w.NB.mdChat('hello <img src=x onerror="alert(1)"> **ok** <script>boom()</script>')
    expect(html).not.toMatch(/<img\b/i)
    expect(html).not.toMatch(/<script\b/i)
    expect(html).toContain("&lt;img")
    expect(html).toContain("&lt;script&gt;")
    expect(html).toContain("<strong>ok</strong>")
  })

  test("a long reply is cut before it is drawn, so the toast stays a preview", async () => {
    const p = await page([])
    p.history.push(msg("2026-11-20T23:02:54.000Z", "**start** " + "word ".repeat(200)))
    await p.poll()
    const t = p.d.querySelector("#liveToasts .t")
    expect(t.textContent.length).toBeLessThan(260)
    expect(t.textContent).toContain("…")
  })

  test("a toast the page raises for itself stays plain text", async () => {
    const p = await page([])
    p.w.liveToast("a **plain** <b>note</b>")
    const t = p.d.querySelector("#liveToasts .t")
    expect(t.textContent).toContain("a **plain** <b>note</b>")
  })

  test("a table in the reply is a table in the toast, drawn with the drawer's markup", async () => {
    const p = await page([])
    p.history.push(msg("2026-11-20T23:02:54.000Z", "**La comparaison:**\n| a | b |\n|---|---:|\n| **x** | `y` |"))
    await p.poll()
    const t = p.d.querySelector("#liveToasts .t")
    expect(t.querySelectorAll(".tbl > table thead th")).toHaveLength(2)
    expect(t.querySelector("tbody td strong")?.textContent).toBe("x")
    expect(t.querySelector("tbody td code")?.textContent).toBe("y")
    expect(t.querySelector("th[align=right]")).not.toBeNull()
    expect(t.textContent).not.toContain("|---")
  })
})

describe("the drawer's table styles", () => {
  const css = (sel: string) => {
    const html = inject(BOARD, "/d/x.html", "1")
    return new RegExp(sel.replace(/[.[\]#]/g, "\\$&") + "[^{]*\\{([^}]*)\\}").exec(html)?.[1] ?? ""
  }
  test("a wide table scrolls sideways inside its bubble and its toast", () => {
    expect(css("#liveMsgs .m .tbl")).toContain("overflow-x:auto")
    expect(css("#liveMsgs .m .tbl")).toContain("max-width:100%")
    expect(css("#liveToasts .t .tbl")).toContain("overflow-x:auto")
  })
  test("cells carry the board's own line and ink tokens, so a table reads in a light and in a dark theme", () => {
    const cell = css("#liveMsgs .m th")
    expect(cell).toContain("var(--line,")
    expect(css("#liveMsgs .m th,#liveMsgs .m td")).toContain("var(--line,")
    expect(css("#liveMsgs .m th,#liveToasts .t th")).toContain("var(--ink,")
    expect(css("#liveMsgs .m th,#liveMsgs .m td")).not.toMatch(/#(fff|000)\b/i)
  })
})
