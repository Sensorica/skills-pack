import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import { cards, drain, event, exportState, inject, inside, listeners, markTaken, realInside, contextOf, transcriptOf, windowSize, receivedAt, saveState, serve, skills, STALE_MS, stateOf, STATE_MAX, takenOf, WHO_JS } from "./Live.ts"

// A compiled board in miniature: the key, the bar, two cards, the runtime's export.
const BOARD = `<!doctype html><html><head><title>t</title></head><body><nav class="bar"><span id="saved"></span><button class="btn" id="copyAll">copy my answers</button></nav>
<div class="decs"><div class="dec" data-d="1"><h3>1. Who is it for?</h3><label class="opt"><input type="radio" name="d1" value="A title"><b>A title</b></label><label class="opt"><input type="radio" name="d1" value="You name it &amp; more"></label></div><div class="dec" data-d="2"><h3>2. Which language?</h3><label class="opt"><input type="radio" name="d2" value="English"></label></div></div>
<script>window.BRAINSTORM_KEY="brainstorm:x.html";</script><script>var s="</body>"</script></body></html>`

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "live-"))
  writeFileSync(join(dir, "x.html"), BOARD)
  writeFileSync(join(dir, "secret.txt"), "no")
  return dir
}

describe("Live", () => {
  test("C1 reads the cards by question, without their number", () => {
    expect(cards(BOARD)).toEqual([{ id: "1", q: "Who is it for?", o: ["A title", "You name it & more"] }, { id: "2", q: "Which language?", o: ["English"] }])
  })

  test("C1 injects Send, the reload and the replies into a board, and leaves other pages alone", () => {
    const out = inject(BOARD, "/d/x.html", "123")
    expect(out).toContain('id="liveSend"')
    expect(out).toContain("/live/version?f=")
    expect(out).toContain('id="liveSay"')
    expect(out.indexOf("<head><script>")).toBeGreaterThan(-1)
    // the live layer lands before the real </body>, after the copy inside a script
    expect(out.lastIndexOf('id="liveSay"')).toBeGreaterThan(out.indexOf('var s="</body>"'))
    expect(inject("<html><head></head><body>plain</body></html>", "/d/p.html", "1")).toBe("<html><head></head><body>plain</body></html>")
  })

  test("another server can host the live layer: every endpoint the page calls moves under its base", () => {
    const base = "/_live/%2Fd/"
    const out = inject(BOARD, "/d/x.html", "123", base)
    expect(out).not.toContain('fetch("/live/')
    const calls = [...out.matchAll(/fetch\("([^"?]*)/g)].map((m) => m[1]!)
    expect(calls.length).toBe([...inject(BOARD, "/d/x.html", "123").matchAll(/fetch\("/g)].length)
    for (const c of calls) expect(c.startsWith(base)).toBe(true)
  })

  test("every POST the page makes declares a non-form content type, so a host behind SvelteKit's CSRF check accepts it", () => {
    // A string body defaults to text/plain, which SvelteKit refuses from another origin as a cross-site form:
    // Send, the drawer chat and the server copy all answered 403 on the dashboard's boards host.
    const out = inject(BOARD, "/d/x.html", "123", "/_live/%2Fd/")
    const posts = [...out.matchAll(/\{method:"POST",([^}]*\})/g)].map((m) => m[1]!)
    expect(posts.length).toBe([...out.matchAll(/method:"POST"/g)].length)
    expect(posts.length).toBeGreaterThanOrEqual(4)
    for (const p of posts) {
      const ct = /"content-type":"([^"]+)"/.exec(p)?.[1]
      expect(ct).toBeDefined()
      expect(ct!).not.toMatch(/^(text\/plain|application\/x-www-form-urlencoded|multipart\/form-data)/)
    }
  })

  test("A1 refuses paths that leave the folder", () => {
    expect(inside("/a/b", "/x.html")).toBe("/a/b/x.html")
    expect(inside("/a/b", "/../c")).toBeNull()
    expect(inside("/a/b", "/%2e%2e/c")).toBeNull()
    // a symlink inside the folder that points out of it is refused when served
    const d = mkdtempSync(join(tmpdir(), "inside-")), out = mkdtempSync(join(tmpdir(), "outside-"))
    writeFileSync(join(out, "secret"), "x"); writeFileSync(join(d, "ok.txt"), "y")
    symlinkSync(join(out, "secret"), join(d, "link"))
    expect(realInside(d, join(d, "ok.txt"))).toBe(true)
    expect(realInside(d, join(d, "link"))).toBe(false)
    rmSync(d, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true })
  })

  test("C1 C2 C3 C4 C5 A1 serve, send, tail, reply, over HTTP", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      expect(s.hostname).toBe("127.0.0.1")
      const page = await (await fetch(`${base}/x.html`)).text()
      expect(page).toContain("Send to Claude")
      // fetch resolves dot segments before sending, so this asks for <dir>/etc/passwd: absent, never the real one
      expect((await fetch(`${base}/%2e%2e/etc/passwd`)).status).toBe(404)
      expect((await fetch(`${base}/.live/server.json`)).status).toBe(403)
      expect((await fetch(`${base}/live/version?f=../x.html`)).status).toBe(404)

      const first = "## the user's answers: t\n\n- **1. Who is it for?** A title"
      expect((await fetch(`${base}/live/send?f=x.html`, { method: "POST", body: first })).ok).toBe(true)
      expect(readFileSync(join(dir, "x.answers.md"), "utf8")).toBe(first)
      expect(readFileSync(join(dir, "x.answers-log.md"), "utf8")).toContain(first)

      const told = drain(dir)
      expect(told[0]).toMatch(/^SEND \d\d:\d\d:\d\d x\.html 3 lines$/)
      expect(told.slice(1)).toEqual(["MORE ## the user's answers: t", "MORE ", "MORE - **1. Who is it for?** A title"])
      // a restarted tail tells only what came after
      expect(drain(dir)).toEqual([])
      await fetch(`${base}/live/send?f=x.html`, { method: "POST", body: "second" })
      expect(drain(dir)).toEqual([expect.stringMatching(/^SEND .* x\.html 1 lines$/), "MORE second"])

      expect(await (await fetch(`${base}/live/replies?f=x.html`)).json()).toEqual([])
      const say = Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "say", join(dir, "x.html"), "Got", "it"])
      expect(say.exitCode).toBe(0)
      const replies = await (await fetch(`${base}/live/replies?f=x.html`)).json()
      expect(replies.map((r: { text: string }) => r.text)).toEqual(["Got it"])

      expect(existsSync(join(dir, ".live", "events.log"))).toBe(true)
    } finally {
      s.stop(true)
    }
  })

  test("A1 refuses another site's Origin and a non-loopback Host", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      const forged = await fetch(`${base}/live/send?f=x.html`, { method: "POST", body: "pwned", headers: { origin: "https://evil.example" } })
      expect(forged.status).toBe(403)
      expect(existsSync(join(dir, "x.answers.md"))).toBe(false)
      expect(drain(dir)).toEqual([])
      expect((await fetch(`${base}/x.html`, { headers: { host: `rebind.example:${s.port}` } })).status).toBe(403)
      // the board's own page still sends
      expect((await fetch(`${base}/live/send?f=x.html`, { method: "POST", body: "mine", headers: { origin: base } })).ok).toBe(true)
    } finally {
      s.stop(true)
    }
  })

  test("U2a serve on a taken port exits with one line naming the port and --port=", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    try {
      const p = Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "serve", dir, `--port=${s.port}`], { stderr: "pipe", stdout: "pipe" })
      const code = await p.exited
      const err = (await new Response(p.stderr).text()).trim()
      expect(code).not.toBe(0)
      expect(err.split("\n")).toHaveLength(1)
      expect(err).toContain(String(s.port))
      expect(err).toContain("--port=")
    } finally {
      s.stop(true)
    }
  })

  test("U2b url reports a live server, and a dead one as not running with its server.json removed", async () => {
    const dir = fixture()
    const url = () => Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "url", dir, "x.html"], { stderr: "pipe", stdout: "pipe" })
    const s = serve(dir, 0)
    const port = s.port
    const live = url()
    expect(await live.exited).toBe(0)
    expect((await new Response(live.stdout).text()).trim()).toBe(`http://127.0.0.1:${port}/x.html`)
    s.stop(true)
    const dead = url()
    expect(await dead.exited).toBe(1)
    expect(await new Response(dead.stderr).text()).toContain("not running")
    expect(existsSync(join(dir, ".live", "server.json"))).toBe(false)
  })

  test("U3 a card pin follows its question when cards renumber, and loses its key when its card is gone", () => {
    // the same board rebuilt with card 1 removed: "Which language?" is now card 1
    const rebuilt = BOARD.replace(/<div class="dec" data-d="1">[\s\S]*?<\/div><div class="dec" data-d="2"><h3>2\./, '<div class="dec" data-d="1"><h3>1.')
    expect(cards(rebuilt)).toEqual([{ id: "1", q: "Which language?", o: ["English"] }])
    const head = inject(rebuilt, "/d/x.html", "2").match(/<head><script>([\s\S]*?)<\/script>/)![1]!
    const K = "brainstorm:x.html:v1"
    const store = new Map<string, string>([
      [K + ":cards", JSON.stringify({ 1: "Who is it for?", 2: "Which language?" })],
      [K, JSON.stringify({ dec: { 2: { pick: "English" } }, pins: [{ id: "p1", a: { z: "z", key: "d:2" }, text: "on language" }, { id: "p2", a: { z: "z", key: "d:1" }, text: "on who" }, { id: "p3", a: { z: "z", key: "k:s1" }, text: "on a sticky" }] })],
    ])
    const LS = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
    new Function("localStorage", "location", head)(LS, { search: "" })
    const st = JSON.parse(store.get(K)!)
    expect(st.dec).toEqual({ 1: { pick: "English" } })
    const pins = Object.fromEntries(st.pins.map((p: { id: string; a: Record<string, unknown> }) => [p.id, p.a]))
    expect(pins.p1.key).toBe("d:1")
    // its question is gone: no key left that would land it on another card, so the runtime shows it moved
    expect(pins.p2.key).toBeUndefined()
    expect(pins.p2.z).toBe("z")
    expect(pins.p3.key).toBe("k:s1")
  })

  test("L1 tail --as records a heartbeat in .live/listeners, and a clean stop removes it", async () => {
    const dir = fixture()
    const p = Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "tail", dir, "--as", "test"], { stdout: "pipe", stderr: "pipe", env: { ...process.env, CLAUDE_CODE_SESSION_ID: "abcdef12-3456-7890" } })
    try {
      const folder = join(dir, ".live", "listeners")
      for (let i = 0; i < 50 && !(existsSync(folder) && readdirSync(folder).length); i++) await Bun.sleep(100)
      const files = readdirSync(folder)
      expect(files).toEqual([`${p.pid}.json`])
      const hb = JSON.parse(readFileSync(join(folder, files[0]!), "utf8"))
      expect(hb.label).toBe("test")
      expect(hb.session).toBe("abcdef12")
      expect(typeof hb.cwd).toBe("string")
      expect(hb.cwd.includes("/")).toBe(false)
      expect(Date.parse(hb.since)).toBeLessThanOrEqual(Date.parse(hb.beat))
      expect(Date.now() - Date.parse(hb.beat)).toBeLessThan(STALE_MS)
      expect(listeners(dir).map((l) => l.label)).toEqual(["test"])
      p.kill("SIGTERM")
      await p.exited
      expect(readdirSync(folder)).toEqual([])
    } finally {
      p.kill("SIGKILL")
    }
  })

  test("L2 without --as the label is the cwd basename and the short session id", async () => {
    const dir = fixture()
    const cwd = mkdtempSync(join(tmpdir(), "proj-"))
    const p = Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "tail", dir], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, CLAUDE_CODE_SESSION_ID: "0123abcd-ffff" } })
    try {
      for (let i = 0; i < 50 && !listeners(dir).length; i++) await Bun.sleep(100)
      const [l] = listeners(dir)
      expect(l!.label).toBe(`${cwd.split("/").pop()} · 0123abcd`)
    } finally {
      p.kill("SIGKILL")
    }
  })

  test("L3 a heartbeat older than STALE_MS counts as gone: a killed tail leaves its file but no listener", () => {
    const dir = fixture()
    const folder = join(dir, ".live", "listeners")
    mkdirSync(folder, { recursive: true })
    const at = (ms: number) => new Date(Date.now() - ms).toISOString()
    writeFileSync(join(folder, "1.json"), JSON.stringify({ label: "dead", session: "x", cwd: "a", since: at(60_000), beat: at(STALE_MS + 1000) }))
    writeFileSync(join(folder, "2.json"), JSON.stringify({ label: "alive", session: "y", cwd: "b", since: at(5000), beat: at(500) }))
    writeFileSync(join(folder, "3.json"), "{torn")
    expect(listeners(dir).map((l) => l.label)).toEqual(["alive"])
    expect(listeners(dir, Date.now() + STALE_MS)).toEqual([])
  })

  test("L4 /live/listeners returns every fresh listener without its pid, and refuses another site's Origin", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      expect(await (await fetch(`${base}/live/listeners`)).json()).toEqual({ listeners: [], staleMs: STALE_MS })
      const folder = join(dir, ".live", "listeners")
      mkdirSync(folder, { recursive: true })
      const t = new Date().toISOString()
      writeFileSync(join(folder, "11.json"), JSON.stringify({ label: "one", session: "a", cwd: "p", since: t, beat: t, pid: 11 }))
      writeFileSync(join(folder, "12.json"), JSON.stringify({ label: "two", session: "b", cwd: "q", since: t, beat: t, pid: 12 }))
      const r = await fetch(`${base}/live/listeners`, { headers: { origin: base } })
      const got = (await r.json()).listeners
      expect(got.map((l: { label: string }) => l.label).sort()).toEqual(["one", "two"])
      for (const l of got) expect(Object.keys(l).sort()).toEqual(["beat", "boards", "cwd", "label", "session", "since"])
      expect(r.headers.get("cache-control")).toBe("no-store")
      expect((await fetch(`${base}/live/listeners`, { headers: { origin: "https://evil.example" } })).status).toBe(403)
    } finally {
      s.stop(true)
    }
  })

  test("L5b the context fill comes from the transcript's last usage, and the window from --window", () => {
    const d = mkdtempSync(join(tmpdir(), "ctx-")), f = join(d, "t.jsonl")
    writeFileSync(f, [JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 2, cache_read_input_tokens: 100000, cache_creation_input_tokens: 7998 } } }), JSON.stringify({ type: "user", message: { content: "hi" } }), ""].join("\n"))
    expect(contextOf(f)).toEqual({ used: 108000 })
    expect(contextOf(f, windowSize("1m"))).toEqual({ used: 108000, window: 1000000, pct: 11 })
    expect(windowSize("200k")).toBe(200000)
    expect(windowSize("lots")).toBeUndefined()
    expect(contextOf(join(d, "missing.jsonl"))).toBeUndefined()
    mkdirSync(join(d, "proj")); writeFileSync(join(d, "proj", "abc.jsonl"), "")
    expect(transcriptOf("abc", d)).toBe(join(d, "proj", "abc.jsonl"))
    rmSync(d, { recursive: true, force: true })
  })

  test("L5 the indicator is a dot on Send and on the Claude tab, and a line in its drawer, in both states", async () => {
    const who = new Function(`${WHO_JS};return who`)() as (l: unknown[]) => { on: boolean; short: string; text: string; lines: string[] }
    const none = who([])
    expect(none.on).toBe(false)
    expect(none.short).toBe("nobody listening")
    expect(none.text).toContain("waits")
    const since = new Date(2026, 9, 12, 14, 5).toISOString()
    const two = who([{ label: "myrepo · a9409a98", session: "a9409a98", cwd: "myrepo", since, beat: since }, { label: "test", session: "b", cwd: "c", since, beat: since }])
    expect(two.on).toBe(true)
    expect(two.short).toBe("listening: myrepo · a9409a98 +1")
    expect(two.text).toBe("listening: myrepo · a9409a98 (since 14:05), test (since 14:05)")
    expect(two.lines[0]).toBe("myrepo · a9409a98: session a9409a98, started in myrepo, since 14:05, last beat 14:05:00")
    const full = who([{ label: "pr", session: "s", cwd: "c", since, beat: since, context: { used: 850000, window: 1000000, pct: 85 } }])
    expect(full.short).toBe("listening: pr · 85%")
    expect(full.lines[0]).toEndWith(", context 85% (850k of 1M), time to /compact in the terminal")
    expect(who([{ label: "pr", session: "s", cwd: "c", since, beat: since, context: { used: 107000 } }]).lines[0]).toEndWith(", context 107k used")

    // the served page, run in a DOM, against each answer of /live/listeners
    const out = inject(BOARD, "/d/x.html", "123")
    const script = out.slice(out.lastIndexOf("<script>(function(){var D=") + 8, out.lastIndexOf("</script>"))
    async function render(list: unknown[]) {
      const w = new Window({ url: "http://127.0.0.1/x.html" }) as any
      w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
      const fetch = (u: string) => Promise.resolve({ ok: true, json: () => Promise.resolve(u.startsWith("/live/listeners") ? { listeners: list, staleMs: STALE_MS } : []), text: () => Promise.resolve("123") })
      const G = ["window", "document", "location", "localStorage", "fetch", "setInterval"]
      new Function(...G, script)(w, w.document, w.location, w.localStorage, fetch, () => 0)
      for (let i = 0; i < 5; i++) await Promise.resolve()
      await Bun.sleep(0)
      return w.document
    }
    const off = await render([])
    expect(off.querySelector(".bar #liveWho")).toBeNull()
    // the listener line lives in the Claude drawer, and the tab carries the dot
    expect(off.getElementById("liveWho").closest("#liveSay")).not.toBeNull()
    expect(off.querySelector("#liveTab i")).not.toBeNull()
    expect(off.querySelector("#liveSend .dot")).not.toBeNull()
    expect(off.querySelector("#liveSend").classList.contains("on")).toBe(false)
    expect(off.querySelector("#liveWho .s").textContent).toBe("nobody listening")
    const onDoc = await render([{ label: "test", session: "s1", cwd: "proj", since, beat: since }])
    expect(onDoc.querySelector("#liveSend").classList.contains("on")).toBe(true)
    expect(onDoc.getElementById("liveWho").classList.contains("on")).toBe(true)
    expect(onDoc.getElementById("liveTab").classList.contains("on")).toBe(true)
    expect(onDoc.querySelector("#liveWho .s").textContent).toBe("listening: test")
    expect(onDoc.querySelector("#liveWho .det").textContent).toContain("session s1, started in proj")
    expect(onDoc.querySelector(".bar").textContent).not.toContain("listening")
  })

  test("S1 a repeated send is dropped, a drained send is received, and a drawer message is a CHAT in the conversation", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      const post = (body: string, chat = false) => fetch(`${base}/live/send?${chat ? "kind=chat&" : ""}f=x.html`, { method: "POST", body }).then((r) => r.json())
      const one = await post("- **1. Who is it for?** A title")
      // a held Ctrl+Shift+Enter, or a double click, sends the same text again at once
      const again = await post("- **1. Who is it for?** A title")
      expect(again).toEqual({ at: one.at, duplicate: true })
      expect(readFileSync(join(dir, ".live", "events.log"), "utf8").trim().split("\n")).toHaveLength(1)
      expect(await (await fetch(`${base}/live/received?f=x.html`)).json()).toEqual({ at: "" })
      expect(drain(dir)[0]).toMatch(/^SEND .* x\.html 1 lines$/)
      expect(receivedAt(dir, "x.html")).toBe(one.at)
      expect(await (await fetch(`${base}/live/received?f=x.html`)).json()).toEqual({ at: one.at })

      const chat = await post("Is the drawer working?", true)
      expect(drain(dir)).toEqual([expect.stringMatching(/^CHAT \d\d:\d\d:\d\d x\.html 1 lines$/), "MORE Is the drawer working?"])
      expect(receivedAt(dir, "x.html")).toBe(chat.at)
      Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "say", join(dir, "x.html"), "It", "is"])
      const conv = await (await fetch(`${base}/live/replies?f=x.html`)).json()
      expect(conv.map((m: { who: string; text: string }) => [m.who, m.text])).toEqual([["you", "Is the drawer working?"], ["Claude", "It is"]])
      // answers files are for sends only: a drawer message never overwrites them
      expect(readFileSync(join(dir, "x.answers.md"), "utf8")).toBe("- **1. Who is it for?** A title")
    } finally {
      s.stop(true)
    }
  })

  test("S2 the page: shortcut on Send, copy my answers only when nobody listens, a drawer with its chat", async () => {
    const out = inject(BOARD, "/d/x.html", "123")
    const script = out.slice(out.lastIndexOf("<script>(function(){var D=") + 8, out.lastIndexOf("</script>"))
    const since = new Date().toISOString()
    async function render(list: unknown[], conv: unknown[] = []) {
      const w = new Window({ url: "http://127.0.0.1/x.html" }) as any
      w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
      const fetch = (u: string) => Promise.resolve({ ok: true, json: () => Promise.resolve(u.startsWith("/live/listeners") ? { listeners: list, staleMs: STALE_MS } : u.startsWith("/live/replies") ? conv : { at: "" }), text: () => Promise.resolve("123") })
      const G = ["window", "document", "location", "localStorage", "fetch", "setInterval"]
      new Function(...G, script)(w, w.document, w.location, w.localStorage, fetch, () => 0)
      for (let i = 0; i < 5; i++) await Promise.resolve()
      await Bun.sleep(0)
      return w.document
    }
    const off = await render([])
    expect(off.querySelector("#liveSend kbd").textContent).toBe("Ctrl+Shift+Enter")
    expect(off.getElementById("copyAll").hidden).toBe(false)
    expect(off.querySelector("#liveSay #liveChat textarea")).not.toBeNull()
    expect(off.getElementById("liveSay").classList.contains("open")).toBe(false)
    const onDoc = await render([{ label: "test", session: "s1", cwd: "proj", since, beat: since }], [{ at: since, time: "20:50", who: "Claude", text: "hello" }])
    expect(onDoc.getElementById("copyAll").hidden).toBe(true)
    // first load shows the conversation and counts it unread, without a toast for history
    expect(onDoc.querySelector("#liveMsgs .me").textContent).toContain("hello")
    expect(onDoc.querySelector("#liveTab .n").textContent).toBe("1")
    expect(onDoc.querySelectorAll("#liveToasts .t")).toHaveLength(0)
    onDoc.getElementById("liveTab").click()
    expect(onDoc.getElementById("liveSay").classList.contains("open")).toBe(true)
    expect(onDoc.querySelector("#liveTab .n").hidden).toBe(true)
  })

  test("S3 status says what I am doing until my next say, and the page shows it while fresh", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`, L = join(import.meta.dir, "Live.ts")
    try {
      expect(await (await fetch(`${base}/live/status?f=x.html`)).json()).toEqual({})
      Bun.spawnSync(["bun", L, "status", join(dir, "x.html"), "checking", "the", "code"])
      expect((await (await fetch(`${base}/live/status?f=x.html`)).json()).text).toBe("checking the code")
      Bun.spawnSync(["bun", L, "say", join(dir, "x.html"), "Done"])
      expect(await (await fetch(`${base}/live/status?f=x.html`)).json()).toEqual({})
    } finally {
      s.stop(true)
    }
    const out = inject(BOARD, "/d/x.html", "123")
    const script = out.slice(out.lastIndexOf("<script>(function(){var D=") + 8, out.lastIndexOf("</script>"))
    const w = new Window({ url: "http://127.0.0.1/x.html" }) as any
    w.document.write(out.replace(/<script[\s\S]*?<\/script>/g, ""))
    const at = new Date().toISOString()
    const mock = (u: string) => Promise.resolve({ ok: true, json: () => Promise.resolve(u.startsWith("/live/status") ? { at, text: "rebuilding the board" } : u.startsWith("/live/listeners") ? { listeners: [] } : u.startsWith("/live/replies") ? [] : { at: "" }), text: () => Promise.resolve("123") })
    new Function("window", "document", "location", "localStorage", "fetch", "setInterval", script)(w, w.document, w.location, w.localStorage, mock, () => 0)
    for (let i = 0; i < 6; i++) await Promise.resolve()
    await Bun.sleep(0)
    expect(w.document.getElementById("liveBusy").textContent).toBe("Claude is rebuilding the board…")
    expect(w.document.getElementById("liveTab").classList.contains("busy")).toBe(true)
  })

  // The served page in a DOM: the board's real runtime first, then the live layer, with a scripted server.
  const BSRC = `---
type: brainstorm
---

# Taken

Intro.

## Calls {wide}

\`\`\`board-decisions
- q: Pick one?
  context: "Context."
  options:
    - pick: A
      effect: "a"
    - pick: B
      effect: "b"
- q: Second?
  context: "Context."
  options:
    - pick: C
      effect: "c"
    - pick: D
      effect: "d"
\`\`\`
`
  const tmp = mkdtempSync(join(tmpdir(), "live-page-"))
  writeFileSync(join(tmp, "t.css"), ":root{--bg:#fff}")
  const compile = (src: string) => buildBoard(parseBoard(src), { out: join(tmp, "x.html"), source: "x.md", themeFile: join(tmp, "t.css"), noDiagrams: true, noSketch: true })
  const GL = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator", "confirm"]
  async function page(compiled: string, o: { version?: string; listeners?: unknown[]; conv?: unknown[]; fetch?: (u: string, init?: any) => unknown; raw?: (u: string, init?: any) => Promise<any>; search?: string; stored?: Record<string, unknown> } = {}) {
    const served = inject(compiled, "/d/x.html", o.version ?? "123")
    const runtime = compiled.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
    const script = served.slice(served.lastIndexOf("<script>(function(){var D=") + 8, served.lastIndexOf("</script>"))
    const w = new Window({ url: "http://127.0.0.1/x.html" }) as any
    w.document.write(served.replace(/<script[\s\S]*?<\/script>/g, ""))
    for (const [k, v] of Object.entries(o.stored ?? {})) w.localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v))
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    if (/BRAINSTORM_DRAWER=false/.test(compiled)) w.BRAINSTORM_DRAWER = false
    const timers: (() => void)[] = []
    const reloads: number[] = []
    const loc = { search: o.search ?? "", reload: () => reloads.push(1) }
    // the head script runs first, as in a browser, against the same storage
    new Function("localStorage", "location", served.match(/<head><script>([\s\S]*?)<\/script>/)![1]!)(w.localStorage, loc)
    const calls: string[] = []
    w.BRAINSTORM_STATE_DELAY = 5
    w.confirm = () => true
    const fetch = (u: string, init?: any) => {
      calls.push(u)
      if (o.raw) return o.raw(u, init)
      const custom = o.fetch?.(u, init)
      const body = custom !== undefined ? custom : u.startsWith("/live/listeners") ? { listeners: o.listeners ?? [], staleMs: STALE_MS } : u.startsWith("/live/replies") ? (o.conv ?? []) : u.startsWith("/live/send") ? { at: new Date().toISOString() } : u.startsWith("/live/taken") ? {} : { at: "" }
      return Promise.resolve({ ok: !(body as any)?.__fail, status: (body as any)?.__fail ?? 200, json: () => Promise.resolve(body), text: () => Promise.resolve(typeof body === "string" ? body : "123") })
    }
    new Function(...GL, runtime)(...GL.map((k) => (k === "window" ? w : k === "location" ? loc : w[k])))
    new Function("window", "document", "location", "localStorage", "fetch", "setInterval", script)(w, w.document, loc, w.localStorage, fetch, (f: () => void) => (timers.push(f), 0))
    const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await Bun.sleep(0) }
    await settle()
    return { w, d: w.document, timers, reloads, calls, settle, tick: async () => { timers.forEach((t) => t()); await settle() } }
  }
  const listening = [{ label: "t", session: "s", cwd: "c", since: new Date().toISOString(), beat: new Date().toISOString() }]

  test("D1 with the drawer off the page keeps Send, its dot and toasts for replies, and has no tab, drawer or chat", async () => {
    const off = compile(BSRC.replace("type: brainstorm", "type: brainstorm\ndrawer: off"))
    const reply = { at: new Date().toISOString(), time: "20:50", who: "Claude", text: "<b>hi</b> there" }
    let conv: unknown[] = []
    const p = await page(off, { listeners: listening, fetch: (u) => (u.startsWith("/live/replies") ? conv : undefined) })
    expect(p.d.getElementById("liveSay") === null).toBe(true)
    expect(p.d.getElementById("liveTab") === null).toBe(true)
    expect(p.d.getElementById("liveChat") === null).toBe(true)
    expect(p.d.querySelector("#liveSend .dot")).not.toBeNull()
    expect(p.d.getElementById("liveSend").classList.contains("on")).toBe(true)
    conv = [reply]
    await p.tick()
    await p.tick()
    const toasts = p.d.querySelectorAll("#liveToasts .t")
    expect(toasts).toHaveLength(1)
    expect(toasts[0].textContent).toContain("<b>hi</b> there")
    expect(toasts[0].querySelector("b").textContent).toBe("Claude")
    expect(toasts[0].querySelectorAll("b")).toHaveLength(1)
    toasts[0].click()
    expect(p.d.querySelectorAll("#liveToasts .t")).toHaveLength(0)
    // the default board still has all three
    const on = await page(compile(BSRC), { listeners: listening })
    expect(on.d.getElementById("liveSay") === null).toBe(false)
    expect(on.d.getElementById("liveTab") === null).toBe(false)
  })

  test("F1 a refused send says so with its status, keeps copy my answers visible while a session listens, and a later success hides it again", async () => {
    let refuse = true
    const p = await page(compile(BSRC), {
      listeners: listening,
      stored: { "brainstorm:x.html:v1": { dec: { 1: { note: "keep this" } } } },
      fetch: (u) => (u.startsWith("/live/send") && refuse ? { __fail: 403 } : undefined),
    })
    const copy = p.d.getElementById("copyAll")
    expect(copy.hidden).toBe(true)
    p.d.getElementById("liveSend").click()
    await p.settle()
    expect(p.d.getElementById("liveSend").textContent).toContain("not sent")
    const t = p.d.querySelector("#liveToasts .t").textContent
    expect(t).toContain("the server refused it (403)")
    expect(t).toContain("copy my answers")
    expect(t).not.toContain("still running")
    expect(copy.hidden).toBe(false)
    // the listener poll runs again and must not hide the only way out
    await p.tick()
    expect(copy.hidden).toBe(false)
    refuse = false
    p.d.getElementById("liveSend").click()
    await p.settle()
    await p.tick()
    expect(copy.hidden).toBe(true)
  })

  test("F2 a send or chat the server never answers says it is not answering, and the chat keeps its text", async () => {
    const down = (u: string) => (u.startsWith("/live/send") ? Promise.reject(new TypeError("Failed to fetch")) : undefined)
    const p = await page(compile(BSRC), {
      listeners: listening,
      stored: { "brainstorm:x.html:v1": { dec: { 1: { note: "keep this" } } } },
      raw: (u, init) => down(u) ?? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(u.startsWith("/live/listeners") ? { listeners: listening, staleMs: STALE_MS } : u.startsWith("/live/replies") ? [] : { at: "" }), text: () => Promise.resolve("123") }),
    })
    p.d.getElementById("liveSend").click()
    await p.settle()
    expect(p.d.querySelector("#liveToasts .t").textContent).toContain("the live server is not answering")
    const ta = p.d.querySelector("#liveChat textarea")
    ta.value = "a general comment"
    p.d.getElementById("liveChat").onsubmit({ preventDefault() {} })
    await p.settle()
    expect(p.d.querySelector("#liveToasts .t").textContent).toContain("not sent, the live server is not answering: your message is still in the box")
    expect(ta.value).toBe("a general comment")
  })

  test("F3 an ephemeral view says in bold from load that a reload loses what is written, and live notes keep saying it", async () => {
    const p = await page(compile(BSRC), { search: "?ephemeral", listeners: listening, stored: { "brainstorm:x.html:v1": { dec: { 1: { note: "stored elsewhere" } } } } })
    const saved = p.d.getElementById("saved")
    expect(saved.textContent).toBe("ephemeral view: nothing you write here is kept, a reload loses it")
    expect(saved.style.fontWeight).toBe("700")
    expect(saved.title).toContain("nothing you write here is kept")
    p.d.querySelector(".dec input[type=radio]").click()
    p.d.getElementById("liveSend").click()
    await p.settle()
    expect(saved.textContent).toMatch(/^sent \d\d:\d\d.*nothing you write here is kept/)
  })

  test("T1 a send that was received while they wrote more marks what it carried as taken, says so honestly until I state the effect, and does not carry it again", async () => {
    let received = ""
    let taken: Record<string, unknown> = {}
    const p = await page(compile(BSRC), {
      listeners: listening,
      stored: { "brainstorm:x.html:v1": { dec: { 1: { note: "use the long form" } }, pins: [{ id: "p1", a: { z: "z1", key: "d:2" }, where: "Calls", label: "Second?", text: "rename this" }] } },
      fetch: (u) => (u.startsWith("/live/received") ? { at: received } : u.startsWith("/live/taken") ? taken : undefined),
    })
    expect(p.w.brainstormAnswers()).toContain("Note (refines or overrides the pick): use the long form")
    expect(p.w.brainstormAnswers()).toContain("[p1]")
    p.d.getElementById("liveSend").click()
    await p.settle()
    // they pick an answer after pressing Send, so the page must keep everything
    const radio = p.d.querySelector('.dec[data-d="2"] input')
    radio.checked = true
    radio.dispatchEvent(new p.w.Event("change"))
    received = new Date(Date.now() + 5000).toISOString()
    await p.tick()
    expect(p.d.querySelectorAll("#liveToasts .t")).toHaveLength(1)
    const mark = p.d.querySelector('.dec[data-d="1"] .takenmark')
    expect(mark.textContent).toBe("taken, not yet answered")
    const pin = p.d.querySelector(".pin")
    expect(pin.classList.contains("taken")).toBe(true)
    expect(pin.title).toContain("taken, not yet answered")
    // not carried again; the new pick still goes
    const again = p.w.brainstormAnswers()
    expect(again).not.toContain("use the long form")
    expect(again).not.toContain("rename this")
    expect(again).not.toContain("Comments I pinned")
    expect(again).toContain("**2. Second?** C")
    // I state the effect, in text that tries to be markup
    taken = { "d:Pick one?": { at: "x", text: "used the long form in <img src=x onerror=alert(1)>" }, "p:p1": { at: "x", text: "renamed it" } }
    await p.tick()
    expect(p.d.querySelector('.dec[data-d="1"] .takenmark').textContent).toBe("taken: used the long form in <img src=x onerror=alert(1)>")
    expect(p.d.querySelector('.dec[data-d="1"] .takenmark img') === null).toBe(true)
    expect(p.d.querySelector(".pin").title).toContain("taken: renamed it")
    // edited after it was marked: the mark goes and the next send carries it again
    const ta = p.d.querySelector('.dec[data-d="1"] textarea')
    ta.value = "use the long form, with a date"
    ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    expect(p.d.querySelector('.dec[data-d="1"] .takenmark') === null).toBe(true)
    expect(p.w.brainstormAnswers()).toContain("use the long form, with a date")
    expect(p.w.brainstormAnswers()).not.toContain("rename this")
  })

  test("T2 a receipt never removes stored state: what was sent stays on the board, marked taken", async () => {
    let received = ""
    const K = "brainstorm:x.html:v1"
    const stored = { dec: { 1: { pick: "A", note: "keep this note" } }, pins: [{ id: "p1", a: { z: "z1", key: "d:2" }, where: "Calls", label: "Second?", text: "a pin" }] }
    const p = await page(compile(BSRC), { listeners: listening, stored: { [K]: stored }, fetch: (u) => (u.startsWith("/live/received") ? { at: received } : undefined) })
    p.d.getElementById("liveSend").click()
    await p.settle()
    received = new Date(Date.now() + 5000).toISOString()
    await p.tick()
    await p.tick()
    const after = JSON.parse(p.w.localStorage.getItem(K))
    expect(after.dec).toEqual(stored.dec)
    expect(after.pins).toEqual(stored.pins)
    expect(p.d.querySelectorAll("#liveToasts .t")).toHaveLength(1)
    expect(p.d.querySelector('.dec[data-d="1"] .takenmark').textContent).toBe("taken, not yet answered")
    expect(p.d.querySelector(".pin").classList.contains("taken")).toBe(true)
    expect(p.reloads).toHaveLength(0)
  })

  test("T2b a rebuild never removes stored state either: a send folded into a newer build leaves everything, marked taken", async () => {
    const K = "brainstorm:x.html:v1"
    const stored = { dec: { 1: { pick: "A", note: "keep this note" } }, pins: [{ id: "p1", a: { z: "z1", key: "d:2" }, where: "Calls", label: "Second?", text: "a pin" }] }
    const sent = { v: "122", items: [{ key: "d:Pick one?", text: "keep this note" }, { key: "p:p1", text: "a pin" }] }
    const p = await page(compile(BSRC), { listeners: listening, version: "123", stored: { [K]: stored, [K + ":sent"]: sent, [K + ":cards"]: { 1: "Pick one?", 2: "Second?" } } })
    const after = JSON.parse(p.w.localStorage.getItem(K))
    expect(after.dec).toEqual(stored.dec)
    expect(after.pins).toEqual(stored.pins)
    expect(after.taken).toEqual({ "d:Pick one?": "keep this note", "p:p1": "a pin" })
    expect(p.d.querySelector('.dec[data-d="1"] .takenmark').textContent).toBe("taken, not yet answered")
    expect(p.w.localStorage.getItem(K + ":sent")).toBeNull()
  })

  const orphanTray = (p: any) => (p.d.getElementById("pinTray") ? p.d.getElementById("pinTray").textContent + [...p.d.getElementById("pinTray").querySelectorAll("textarea")].map((t: any) => t.value).join(" | ") : "")

  test("H1 a note on a card whose question was reworded survives the load, shows in the tray with its old question and pick, and is exported", async () => {
    const K = "brainstorm:x.html:v1"
    const reworded = compile(BSRC.replace("q: Pick one?", "q: Pick one now?"))
    const p = await page(reworded, { listeners: listening, stored: { [K]: { dec: { 1: { pick: "A", note: "my long note" } } }, [K + ":cards"]: { 1: "Pick one?", 2: "Second?" } } })
    const st = JSON.parse(p.w.localStorage.getItem(K))
    expect(st.orphans).toEqual([{ q: "Pick one?", pick: "A", note: "my long note", why: "question" }])
    expect(orphanTray(p)).toContain("Pick one?")
    expect(orphanTray(p)).toContain("you picked: A")
    expect(orphanTray(p)).toContain("my long note")
    const out = p.w.brainstormAnswers()
    expect(out).toContain("**Pick one?** I had picked: A")
    expect(out).toContain("Note: my long note")
    // loaded again: nothing is added twice
    const again = await page(reworded, { listeners: listening, stored: { [K]: p.w.localStorage.getItem(K), [K + ":cards"]: p.w.localStorage.getItem(K + ":cards") as string } })
    expect(JSON.parse(again.w.localStorage.getItem(K)).orphans).toHaveLength(1)
  })

  test("H2 a card a rebuild removed keeps its note visible in the tray", async () => {
    const K = "brainstorm:x.html:v1"
    const without = compile(BSRC.replace(/- q: Pick one\?[\s\S]*?(?=- q: Second\?)/, ""))
    expect(without).not.toContain("Pick one?")
    const p = await page(without, { listeners: listening, stored: { [K]: { dec: { 1: { note: "note on the removed card" }, 2: { pick: "C" } } }, [K + ":cards"]: { 1: "Pick one?", 2: "Second?" } } })
    expect(orphanTray(p)).toContain("note on the removed card")
    expect(orphanTray(p)).toContain("Pick one?")
    // the card that stayed (now number 1) keeps its pick
    expect(JSON.parse(p.w.localStorage.getItem(K)).dec).toEqual({ 1: { pick: "C" } })
    expect(p.w.brainstormAnswers()).toContain("note on the removed card")
  })

  test("H3 a pick whose option text changed is kept as text in the tray, and the card keeps its note", async () => {
    const K = "brainstorm:x.html:v1"
    const changed = compile(BSRC.replace("pick: A\n      effect: \"a\"", "pick: Alpha\n      effect: \"a\""))
    const p = await page(changed, { listeners: listening, stored: { [K]: { dec: { 1: { pick: "A", note: "still here" } } }, [K + ":cards"]: { 1: "Pick one?", 2: "Second?" } } })
    const st = JSON.parse(p.w.localStorage.getItem(K))
    expect(st.dec[1]).toEqual({ note: "still here" })
    expect(st.orphans).toEqual([{ q: "Pick one?", pick: "A", why: "option" }])
    expect(orphanTray(p)).toContain("you picked: A")
    expect(orphanTray(p)).toContain("that option no longer exists")
  })

  test("H4 two cards asking the same question each keep their own pick, note and pin across a load", async () => {
    const K = "brainstorm:x.html:v1"
    const twins = compile(BSRC.replace("q: Second?", "q: Pick one?"))
    const stored = { dec: { 1: { note: "keep the API" }, 2: { note: "drop the CLI" } }, pins: [{ id: "p1", a: { z: "z1", key: "d:2" }, where: "Calls", label: "Pick one?", text: "on the second" }] }
    const p = await page(twins, { listeners: listening, stored: { [K]: stored, [K + ":cards"]: { 1: "Pick one?", 2: "Pick one?" } } })
    const st = JSON.parse(p.w.localStorage.getItem(K))
    expect(st.dec).toEqual({ 1: { note: "keep the API" }, 2: { note: "drop the CLI" } })
    expect(st.orphans).toEqual([])
    expect(st.pins[0].a.key).toBe("d:2")
  })

  test("T3 `taken` stores an effect inside the folder, by pin id or by a card's question, served behind the same guard", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`, L = join(import.meta.dir, "Live.ts")
    try {
      expect(await (await fetch(`${base}/live/taken?f=x.html`)).json()).toEqual({})
      const run = (...a: string[]) => Bun.spawnSync(["bun", L, "taken", join(dir, "x.html"), ...a])
      expect(run("d2", "answered", "in", "English").exitCode).toBe(0)
      expect(run("p1abc", "moved", "it").exitCode).toBe(0)
      const got = await (await fetch(`${base}/live/taken?f=x.html`, { headers: { origin: base } })).json()
      expect(Object.keys(got).sort()).toEqual(["d:Which language?", "p:p1abc"])
      expect(got["d:Which language?"].text).toBe("answered in English")
      expect(readdirSync(dir).filter((f) => f.includes("taken"))).toEqual(["x.taken.json"])
      expect(run("d9", "x").exitCode).toBe(2)
      expect(run("../x", "x").exitCode).toBe(2)
      expect(run("d2").exitCode).toBe(0)
      expect(Object.keys(takenOf(dir, "x.html"))).toEqual(["p:p1abc"])
      expect(markTaken(dir, "x.html", "d1", "z")).toBe("d:Who is it for?")
      expect((await fetch(`${base}/live/taken?f=x.html`, { headers: { origin: "https://evil.example" } })).status).toBe(403)
      expect((await fetch(`${base}/live/taken?f=../x.html`)).status).toBe(404)
    } finally {
      s.stop(true)
    }
  })

  test("W1 with nobody listening the page does not claim Claude is reading; a listener or an explicit status does", async () => {
    const at = new Date().toISOString()
    const conv = [{ at, time: "20:50", who: "you", text: "hello?" }]
    const none = await page(compile(BSRC), { listeners: [], conv })
    await none.tick()
    expect(none.d.getElementById("liveBusy").textContent).toBe("")
    expect(none.d.getElementById("liveTab").classList.contains("busy")).toBe(false)
    const some = await page(compile(BSRC), { listeners: listening, conv })
    await some.tick()
    expect(some.d.getElementById("liveBusy").textContent).toMatch(/^Claude is .+…$/)
    const said = await page(compile(BSRC), { listeners: [], conv, fetch: (u) => (u.startsWith("/live/status") ? { at, text: "rebuilding" } : undefined) })
    await said.tick()
    expect(said.d.getElementById("liveBusy").textContent).toBe("Claude is rebuilding…")
  })

  test("R1 a damaged line in the replies file is skipped, not an error", async () => {
    const dir = fixture()
    writeFileSync(join(dir, "x.replies.jsonl"), `{"at":"1","who":"you","text":"a"}\n{"at":"2","who":"Claude","te\n{"at":"3","who":"you","text":"c"}\n`)
    const s = serve(dir, 0)
    try {
      const r = await fetch(`http://127.0.0.1:${s.port}/live/replies?f=x.html`)
      expect(r.status).toBe(200)
      expect((await r.json()).map((m: { text: string }) => m.text)).toEqual(["a", "c"])
    } finally {
      s.stop(true)
    }
  })

  test("B1 a draft in the chat box keeps a due reload from dropping it", async () => {
    let version = "123"
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/version") ? version : undefined) })
    const draft = p.d.querySelector("#liveChat textarea")
    draft.value = "half a thought"
    // the version poll answers with the text of a newer build
    version = "124"
    await p.tick()
    expect(p.reloads).toHaveLength(0)
    draft.value = ""
    await p.tick()
    expect(p.reloads.length).toBeGreaterThan(0)
  })

  test("B1b an empty box that merely has focus does not hold a due reload back", async () => {
    let version = "123"
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/version") ? version : undefined) })
    const draft = p.d.querySelector("#liveChat textarea")
    draft.focus()
    version = "124"
    await p.tick()
    expect(p.reloads.length).toBeGreaterThan(0)
  })

  test("B2 the sent record keeps the items as they were when Send was pressed, not as they were when the reply came back", async () => {
    const K = "brainstorm:x.html:v1"
    const p = await page(compile(BSRC), { listeners: listening, stored: { [K]: { dec: { 1: { note: "the note as sent" } } } } })
    p.d.getElementById("liveSend").click()
    // they rewrite the note between the press and the reply
    const ta = p.d.querySelector('.dec[data-d="1"] textarea')
    ta.value = "rewritten after"
    ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    await p.settle()
    const sent = JSON.parse(p.w.localStorage.getItem(K + ":sent"))
    expect(sent.items).toEqual([{ key: "d:Pick one?", text: "the note as sent" }])
  })

  test("W2 a send received with nobody listening does not make the page claim Claude is working on it", async () => {
    let received = ""
    const p = await page(compile(BSRC), { listeners: [], stored: { "brainstorm:x.html:v1": { dec: { 1: { pick: "A" } } } }, fetch: (u) => (u.startsWith("/live/received") ? { at: received } : undefined) })
    p.d.getElementById("liveSend").click()
    await p.settle()
    received = new Date(Date.now() + 5000).toISOString()
    await p.tick()
    await p.tick()
    expect(p.d.getElementById("liveBusy").textContent).toBe("")
  })

  // Two sessions, one folder: each tail keeps its own mark and its own boards.
  let clock = Date.now()
  const sendTo = (dir: string, board: string, text: string, kind: "SEND" | "CHAT" = "SEND") => event(dir, { kind, board, text, sent: new Date(++clock).toISOString() })
  function twoBoards() {
    const dir = fixture()
    writeFileSync(join(dir, "y.html"), BOARD.replace("brainstorm:x.html", "brainstorm:y.html"))
    return dir
  }

  test("M1 two tails on one folder each hear every event, and a restarted tail resumes from its own mark without repeat or loss", () => {
    const dir = fixture()
    const A = { id: "all~a" }, B = { id: "all~b" }
    expect(drain(dir, A)).toEqual([])
    expect(drain(dir, B)).toEqual([])
    sendTo(dir, "x.html", "one")
    sendTo(dir, "x.html", "two", "CHAT")
    // whichever drains first takes nothing from the other
    expect(drain(dir, A).filter((l) => l.startsWith("MORE"))).toEqual(["MORE one", "MORE two"])
    expect(drain(dir, B).filter((l) => l.startsWith("MORE"))).toEqual(["MORE one", "MORE two"])
    expect(drain(dir, A)).toEqual([])
    sendTo(dir, "x.html", "three")
    // A restarts (same identity): it hears three once, B hears it once too
    expect(drain(dir, A).filter((l) => l.startsWith("MORE"))).toEqual(["MORE three"])
    expect(drain(dir, B).filter((l) => l.startsWith("MORE"))).toEqual(["MORE three"])
    expect(drain(dir, A)).toEqual([])
    expect(drain(dir, B)).toEqual([])
  })

  test("M2 a tail bound to a board hears only that board, loses nothing, and the receipt stays per board", () => {
    const dir = twoBoards()
    const X = { id: "x~a", boards: ["x.html"] }, Y = { id: "y~a", boards: ["y.html"] }
    drain(dir, X)
    drain(dir, Y)
    sendTo(dir, "x.html", "for x")
    sendTo(dir, "y.html", "for y", "CHAT")
    sendTo(dir, "x.html", "x again")
    expect(drain(dir, X).filter((l) => l.startsWith("MORE"))).toEqual(["MORE for x", "MORE x again"])
    expect(drain(dir, Y).filter((l) => l.startsWith("MORE"))).toEqual(["MORE for y"])
    expect(receivedAt(dir, "x.html")).not.toBe("")
    expect(receivedAt(dir, "y.html")).not.toBe("")
    // a board nobody is bound to keeps its send waiting for a tail that is
    sendTo(dir, "y.html", "waits")
    drain(dir, X)
    const waiting = receivedAt(dir, "y.html")
    expect(drain(dir, Y).filter((l) => l.startsWith("MORE"))).toEqual(["MORE waits"])
    expect(receivedAt(dir, "y.html") > waiting).toBe(true)
  })

  test("M3 a tail new to the folder starts with what nobody has taken yet, not with the history", () => {
    const dir = fixture()
    sendTo(dir, "x.html", "old")
    expect(drain(dir, { id: "first" }).filter((l) => l.startsWith("MORE"))).toEqual(["MORE old"])
    sendTo(dir, "x.html", "newer")
    drain(dir, { id: "first" })
    expect(drain(dir, { id: "second" })).toEqual([])
    sendTo(dir, "x.html", "newest")
    expect(drain(dir, { id: "second" }).filter((l) => l.startsWith("MORE"))).toEqual(["MORE newest"])
  })

  test("M3b events written without `sent` (older logs) are dated by `at`: a new tail does not replay what a tail took", () => {
    const dir = fixture()
    mkdirSync(join(dir, ".live"), { recursive: true })
    const base = Date.now() - 60_000, at = (n: number) => new Date(base + n * 1000).toISOString()
    writeFileSync(join(dir, ".live", "events.log"), [1, 2, 3].map((n) => JSON.stringify({ at: at(n), time: "10:00:0" + n, kind: "SEND", board: "x.html", answers: "x.answers.md", text: "note " + n })).join("\n") + "\n")
    expect(drain(dir, { id: "one" }).filter((l) => l.startsWith("MORE"))).toEqual(["MORE note 1", "MORE note 2", "MORE note 3"])
    expect(receivedAt(dir, "x.html")).toBe(at(3))
    expect(drain(dir, { id: "two" })).toEqual([])
  })

  test("M3c a new tail seeds its mark from a legacy shared tail.mark instead of replaying the log", () => {
    const dir = fixture()
    sendTo(dir, "x.html", "one")
    sendTo(dir, "x.html", "two")
    drain(dir)
    sendTo(dir, "x.html", "three")
    expect(readFileSync(join(dir, ".live", "tail.mark"), "utf8")).not.toBe("")
    // a pre-PR folder has a shared mark and no receipts
    rmSync(join(dir, ".live", "received"), { recursive: true, force: true })
    expect(drain(dir, { id: "fresh" }).filter((l) => l.startsWith("MORE"))).toEqual(["MORE three"])
  })

  test("M6 a tail with no --as, --id or session id warns about its shared identity, and --board on a missing file warns", async () => {
    const dir = fixture()
    const env = { ...process.env }
    delete env.CLAUDE_CODE_SESSION_ID
    const run = async (args: string[], e: Record<string, string | undefined>) => {
      const p = Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "tail", dir, ...args], { stdout: "pipe", stderr: "pipe", env: e as any })
      await Bun.sleep(1500)
      p.kill("SIGTERM")
      await p.exited
      return await new Response(p.stderr).text()
    }
    expect(await run([], env)).toContain("shared by any other session")
    expect(await run(["--as", "me"], env)).not.toContain("shared by any other session")
    expect(await run(["--board", "x.html"], { ...env, CLAUDE_CODE_SESSION_ID: "abcd1234" })).not.toContain("is not in")
    expect(await run(["--board", "nope.html"], { ...env, CLAUDE_CODE_SESSION_ID: "abcd1234" })).toContain("nope.html is not in")
  }, 20000)

  test("M4 /live/listeners?f= shows a board only the tails bound to it and the folder-wide ones", async () => {
    const dir = twoBoards()
    const folder = join(dir, ".live", "listeners")
    mkdirSync(folder, { recursive: true })
    const t = new Date().toISOString()
    const hb = (n: number, label: string, boards: string[]) => writeFileSync(join(folder, `${n}.json`), JSON.stringify({ label, session: "s", cwd: "c", boards, since: t, beat: t }))
    hb(1, "only-x", ["x.html"]); hb(2, "only-y", ["y.html"]); hb(3, "everything", []); hb(4, "old-format", [])
    writeFileSync(join(folder, "5.json"), JSON.stringify({ label: "legacy", session: "s", cwd: "c", since: t, beat: t }))
    const s = serve(dir, 0)
    try {
      const names = async (q: string) => (await (await fetch(`http://127.0.0.1:${s.port}/live/listeners${q}`)).json()).listeners.map((l: { label: string }) => l.label).sort()
      expect(await names("?f=x.html")).toEqual(["everything", "legacy", "old-format", "only-x"])
      expect(await names("?f=y.html")).toEqual(["everything", "legacy", "old-format", "only-y"])
      expect(await names("")).toHaveLength(5)
    } finally {
      s.stop(true)
    }
  })

  test("M5 `tail --board` over the CLI: two sessions on two boards each print only their own board, and the heartbeat names the board", async () => {
    const dir = twoBoards()
    const L = join(import.meta.dir, "Live.ts")
    const tail = (board: string, as: string) => Bun.spawn(["bun", L, "tail", dir, "--board", board, "--as", as], { stdout: "pipe", stderr: "pipe" })
    const tx = tail("x.html", "sx"), ty = tail("y", "sy")
    try {
      for (let i = 0; i < 50 && listeners(dir).length < 2; i++) await Bun.sleep(100)
      expect(listeners(dir).map((l) => [l.label, l.boards]).sort()).toEqual([["sx", ["x.html"]], ["sy", ["y.html"]]])
      expect(listeners(dir, Date.now(), "x.html").map((l) => l.label)).toEqual(["sx"])
      const out = { x: "", y: "" }
      for (const [k, pr] of [["x", tx], ["y", ty]] as const) void (async () => { for await (const c of pr.stdout as any) out[k] += new TextDecoder().decode(c) })()
      await Bun.sleep(1200)
      sendTo(dir, "x.html", "to x")
      sendTo(dir, "y.html", "to y")
      for (let i = 0; i < 100 && !(out.x.includes("to x") && out.y.includes("to y")); i++) await Bun.sleep(100)
      await Bun.sleep(1500)
      tx.kill("SIGTERM"); ty.kill("SIGTERM")
      await Promise.all([tx.exited, ty.exited])
      const outX = out.x, outY = out.y
      expect(outX).toContain("MORE to x")
      expect(outX).not.toContain("to y")
      expect(outY).toContain("MORE to y")
      expect(outY).not.toContain("to x")
    } finally {
      tx.kill("SIGKILL"); ty.kill("SIGKILL")
    }
  })

  const J = (x: unknown) => JSON.stringify(x)
  const KEY = "brainstorm:x.html:v1"

  test("N1 the server keeps the latest state and a timestamped history, once per change, behind the same guards", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      const post = (body: string, extra: RequestInit = {}) => fetch(`${base}/live/state?f=x.html`, { method: "POST", body, ...extra })
      expect(await (await fetch(`${base}/live/state?f=x.html`)).json()).toEqual({})
      expect((await post(J({ dec: { 1: { note: "first" } }, savedAt: "t1" }))).ok).toBe(true)
      expect((await post(J({ dec: { 1: { note: "first" } }, savedAt: "t1" }))).ok).toBe(true)
      expect((await post(J({ dec: { 1: { note: "second" } }, savedAt: "t2" }))).ok).toBe(true)
      expect(JSON.parse(readFileSync(join(dir, "x.state.json"), "utf8")).state.dec[1].note).toBe("second")
      const history = readFileSync(join(dir, "x.state-history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
      expect(history.map((h) => h.state.dec[1].note)).toEqual(["first", "second"])
      expect(typeof history[0].at).toBe("string")
      expect((await (await fetch(`${base}/live/state?f=x.html`)).json()).state.savedAt).toBe("t2")
      expect((await post("{torn")).status).toBe(400)
      expect((await post("[1]")).status).toBe(400)
      expect((await post("x".repeat(STATE_MAX + 1))).status).toBe(413)
      expect((await post(J({ a: 1 }), { headers: { origin: "https://evil.example" } })).status).toBe(403)
      expect((await fetch(`${base}/live/state?f=../x.html`, { method: "POST", body: "{}" })).status).toBe(404)
      expect(readdirSync(dir).filter((f) => f.includes("state")).sort()).toEqual(["x.state-history.jsonl", "x.state.json"])
    } finally {
      s.stop(true)
    }
  })

  test("N2 a save on the served page reaches state.json and the history, and a page under ?ephemeral writes nothing", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    const real = (u: string, init?: any) => fetch(base + u, init)
    try {
      const pick = async (search: string) => {
        const p = await page(compile(BSRC), { listeners: listening, search, raw: (u, init) => real(u, init) })
        const radio = p.d.querySelector('.dec[data-d="1"] input')
        radio.checked = true
        radio.dispatchEvent(new p.w.Event("change"))
        const note = p.d.querySelector('.dec[data-d="1"] textarea')
        note.value = "words I do not want to lose"
        note.dispatchEvent(new p.w.Event("input", { bubbles: true }))
        await Bun.sleep(150)
        return p
      }
      await pick("?ephemeral")
      expect(existsSync(join(dir, "x.state.json"))).toBe(false)
      expect(existsSync(join(dir, "x.state-history.jsonl"))).toBe(false)
      await pick("")
      const snap = JSON.parse(readFileSync(join(dir, "x.state.json"), "utf8"))
      expect(snap.state.dec["1"].note).toBe("words I do not want to lose")
      expect(snap.state.dec["1"].pick).toBe("A")
      expect(typeof snap.state.savedAt).toBe("string")
      expect(readFileSync(join(dir, "x.state-history.jsonl"), "utf8").trim().split("\n").length).toBeGreaterThan(0)
    } finally {
      s.stop(true)
    }
  })

  test("N3 an empty browser with a server snapshot is offered a restore, never given one silently, and restoring brings the notes back; a newer browser is not offered", async () => {
    const snap = { at: "2026-10-12T21:00:00.000Z", state: { dec: { 1: { note: "saved on the server" } }, pins: [], savedAt: "2026-10-12T21:00:00.000Z" } }
    const serverHas = (u: string) => (u.startsWith("/live/state") ? snap : undefined)
    const empty = await page(compile(BSRC), { listeners: listening, fetch: serverHas })
    const bar = empty.d.getElementById("liveRestore")
    expect(bar === null).toBe(false)
    expect(bar.textContent).toContain("no copy of your answers")
    expect(bar.textContent).toContain("1 note")
    expect(empty.w.localStorage.getItem(KEY)).toBeNull()
    const [yes] = bar.querySelectorAll("button")
    yes.click()
    expect(empty.reloads).toHaveLength(1)
    const restored = await page(compile(BSRC), { listeners: listening, stored: { [KEY]: empty.w.localStorage.getItem(KEY) as string } })
    expect(restored.w.brainstormAnswers()).toContain("saved on the server")
    // an older browser copy is offered the newer one; a newer one is left alone
    const older = await page(compile(BSRC), { listeners: listening, fetch: serverHas, stored: { [KEY]: { dec: { 1: { note: "old" } }, savedAt: "2026-10-12T20:00:00.000Z" } } })
    expect(older.d.getElementById("liveRestore") === null).toBe(false)
    expect(older.w.localStorage.getItem(KEY)).toContain('"old"')
    const newer = await page(compile(BSRC), { listeners: listening, fetch: serverHas, stored: { [KEY]: { dec: { 1: { note: "newer" } }, savedAt: "2026-10-12T22:00:00.000Z" } } })
    expect(newer.d.getElementById("liveRestore") === null).toBe(true)
    // and never under ?ephemeral
    const eph = await page(compile(BSRC), { listeners: listening, fetch: serverHas, search: "?ephemeral" })
    expect(eph.d.getElementById("liveRestore") === null).toBe(true)
  })

  test("N4 `state` prints the stored notes, picks and pins in the export format, and --at picks an earlier copy", async () => {
    const dir = fixture()
    saveState(dir, "x.html", J({ dec: { 1: { pick: "A title", note: "an early note" } }, savedAt: "a" }))
    const mid = new Date().toISOString()
    await Bun.sleep(5)
    saveState(dir, "x.html", J({ dec: { 1: { pick: "A title", note: "a later note" } }, pins: [{ id: "p1abc", where: "Calls", label: "Who", text: "a pin" }], comment: "closing words", taken: { "p:p1abc": "a pin" }, savedAt: "b" }))
    const run = (...a: string[]) => Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "state", join(dir, "x.html"), ...a])
    const now = new TextDecoder().decode(run().stdout)
    expect(now).toContain("- **1. Who is it for?** A title")
    expect(now).toContain("Note (refines or overrides the pick): a later note")
    expect(now).toContain("- 1. [p1abc] On **Calls**, “Who”: a pin (marked taken)")
    expect(now).toContain("closing words")
    expect(now).toContain("Left open: 2")
    expect(new TextDecoder().decode(run("--at", mid).stdout)).toContain("an early note")
    expect(run("--at", "2000-01-01T00:00:00Z").exitCode).toBe(1)
    expect(exportState(BOARD, stateOf(dir, "x.html")!)).toBe(now.trimEnd())
  })

  // Reactive updates: the session rebuilds the board and the open page is patched in place.
  const RSRC = (para: string, q = "Pick one?") => BSRC.replace("## Calls {wide}", `## Notes\n\n${para}\n\n## Calls {wide}`).replace("q: Pick one?", `q: ${q}`)
  async function reactive(first: string, second: string, opts: { stored?: Record<string, unknown> } = {}) {
    const v1 = inject(compile(first), "/d/x.html", "123"), v2 = inject(compile(second), "/d/x.html", "124")
    let phase = 1
    const p = await page(compile(first), { listeners: listening, stored: opts.stored, fetch: (u) => (u === "/x.html" ? (phase === 1 ? v1 : v2) : u.startsWith("/live/version") ? (phase === 1 ? "123" : "124") : undefined) })
    return { p, next: async () => { phase = 2; await p.tick(); await p.tick(); await p.tick() } }
  }

  test("P1 a rebuilt board is patched into the open page: the zone updates, the note being typed keeps its text and focus, nothing reloads", async () => {
    const { p, next } = await reactive(RSRC("Alpha text of the notes zone."), RSRC("Beta text, changed by the session."))
    const para = () => p.d.querySelector("#z1").textContent
    expect(para()).toContain("Alpha text")
    const ta = p.d.querySelector('.dec[data-d="1"] textarea')
    ta.focus()
    ta.value = "half of a long note"
    ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    const radio = p.d.querySelector('.dec[data-d="2"] input')
    radio.checked = true
    radio.dispatchEvent(new p.w.Event("change"))
    await next()
    expect(para()).toContain("Beta text, changed by the session.")
    expect(para()).not.toContain("Alpha")
    expect(p.d.querySelector('.dec[data-d="1"] textarea') === ta).toBe(true)
    expect(ta.value).toBe("half of a long note")
    expect(p.d.activeElement === ta).toBe(true)
    expect(p.reloads).toHaveLength(0)
    // stored state untouched and still live: the note was saved, and a later edit still saves
    expect(JSON.parse(p.w.localStorage.getItem("brainstorm:x.html:v1")).dec[1].note).toBe("half of a long note")
    ta.value = "half of a long note, finished"
    ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    expect(JSON.parse(p.w.localStorage.getItem("brainstorm:x.html:v1")).dec[1].note).toBe("half of a long note, finished")
    expect(p.w.brainstormAnswers()).toContain("**2. Second?** C")
  })

  test("P2 a change that cannot be patched safely (a card reworded) falls back to a reload once they are idle, and touches nothing before", async () => {
    const { p, next } = await reactive(RSRC("Same text."), RSRC("Same text.", "Pick one now?"))
    await next()
    expect(p.d.querySelector('.dec[data-d="1"] h3').textContent).toContain("Pick one?")
    expect(p.reloads.length).toBeGreaterThan(0)
  })

  test("P3 pins, taken marks and the tray are redrawn after a patch", async () => {
    const stored = { dec: { 1: { note: "keep" } }, pins: [{ id: "p1", a: { z: "z2", zk: "notes", i: 1 }, where: "Notes", label: "Alpha text of the notes zone.", text: "on the paragraph" }], taken: { "d:Pick one?": "keep" } }
    const { p, next } = await reactive(RSRC("Alpha text of the notes zone."), RSRC("Alpha text of the notes zone, with more."), { stored: { "brainstorm:x.html:v1": stored } })
    expect(p.d.querySelector('.dec[data-d="1"] .takenmark') === null).toBe(false)
    await next()
    expect(p.d.querySelector('.dec[data-d="1"] .takenmark') === null).toBe(false)
    expect(p.d.querySelectorAll(".pin")).toHaveLength(1)
    expect(p.d.querySelector("#z1").textContent).toContain("with more")
    expect(p.reloads).toHaveLength(0)
  })

  test("P4 a zone the patch removes sends its pins to the tray at once", async () => {
    const stored = { pins: [{ id: "p1", a: { z: "z1", zk: "notes", i: 1 }, where: "Notes", label: "Alpha text of the notes zone.", text: "on the paragraph" }] }
    const { p, next } = await reactive(RSRC("Alpha text of the notes zone."), BSRC, { stored: { "brainstorm:x.html:v1": stored } })
    expect(p.d.getElementById("pinTray") === null).toBe(true)
    await next()
    expect(p.d.querySelector("#z1 h2").textContent).toContain("Calls")
    expect(p.d.getElementById("pinTray") === null).toBe(false)
    expect(p.d.getElementById("pinTray").textContent).toContain("Notes")
    expect(p.reloads).toHaveLength(0)
  })

  test("P5 every authored sticky takes the new text, even one an older page stored an edit for, and none shows up as an edit", async () => {
    const S = (a: string, b: string) => RSRC("Same.").replace("## Calls {wide}", "```board-stickies\n- title: One\n  body: \"" + a + "\"\n  kind: risk\n- title: Two\n  body: \"" + b + "\"\n  kind: habit\n```\n\n## Calls {wide}")
    const first = compile(S("first body", "second body"))
    const byTitle = Object.fromEntries([...first.matchAll(/data-k="([^"]+)" data-kind="[a-z]+"><b class="t">(One|Two)<\/b>/g)].map((m) => [m[2]!, m[1]!]))
    const keys = [byTitle.One!, byTitle.Two!]
    expect(keys.every(Boolean)).toBe(true)
    const { p, next } = await reactive(S("first body", "second body"), S("first body CHANGED", "second body CHANGED"), { stored: { "brainstorm:x.html:v1": { notes: { [keys[1]!]: "<b class=\"t\">Two</b> my own words" } } } })
    await next()
    const t = (k: string) => p.d.querySelector(`.sticky[data-k="${k}"]`).textContent
    expect(t(keys[0]!)).toContain("first body CHANGED")
    expect(t(keys[1]!)).toContain("second body CHANGED")
    expect(t(keys[1]!)).not.toContain("my own words")
    const out = p.w.brainstormAnswers()
    expect(out).not.toContain("my own words")
    expect(out).not.toContain("### Stickies I edited")
    expect(out).not.toContain("first body CHANGED")
    expect(p.reloads).toHaveLength(0)
  })

  // Skills by "/": a fixture skills folder, named by NICEBOARD_SKILLS_DIR.
  function skillsDir() {
    const root = mkdtempSync(join(tmpdir(), "skills-")), real = mkdtempSync(join(tmpdir(), "skill-real-"))
    const put = (dir: string, fm: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "SKILL.md"), `---\n${fm}\n---\n\nSECRET BODY\n`) }
    put(join(root, "Fixture"), 'name: Fixture\ncategory: secret-category\ndescription: "Does the fixture thing. USE WHEN fixture, test"\nargument-hint: [Secret]')
    put(join(root, "Hidden"), "name: Hidden\ndescription: not for anyone\nuser-invocable: false")
    put(join(root, "Nice"), "name: Nice\ndescription: >\n  A folded\n  description. USE WHEN nice")
    put(real, "name: Linked\ndescription: through a symlink")
    symlinkSync(real, join(root, "Linked"))
    mkdirSync(join(root, "NoSkill"))
    return root
  }
  const withSkills = async (fn: (root: string) => Promise<void> | void) => {
    const prev = process.env.NICEBOARD_SKILLS_DIR, root = skillsDir()
    process.env.NICEBOARD_SKILLS_DIR = root
    try { await fn(root) } finally { if (prev === undefined) delete process.env.NICEBOARD_SKILLS_DIR; else process.env.NICEBOARD_SKILLS_DIR = prev }
  }

  test("K1 /live/skills lists the skills of the folder by name and one-line description, and nothing else, behind the guard", async () => {
    await withSkills(async () => {
      const dir = fixture()
      const s = serve(dir, 0)
      const base = `http://127.0.0.1:${s.port}`
      try {
        const r = await fetch(`${base}/live/skills`, { headers: { origin: base } })
        const body = await r.text()
        expect(JSON.parse(body).skills).toEqual([
          { name: "Fixture", description: "Does the fixture thing." },
          { name: "Linked", description: "through a symlink" },
          { name: "Nice", description: "A folded description." },
        ])
        expect(body).not.toContain("SECRET")
        expect(body).not.toContain("secret-category")
        expect((await fetch(`${base}/live/skills`, { headers: { origin: "https://evil.example" } })).status).toBe(403)
        expect((await fetch(`${base}/live/skills`, { headers: { host: `rebind.example:${s.port}` } })).status).toBe(403)
      } finally {
        s.stop(true)
      }
    })
  })

  test("K2 a chat message holding /<Name> of an installed skill as a word, at its start or later, is marked on the tail line; other messages are not", async () => {
    await withSkills(async () => {
      const dir = fixture()
      const s = serve(dir, 0)
      const base = `http://127.0.0.1:${s.port}`
      try {
        const chat = (t: string, kind = "chat") => fetch(`${base}/live/send?${kind === "chat" ? "kind=chat&" : ""}f=x.html`, { method: "POST", body: t })
        await chat("/Fixture do the thing\nwith two lines")
        await chat("/Unknown something")
        await chat("a plain /Fixture mention")
        await chat("/Fixture as a send", "send")
        await chat("run /Fixture, then stop")
        const lines = drain(dir)
        expect(lines[0]).toMatch(/^CHAT \d\d:\d\d:\d\d x\.html 2 lines skill=Fixture$/)
        expect(lines[1]).toBe("MORE /Fixture do the thing")
        const heads = lines.filter((l) => /^(CHAT|SEND) /.test(l))
        expect(heads).toHaveLength(5)
        // a mention later in the message counts too, punctuation after it included; a send never does
        expect(heads.filter((l) => l.includes("skill="))).toHaveLength(3)
        expect(heads[4]).toMatch(/ skill=Fixture$/)
        expect(heads[2]).toMatch(/ skill=Fixture$/)
      } finally {
        s.stop(true)
      }
    })
  })

  test("K3 typing / in the drawer chat lists the skills filtered as they type, the keys pick one, and the pick is inserted as /<Name> ", async () => {
    const list = [{ name: "Niceboard", description: "boards" }, { name: "Nix", description: "nixos" }, { name: "Git", description: "version control" }, { name: "Knowledge", description: "the archive" }]
    const posted: string[] = []
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u, init) => { if (init?.method === "POST") posted.push(u); return u.startsWith("/live/skills") ? { skills: list } : undefined } })
    const ta = p.d.querySelector("#liveChat textarea")
    const type = async (v: string) => { ta.value = v; ta.dispatchEvent(new p.w.Event("input", { bubbles: true })); await p.settle() }
    const names = () => [...p.d.querySelectorAll("#liveSkills li b")].map((b: any) => b.textContent)
    await type("hello")
    expect(p.d.getElementById("liveSkills") === null).toBe(true)
    await type("/")
    expect(names()).toEqual(["/Niceboard", "/Nix", "/Git", "/Knowledge"])
    await type("/ni")
    expect(names()).toEqual(["/Niceboard", "/Nix"])
    expect(p.d.querySelector("#liveSkills li span").textContent).toBe("boards")
    const key = (k: string) => { const e = new p.w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); ta.dispatchEvent(e); return e }
    key("ArrowDown")
    expect(p.d.querySelectorAll("#liveSkills li")[1].className).toBe("on")
    key("ArrowUp")
    key("Escape")
    expect(p.d.getElementById("liveSkills").hidden).toBe(true)
    await type("/ni")
    key("ArrowDown")
    const enter = key("Enter")
    expect(enter.defaultPrevented).toBe(true)
    expect(ta.value).toBe("/Nix ")
    expect(p.d.getElementById("liveSkills").hidden).toBe(true)
    expect(posted.filter((u) => u.startsWith("/live/send"))).toEqual([])
    // once a space follows the name the list stays closed
    await type("/Nix and more")
    expect(p.d.getElementById("liveSkills").hidden).toBe(true)
    await type("/kn")
    key("Tab")
    expect(ta.value).toBe("/Knowledge ")
    // with the list closed, the chat sends on Enter and Shift+Enter is a new line
    await type("a message ")
    const shift = new p.w.KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }); ta.dispatchEvent(shift)
    expect(shift.defaultPrevented).toBe(false)
    expect(key("Enter").defaultPrevented).toBe(true)
    // Ctrl+K opens the drawer with the cursor in the chat
    const ck = new p.w.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }); p.d.dispatchEvent(ck)
    expect(ck.defaultPrevented).toBe(true)
    expect(p.d.getElementById("liveSay").classList.contains("open")).toBe(true)
  })

  // Round 3
  const stateOf3 = (dir: string) => JSON.parse(readFileSync(join(dir, "x.state.json"), "utf8"))
  const editNote = (p: any, text: string) => {
    const ta = p.d.querySelector('.dec[data-d="1"] textarea')
    ta.value = text
    ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
  }

  test("Q1 a state over 64 KiB is pushed without keepalive, a small one with it, and a refused push says the server copy was not kept", async () => {
    const pushes: { keepalive: unknown; len: number }[] = []
    let fail = false
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u, init) => {
      if (u.startsWith("/live/state") && init?.method === "POST") { pushes.push({ keepalive: init.keepalive, len: String(init.body).length }); return fail ? { __fail: 413 } : { ok: true } }
      return undefined
    } })
    editNote(p, "small")
    await Bun.sleep(60)
    editNote(p, "x".repeat(70_000))
    await Bun.sleep(60)
    expect(pushes.map((x) => x.keepalive)).toEqual([true, false])
    expect(pushes[1]!.len).toBeGreaterThan(65_536)
    expect(p.d.querySelectorAll("#liveToasts .t")).toHaveLength(0)
    fail = true
    editNote(p, "x".repeat(70_001))
    await Bun.sleep(60)
    expect(p.d.querySelector("#liveToasts .t").textContent).toContain("server copy not kept, the server refused it (413)")
  })

  test("Q2 a patch does not tear down the tray while they type in it", async () => {
    const stored = { pins: [{ id: "p1", a: { z: "z9", zk: "gone-zone", i: 0 }, where: "Gone", label: "old", text: "lost pin" }] }
    const { p, next } = await reactive(RSRC("Alpha text."), RSRC("Beta text."), { stored: { "brainstorm:x.html:v1": stored } })
    const ta = p.d.querySelector("#pinTray textarea")
    expect(ta === null).toBe(false)
    ta.focus()
    ta.value = "lost pin, being edited"
    ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    await next()
    expect(p.d.querySelector("#z1").textContent).toContain("Beta text.")
    expect(p.d.querySelector("#pinTray textarea") === ta).toBe(true)
    expect(p.d.activeElement === ta).toBe(true)
    expect(ta.value).toBe("lost pin, being edited")
  })

  test("Q3 copy my answers says how many received items it holds back, shift gives everything, and held-back items alone are nothing to send", async () => {
    const K = "brainstorm:x.html:v1"
    const stored = { dec: { 1: { note: "an old note" } }, pins: [{ id: "p1", a: { z: "z1", key: "d:2" }, where: "Calls", label: "Second?", text: "an old pin" }], taken: { "d:Pick one?": "an old note", "p:p1": "an old pin" } }
    const posted: string[] = []
    const p = await page(compile(BSRC), { listeners: listening, stored: { [K]: stored }, fetch: (u, init) => { if (init?.method === "POST") posted.push(u); return undefined } })
    const out = p.w.brainstormAnswers()
    expect(out).not.toContain("an old note")
    expect(out).toContain("Already received, not repeated: 2")
    const everything = p.w.brainstormAnswers(true)
    expect(everything).toContain("an old note")
    expect(everything).toContain("an old pin")
    expect(everything).not.toContain("Already received")
    p.d.getElementById("liveSend").click()
    await p.settle()
    expect(posted.filter((u) => u.startsWith("/live/send"))).toEqual([])
  })

  test("Q5 a load that moves picks to new cards stamps the state, so an older tab stops saving over it", () => {
    const K = "brainstorm:x.html:v1"
    return page(compile(BSRC), { listeners: listening, stored: { [K]: { savedAt: "2026-10-15T08:00:00.000Z", dec: { 1: { pick: "gone option", note: "n" } } }, [K + ":cards"]: { 1: "A question that no longer exists?" } } }).then((p) => {
      const st = JSON.parse(p.w.localStorage.getItem(K))
      expect(st.savedAt > "2026-10-15T08:00:00.000Z").toBe(true)
      expect(st.orphans.map((o: any) => o.q)).toContain("A question that no longer exists?")
    })
  })

  test("Q4 a stored edit of an authored sticky is ignored (no tray, no export), and the server copy's export carries sketch text but no edited stickies", () => {
    const K = "brainstorm:x.html:v1"
    return page(compile(BSRC), { listeners: listening, stored: { [K]: { notes: { gonekey: "<b>Old title</b> my own words" } } } }).then((p) => {
      expect(p.d.getElementById("pinTray")).toBeNull()
      expect(p.w.brainstormAnswers()).not.toContain("my own words")
      const out = exportState(BOARD, { at: "t", state: { notes: { k1: "<b>Title</b> edited text" }, scenes: { s1: { elements: [{ id: "a", text: "board text" }, { id: "b", text: "a new label" }] } }, base: { s1: { a: "board text" } } } })
      expect(out).not.toContain("### Stickies I edited")
      expect(out).not.toContain("edited text")
      expect(out).toContain("### What I sketched on s1")
      expect(out).toContain("- a new label")
      expect(out).not.toContain("- board text")
    })
  })

  test("Q5 a state that differs only by savedAt adds nothing to the history, and a long history is trimmed by age, keeping every recent snapshot", () => {
    const dir = fixture()
    saveState(dir, "x.html", J({ dec: { 1: { note: "same" } }, savedAt: "a" }))
    saveState(dir, "x.html", J({ dec: { 1: { note: "same" } }, savedAt: "b" }))
    expect(readFileSync(join(dir, "x.state-history.jsonl"), "utf8").trim().split("\n")).toHaveLength(1)
    const h = join(dir, "x.state-history.jsonl")
    rmSync(h)
    const old = new Date(Date.now() - 60 * 86400_000).toISOString(), recent = new Date(Date.now() - 3600_000).toISOString()
    for (let i = 0; i < 90; i++) appendFileSync(h, JSON.stringify({ at: old, state: { pad: "o".repeat(100_000), i } }) + "\n")
    for (let i = 0; i < 150; i++) appendFileSync(h, JSON.stringify({ at: recent, state: { i } }) + "\n")
    saveState(dir, "x.html", J({ dec: { 1: { note: "changed" } }, savedAt: "c" }))
    const lines = readFileSync(h, "utf8").trim().split("\n").map((l) => JSON.parse(l))
    expect(lines).toHaveLength(151)
    expect(lines.every((l) => l.at >= recent)).toBe(true)
  })

  test("Q6 Reset empties the server copy too, so the restore bar does not offer the cleared answers back", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      const p = await page(compile(BSRC), { listeners: listening, raw: (u, init) => fetch(base + u, init) })
      editNote(p, "words to clear")
      await Bun.sleep(150)
      expect(stateOf3(dir).state.dec["1"].note).toBe("words to clear")
      p.d.getElementById("reset").click()
      await Bun.sleep(150)
      expect(p.w.localStorage.getItem(KEY)).toBeNull()
      expect(stateOf3(dir).state.dec).toBeUndefined()
      const again = await page(compile(BSRC), { listeners: listening, raw: (u, init) => fetch(base + u, init) })
      expect(again.d.getElementById("liveRestore") === null).toBe(true)
    } finally {
      s.stop(true)
    }
  })

  test("Q7 moved cards are marked taken like notes and pins: not sent again, not something to send", async () => {
    const K = "brainstorm:x.html:v1"
    let received = ""
    const posted: string[] = []
    const p = await page(compile(BSRC), { listeners: listening, stored: { [K]: { orphans: [{ q: "Old question?", pick: "X", note: "kept words", why: "question" }] } }, fetch: (u, init) => { if (init?.method === "POST") posted.push(u); return u.startsWith("/live/received") ? { at: received } : undefined } })
    expect(p.w.brainstormAnswers()).toContain("Cards whose question or answer changed")
    p.d.getElementById("liveSend").click()
    await p.settle()
    expect(posted.filter((u) => u.startsWith("/live/send"))).toHaveLength(1)
    received = new Date(Date.now() + 5000).toISOString()
    await p.tick()
    const out = p.w.brainstormAnswers()
    expect(out).not.toContain("Cards whose question or answer changed")
    expect(out).toContain("Already received, not repeated: 1")
    expect(p.w.brainstormAnswers(true)).toContain("kept words")
    expect(JSON.parse(p.w.localStorage.getItem(K)).orphans).toHaveLength(1)
    // pressing Send again has nothing new
    await Bun.sleep(5)
    p.d.getElementById("liveSend").click()
    await p.settle()
    expect(posted.filter((u) => u.startsWith("/live/send"))).toHaveLength(1)
  })

  test("Q8 a plain page is no board for /live/, and a body over the server cap is refused before it is read", async () => {
    const dir = fixture()
    writeFileSync(join(dir, "x.plain.html"), "<html><body>plain</body></html>")
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      expect((await fetch(`${base}/live/state?f=x.plain.html`, { method: "POST", body: J({ a: 1 }) })).status).toBe(404)
      expect(existsSync(join(dir, "x.state.json"))).toBe(false)
      expect((await fetch(`${base}/live/send?f=x.html`, { method: "POST", body: "y".repeat(3 * 1024 * 1024) })).status).toBe(413)
      expect((await fetch(`${base}/live/send?f=x.html`, { method: "POST", body: "small" })).ok).toBe(true)
    } finally {
      s.stop(true)
    }
  })

  // Round 4
  test("V1 Reset under ?ephemeral touches nothing stored: not this browser's copy, not the server's", async () => {
    const dir = fixture()
    saveState(dir, "x.html", J({ dec: { 1: { note: "the real words" } }, savedAt: "a" }))
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    const posts: string[] = []
    try {
      const real = J({ dec: { 1: { note: "the real words" } }, savedAt: "a" })
      const p = await page(compile(BSRC), { listeners: listening, search: "?ephemeral", stored: { [KEY]: real }, raw: (u, init) => { if (init?.method === "POST") posts.push(u); return fetch(base + u, init) } })
      p.d.getElementById("reset").click()
      await Bun.sleep(100)
      expect(p.w.localStorage.getItem(KEY)).toBe(real)
      expect(posts.filter((u) => u.startsWith("/live/state"))).toEqual([])
      expect(stateOf3(dir).state.dec["1"].note).toBe("the real words")
      expect(p.reloads).toHaveLength(1)
    } finally {
      s.stop(true)
    }
  })

  test("V2 keepalive is chosen by the bytes of the state, not its characters", async () => {
    const pushes: unknown[] = []
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u, init) => { if (u.startsWith("/live/state") && init?.method === "POST") { pushes.push(init.keepalive); return { ok: true } } return undefined } })
    editNote(p, "x".repeat(40_000))
    await Bun.sleep(60)
    const emoji = "😀".repeat(20_000), accents = "é".repeat(35_000)
    editNote(p, emoji)
    await Bun.sleep(60)
    editNote(p, accents)
    await Bun.sleep(60)
    // 40,000 characters of ASCII are 40 KB; the same count of characters in emoji or accents is over 64 KiB
    expect(emoji.length).toBeLessThan(60_000)
    expect(accents.length).toBeLessThan(60_000)
    expect(pushes).toEqual([true, false, false])
  })

  test("V3 the age trim keeps the last 20 snapshots whatever their age, and a size bound in bytes caps the rest", () => {
    const dir = fixture()
    const h = join(dir, "x.state-history.jsonl")
    const old = (n: number) => new Date(Date.now() - (60 + n) * 86400_000).toISOString()
    for (let i = 0; i < 25; i++) appendFileSync(h, JSON.stringify({ at: old(25 - i), state: { pad: "o".repeat(400_000), i } }) + "\n")
    saveState(dir, "x.html", J({ dec: { 1: { note: "empty after a reset" } }, savedAt: "z" }))
    const lines = readFileSync(h, "utf8").trim().split("\n").map((l) => JSON.parse(l))
    expect(lines).toHaveLength(20)
    expect(lines[0].state.i).toBe(6)
    expect(lines.at(-1).state.dec["1"].note).toBe("empty after a reset")
    // recent snapshots past twice the cap: oldest go first, by bytes, never below 20
    rmSync(h)
    const recent = new Date(Date.now() - 3600_000).toISOString()
    for (let i = 0; i < 60; i++) appendFileSync(h, JSON.stringify({ at: recent, state: { pad: "r".repeat(400_000), i } }) + "\n")
    saveState(dir, "x.html", J({ dec: { 1: { note: "newest" } }, savedAt: "y" }))
    const text = readFileSync(h, "utf8")
    const kept = text.trim().split("\n").map((l) => JSON.parse(l))
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(16_000_000 + 1_000)
    expect(kept.length).toBeGreaterThanOrEqual(20)
    expect(kept.length).toBeLessThan(61)
    expect(kept.at(-1).state.dec["1"].note).toBe("newest")
    expect(kept[0].state.i).toBeGreaterThan(0)
  })

  test("Y1 a facts page's reply is part of the server copy: it is exported, and counts as content to restore", async () => {
    const out = exportState(BOARD, { at: "t", state: { reply: { r1: "Hi Ceri,\n\nthe words I wrote.  \n" } } })
    expect(out).toContain("### My reply (r1)")
    expect(out).toContain("the words I wrote.")
    const snap = { at: "2026-10-12T21:00:00.000Z", state: { reply: { r1: "only a reply" }, savedAt: "2026-10-12T21:00:00.000Z" } }
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/state") ? snap : undefined) })
    expect(p.d.getElementById("liveRestore") === null).toBe(false)
  })
})

describe("say names a board page", () => {
  test("a folder or a --board flag is refused, a page passes", async () => {
    const { boardArgError } = await import("./Live.ts")
    expect(boardArgError(".local/forge", ["--board", "pr382.html", "hi"])).toMatch(/not a board page/)
    expect(boardArgError(".", ["hi"])).toMatch(/not a board page/)
    expect(boardArgError(".local/forge/pr382.html", ["--board", "x"])).toMatch(/not a board page/)
    expect(boardArgError(".local/forge/pr382.html", ["hi"])).toBeNull()
    expect(boardArgError("notes.md", ["hi"])).toBeNull()
  })
})
