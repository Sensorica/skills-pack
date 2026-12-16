import { PLACE_JS } from "./shared/place.ts"
import { DIALOG_JS } from "./shared/dialog.ts"
import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import type { Run } from "./shared/linkpreview.ts"
import { buildRequirements } from "./requirements/Requirements.ts"
import { answerOn, askError, askOn, cards, drain, liveCards, liveResponse, event, exportState, inject, inside, listeners, markTaken, realInside, contextOf, statuslineOf, transcriptOf, windowSize, receivedAt, saveState, serve, skills, STALE_MS, stateOf, STATE_MAX, takenOf, WHO_JS, boardFile, listBoards } from "./Live.ts"
import { drawerGate } from "./shared/drawer-secret.ts"
// a test never reads or creates the real secret in the user's state directory (myrepo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
// the temp secret file does not outlive the test process
process.on("exit", () => { try { rmSync(process.env.NICEBOARD_DRAWER_SECRET_FILE!, { force: true }) } catch { /* already gone */ } })
// These tests exercise the endpoints directly, not the served page that carries the secret (Live.drawer-secret.test.ts covers that).
drawerGate.enforce = false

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

  test("P1 a board one folder down (forge/pr<N>/) is served, listed, answered and redirected to; its own files stay in its folder; a dotted folder is never searched", async () => {
    const dir = mkdtempSync(join(tmpdir(), "live-"))
    mkdirSync(join(dir, "pr320")); writeFileSync(join(dir, "pr320", "pr320.html"), BOARD)
    mkdirSync(join(dir, "queues")); writeFileSync(join(dir, "queues", "q.html"), BOARD)
    mkdirSync(join(dir, "pr320", "pr320.hl")); writeFileSync(join(dir, "pr320", "pr320.hl", "a.html"), "x")
    mkdirSync(join(dir, "old.code")); writeFileSync(join(dir, "old.code", "z.html"), BOARD)
    expect(boardFile(dir, "pr320.html")).toBe(join(dir, "pr320", "pr320.html"))
    expect(boardFile(dir, "z.html")).toBeNull()
    // a dangling link at the top hides nothing; a plain-named link leading out of the folder is never searched
    symlinkSync(join(dir, "gone"), join(dir, "dangling"))
    const out = mkdtempSync(join(tmpdir(), "out-")); writeFileSync(join(out, "evil.html"), BOARD); symlinkSync(out, join(dir, "away"))
    expect(boardFile(dir, "pr320.html")).toBe(join(dir, "pr320", "pr320.html"))
    expect(boardFile(dir, "evil.html")).toBeNull()
    // a name at the top and in a folder (a half-done migration) is refused, not guessed
    writeFileSync(join(dir, "q.html"), BOARD)
    expect(boardFile(dir, "q.html")).toBeNull()
    rmSync(join(dir, "q.html"))
    expect(listBoards(dir)).toEqual(["pr320/pr320.html", "queues/q.html"])
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      expect(await (await fetch(`${base}/pr320/pr320.html`)).text()).toContain("Send to Claude")
      const moved = await fetch(`${base}/pr320.html?ephemeral`, { redirect: "manual" })
      expect(moved.status).toBe(302)
      expect(moved.headers.get("location")).toBe("/pr320/pr320.html?ephemeral")
      expect(await (await fetch(`${base}/`)).text()).toContain('href="/pr320/pr320.html"')
      expect((await fetch(`${base}/live/send?f=pr320.html`, { method: "POST", body: "ok" })).ok).toBe(true)
      expect(readFileSync(join(dir, "pr320", "pr320.answers.md"), "utf8")).toBe("ok")
      expect(existsSync(join(dir, "pr320.answers.md"))).toBe(false)
      expect(drain(dir)[0]).toMatch(/^SEND .* pr320\.html 1 lines$/)
      const say = Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "say", join(dir, "pr320", "pr320.html"), "Got", "it"])
      expect(say.exitCode).toBe(0)
      expect((await (await fetch(`${base}/live/replies?f=pr320.html`)).json()).map((r: { text: string }) => r.text)).toEqual(["Got it"])
      // a question asked on a board one folder down is answerable there
      const q = askOn(join(dir, "pr320"), "pr320.html", { header: "H", question: "Q?", options: [{ label: "a" }, { label: "b" }] })
      const ans = await fetch(`${base}/live/answer?f=pr320.html`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: q.id, picks: ["a"] }) })
      expect(await ans.json()).toEqual({ ok: true })
      expect(readFileSync(join(dir, "pr320", "pr320.replies.jsonl"), "utf8")).toContain('"kind":"answer"')
      expect(existsSync(join(dir, "pr320.replies.jsonl"))).toBe(false)
      expect(saveState(dir, "pr320.html", JSON.stringify({ a: 1 }))).toBe(true)
      expect(existsSync(join(dir, "pr320", "pr320.state.json"))).toBe(true)
      expect(markTaken(dir, "pr320.html", "d1", "done")).toBe("d:Who is it for?")
      expect(existsSync(join(dir, "pr320", "pr320.taken.json"))).toBe(true)
      // async: a blocking spawn would hold this process's server while url pings it
      const fromQueue = await fetch(`${base}/queues/pr320.html`, { redirect: "manual" })
      expect(fromQueue.headers.get("location")).toBe("/pr320/pr320.html")
      // say and status by a bare name, from the served folder, land beside the board, where the page reads them
      const bare = Bun.spawnSync(["bun", join(import.meta.dir, "Live.ts"), "status", "pr320.html", "busy"], { cwd: dir, env: { ...process.env } })
      expect(bare.exitCode).toBe(0)
      expect(existsSync(join(dir, "pr320", "pr320.status.json"))).toBe(true)
      expect(existsSync(join(dir, "pr320.status.json"))).toBe(false)
      const url = Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "url", dir, "pr320.html"], { stdout: "pipe", env: { ...process.env } })
      expect((await new Response(url.stdout).text()).trim()).toBe(`${base}/pr320/pr320.html`)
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

  test("G1 /live/grep runs git grep on the board's .code worktree: fixed string, case and whole word by option, capped, with the cap stated", async () => {
    const dir = mkdtempSync(join(tmpdir(), "live-"))
    mkdirSync(join(dir, "pr9")); writeFileSync(join(dir, "pr9", "pr9.html"), BOARD)
    const code = join(dir, "pr9", "pr9.code"); mkdirSync(join(code, "src"), { recursive: true })
    writeFileSync(join(code, "src", "a.ts"), "const Needle = 1\nneedle.call(a.b)\nneedles()\n")
    writeFileSync(join(code, "notes.md"), "a.b( is not a regex\n")
    writeFileSync(join(code, "big.txt"), Array.from({ length: 600 }, (_, i) => `row ${i} bulk`).join("\n") + "\n")
    const git = (...a: string[]) => Bun.spawnSync(["git", "-C", code, "-c", "user.email=t@t", "-c", "user.name=t", ...a])
    git("init", "-q"); git("add", "."); git("commit", "-q", "-m", "x")
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    const grep = async (q: string, extra = "") => (await fetch(`${base}/live/grep?f=pr9.html&q=${encodeURIComponent(q)}${extra}`)).json() as Promise<{ hits: { path: string; line: number; text: string }[]; capped: boolean; cap: number }>
    try {
      const loose = await grep("needle")
      expect(loose.hits.filter((h) => h.path === "src/a.ts").map((h) => h.line)).toEqual([1, 2, 3])
      expect((await grep("needle", "&case=1")).hits.map((h) => h.line)).toEqual([2, 3])
      expect((await grep("needle", "&word=1")).hits.map((h) => h.line)).toEqual([1, 2])
      // a fixed string: the dots and the paren are literal, a leading dash is a pattern, not an option
      expect((await grep("a.b(")).hits).toEqual([{ path: "notes.md", line: 1, text: "a.b( is not a regex" }])
      expect((await grep("-e")).hits).toEqual([])
      const big = await grep("bulk")
      expect(big.hits.length).toBe(500); expect(big.capped).toBe(true); expect(big.cap).toBe(500)
      expect((await grep("nomatchanywhere")).capped).toBe(false)
      expect((await fetch(`${base}/live/grep?f=pr9.html&q=`)).status).toBe(400)
    } finally {
      s.stop(true)
    }
  })

  test("G2 /live/grep refuses a board outside the served folder, a .code that leads out of it, and another site's Origin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "live-"))
    mkdirSync(join(dir, "pr9")); writeFileSync(join(dir, "pr9", "pr9.html"), BOARD)
    const out = mkdtempSync(join(tmpdir(), "out-")); writeFileSync(join(out, "secret.txt"), "needle\n")
    Bun.spawnSync(["git", "-C", out, "init", "-q"]); Bun.spawnSync(["git", "-C", out, "add", "."]); Bun.spawnSync(["git", "-C", out, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "x"])
    symlinkSync(out, join(dir, "pr9", "pr9.code"))
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      expect((await fetch(`${base}/live/grep?f=${encodeURIComponent("../pr9.html")}&q=needle`)).status).toBe(404)
      expect((await fetch(`${base}/live/grep?f=nope.html&q=needle`)).status).toBe(404)
      expect((await fetch(`${base}/live/grep?f=pr9.html&q=needle`)).status).toBe(404)
      rmSync(join(dir, "pr9", "pr9.code"))
      expect((await fetch(`${base}/live/grep?f=pr9.html&q=needle`)).status).toBe(404)
      // control: a real worktree inside the folder answers, so the refusals above are the guards and not a missing route
      const code = join(dir, "pr9", "pr9.code"); mkdirSync(code); writeFileSync(join(code, "in.txt"), "needle\n")
      Bun.spawnSync(["git", "-C", code, "init", "-q"]); Bun.spawnSync(["git", "-C", code, "add", "."]); Bun.spawnSync(["git", "-C", code, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "x"])
      const ok = await fetch(`${base}/live/grep?f=pr9.html&q=needle`)
      expect(ok.status).toBe(200)
      expect((await ok.json()).hits).toEqual([{ path: "in.txt", line: 1, text: "needle" }])
      expect((await fetch(`${base}/live/grep?f=pr9.html&q=needle`, { headers: { origin: "https://evil.example" } })).status).toBe(403)
      expect((await fetch(`${base}/live/grep?f=pr9.html&q=needle`, { headers: { host: `rebind.example:${s.port}` } })).status).toBe(403)
    } finally {
      s.stop(true)
    }
  })

  test("U2a serve on a taken port exits with one line naming the port and --port=", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    try {
      const p = Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "serve", dir, `--port=${s.port}`], { stderr: "pipe", stdout: "pipe", env: { ...process.env } })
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
    const url = () => Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "url", dir, "x.html"], { stderr: "pipe", stdout: "pipe", env: { ...process.env } })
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

  test("L5c the drawer reads the status line's own figures: context and weekly limit, with their read time, never a guess (#740)", () => {
    const d = mkdtempSync(join(tmpdir(), "sl-"))
    const at = new Date(2026, 10, 23, 19, 5).toISOString(), resets = Date.UTC(2026, 10, 30, 19, 0) / 1000
    writeFileSync(join(d, "abc-1.json"), JSON.stringify({ at, model: "Opus", context: { pct: 42.6, window: 1000000, used: 425010 }, five_hour: { pct: 12, resets_at: null }, seven_day: { pct: 71, resets_at: resets } }))
    expect(statuslineOf("abc-1", d)).toEqual({ context: { used: 425010, window: 1000000, pct: 43 }, usage: { at, weekly: { pct: 71, resets: new Date(resets * 1000).toISOString() }, fiveHour: { pct: 12 } } })
    // a payload without limits or context: the reading is there, the figures are not invented
    writeFileSync(join(d, "abc-2.json"), JSON.stringify({ at, context: { pct: null, window: null, used: null }, five_hour: { pct: null }, seven_day: { pct: null } }))
    expect(statuslineOf("abc-2", d)).toEqual({ usage: { at } })
    expect(statuslineOf("missing", d)).toBeUndefined()
    expect(statuslineOf("../abc-1", d)).toBeUndefined()
    writeFileSync(join(d, "bad.json"), "{")
    expect(statuslineOf("bad", d)).toBeUndefined()

    const who = new Function(`${WHO_JS};return who`)() as (l: unknown[]) => { lines: string[] }
    const since = new Date(2026, 10, 23, 18, 0).toISOString(), wk = new Date(2026, 10, 30, 14, 0).toISOString()
    const line = who([{ label: "h", session: "s", cwd: "c", since, beat: since, context: { used: 425010, window: 1000000, pct: 43 }, usage: { at, weekly: { pct: 71, resets: wk }, fiveHour: { pct: 12 } } }]).lines[0]
    expect(line).toEndWith(", context 43% (425k of 1M), week 71% (resets Mon 14:00), 5h 12%, read 19:05")
    expect(who([{ label: "h", session: "s", cwd: "c", since, beat: since, usage: { at, weekly: { pct: 93 } } }]).lines[0]).toEndWith(", week 93%, read 19:05, close to the weekly limit")
    expect(who([{ label: "h", session: "s", cwd: "c", since, beat: since, usage: { at, fiveHour: { pct: 5 } } }]).lines[0]).toEndWith(", weekly limit unknown (not sent by the harness), 5h 5%, read 19:05")
    expect(who([{ label: "h", session: "s", cwd: "c", since, beat: since }]).lines[0]).toEndWith(", weekly limit unknown (no status line reading for this session)")
    // a percent without its token count is not worked back into tokens
    writeFileSync(join(d, "abc-3.json"), JSON.stringify({ at, context: { pct: 40, window: 1000000, used: null }, seven_day: { pct: "" } }))
    expect(statuslineOf("abc-3", d)).toEqual({ usage: { at } })
    rmSync(d, { recursive: true, force: true })
  })

  test("L5d a beat carrying usage is read back by listeners, a malformed one is dropped", () => {
    const d = mkdtempSync(join(tmpdir(), "lu-")), now = new Date().toISOString()
    mkdirSync(join(d, ".live", "listeners"), { recursive: true })
    writeFileSync(join(d, ".live", "listeners", "1.json"), JSON.stringify({ label: "a", session: "s", cwd: "c", since: now, beat: now, usage: { at: now, weekly: { pct: 50, resets: now } } }))
    writeFileSync(join(d, ".live", "listeners", "2.json"), JSON.stringify({ label: "b", session: "s", cwd: "c", since: now, beat: now, usage: { at: now, weekly: { pct: "lots" } } }))
    const got = listeners(d)
    expect(got.find((l) => l.label === "a")!.usage).toEqual({ at: now, weekly: { pct: 50, resets: now } })
    expect(got.find((l) => l.label === "b")!.usage).toEqual({ at: now })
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
    expect(two.lines[0]).toBe("myrepo · a9409a98: session a9409a98, started in myrepo, since 14:05, last beat 14:05:00, weekly limit unknown (no status line reading for this session)")
    const full = who([{ label: "pr", session: "s", cwd: "c", since, beat: since, context: { used: 850000, window: 1000000, pct: 85 } }])
    expect(full.short).toBe("listening: pr · 85%")
    expect(full.lines[0]).toEndWith(", context 85% (850k of 1M), time to /compact in the terminal, weekly limit unknown (no status line reading for this session)")
    expect(who([{ label: "pr", session: "s", cwd: "c", since, beat: since, context: { used: 107000 } }]).lines[0]).toEndWith(", context 107k used, weekly limit unknown (no status line reading for this session)")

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
    // the close button sits at the header's far end, after the listener pill
    expect(off.getElementById("liveWho").nextElementSibling?.classList.contains("x")).toBe(true)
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
    async function render(list: unknown[], conv: unknown[] = [], platform?: string) {
      const w = new Window({ url: "http://127.0.0.1/x.html" }) as any
      if (platform) Object.defineProperty(w.navigator, "platform", { value: platform, configurable: true })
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
    expect(off.getElementById("liveSend").title).toContain("(Ctrl+Shift+Enter)")
    // on macOS the button and its tooltip name the Cmd form
    const mac = await render([], [], "MacIntel")
    expect(mac.querySelector("#liveSend kbd").textContent).toBe("Cmd+Shift+Enter")
    expect(mac.getElementById("liveSend").title).toContain("(Cmd+Shift+Enter)")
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
  const GL = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  async function page(compiled: string, o: { version?: string; listeners?: unknown[]; conv?: unknown[]; fetch?: (u: string, init?: any) => unknown; raw?: (u: string, init?: any) => Promise<any>; search?: string; stored?: Record<string, unknown>; seed?: { at: string; state: Record<string, unknown> }; blocked?: boolean } = {}) {
    const served = inject(compiled, "/d/x.html", o.version ?? "123", "/live/", o.seed ?? null)
    const runtime = compiled.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
    const script = served.slice(served.lastIndexOf("<script>(function(){var D=") + 8, served.lastIndexOf("</script>"))
    const w = new Window({ url: "http://127.0.0.1/x.html" }) as any
    w.document.write(served.replace(/<script[\s\S]*?<\/script>/g, ""))
    for (const [k, v] of Object.entries(o.stored ?? {})) w.localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v))
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    if (/BRAINSTORM_DRAWER=false/.test(compiled)) w.BRAINSTORM_DRAWER = false
    const timers: (() => void)[] = []
    const reloads: number[] = []
    const loc = { search: o.search ?? "", pathname: w.location.pathname, reload: () => reloads.push(1) }
    // the head script runs first, as in a browser, against the same storage
    // blocked: every touch of localStorage throws, as a private window or a blocked site can make it
    const LS = o.blocked ? { getItem() { throw new Error("SecurityError") }, setItem() { throw new Error("SecurityError") }, removeItem() { throw new Error("SecurityError") } } : w.localStorage
    new Function("localStorage", "location", served.match(/<head><script>([\s\S]*?)<\/script>/)![1]!)(LS, loc)
    const calls: string[] = []
    w.BRAINSTORM_STATE_DELAY = 5
    const fetch = (u: string, init?: any) => {
      calls.push(u)
      if (o.raw) return o.raw(u, init)
      const custom = o.fetch?.(u, init)
      const body = custom !== undefined ? custom : u.startsWith("/live/listeners") ? { listeners: o.listeners ?? [], staleMs: STALE_MS } : u.startsWith("/live/replies") ? (o.conv ?? []) : u.startsWith("/live/send") ? { at: new Date().toISOString() } : u.startsWith("/live/taken") ? {} : { at: "" }
      return Promise.resolve({ ok: !(body as any)?.__fail, status: (body as any)?.__fail ?? 200, json: () => Promise.resolve(body), text: () => Promise.resolve(typeof body === "string" ? body : "123") })
    }
    new Function("window", "document", PLACE_JS + "\n" + DIALOG_JS)(w, w.document) // ERRS_HTML carries both ahead of the runtime in a real page
    new Function(...GL, runtime)(...GL.map((k) => (k === "window" ? w : k === "location" ? loc : k === "localStorage" ? LS : w[k])))
    if (o.blocked) Object.defineProperty(w, "localStorage", { configurable: true, get() { throw new Error("SecurityError") } })
    new Function("window", "document", "location", "localStorage", "fetch", "setInterval", script)(w, w.document, loc, LS, fetch, (f: () => void) => (timers.push(f), 0))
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

  test("F2b the reset hook hands back the post that empties the server's copy, so a page can reload after it and not before", async () => {
    let answer!: (r: unknown) => void
    const posted = new Promise((r) => { answer = r })
    const p = await page(compile(BSRC), {
      listeners: listening,
      raw: (u, init) => (u.startsWith("/live/state") && init?.method === "POST" ? posted : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(u.startsWith("/live/listeners") ? { listeners: listening, staleMs: STALE_MS } : u.startsWith("/live/replies") ? [] : { at: "" }), text: () => Promise.resolve("123") })),
    })
    let emptied = false
    const r = p.w.brainstormOnReset()
    expect(typeof r?.then).toBe("function")
    r.then(() => { emptied = true })
    await p.settle()
    expect(emptied).toBe(false)
    answer({ ok: true, status: 200 })
    await p.settle()
    expect(emptied).toBe(true)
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

  // myrepo#811: a served page of any template, scripts run as a browser does (classic ones in order, module ones after), with a scripted server.
  async function served(compiled: string, search: string) {
    const page = inject(compiled, "/d/x.html", "123")
    const w = new Window({ url: "http://127.0.0.1/x.html" + search }) as any
    w.document.write(page.replace(/<script[\s\S]*?<\/script>/g, ""))
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    const fetch = (u: string) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(u.startsWith("/live/listeners") ? { listeners: [] } : u.startsWith("/live/replies") ? [] : { at: "" }), text: () => Promise.resolve("123") })
    w.fetch = fetch
    const scripts = [...page.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => ({ mod: /type="module"/.test(m[1]!), code: m[2]! }))
    const GL2 = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator", "fetch", "setInterval", "setTimeout"]
    const vals = GL2.map((k) => (k === "fetch" ? fetch : k === "setInterval" ? () => 0 : k === "setTimeout" ? () => 0 : k === "window" ? w : w[k]))
    for (const sc of [...scripts.filter((x) => !x.mod), ...scripts.filter((x) => x.mod)]) { try { new Function(...GL2, sc.code)(...vals) } catch { /* a script of the page that needs more of a browser than happy-dom */ } }
    for (let i = 0; i < 8; i++) await Promise.resolve()
    await Bun.sleep(0)
    return { w, d: w.document as any }
  }
  const REQ = "---\ntemplate: requirements\n---\n# Reqs\n\n## G\n\n```board-requirements\n- id: P1\n  statement: A thing holds\n  falsifier: it does not\n  source: x\n  priority: must\n  kind: functional\n```\n"
  const requirements = () => buildRequirements(REQ, { out: join(tmp, "r.html"), source: "r.md" })

  test("E1 a requirements page opened ?ephemeral carries the badge, the frame class and the prefixed title; without it, none of the three", async () => {
    const on = await served(requirements(), "?ephemeral")
    expect(on.d.querySelectorAll(".eph-badge").length).toBe(1)
    expect(on.d.querySelector(".eph-badge").textContent).toContain("EPHEMERAL")
    expect(on.d.documentElement.classList.contains("ephemeral")).toBe(true)
    expect(on.d.title.startsWith("[ephemeral] ")).toBe(true)
    expect(on.d.querySelector("style") && [...on.d.querySelectorAll("style")].some((x: any) => /html\.ephemeral::after/.test(x.textContent))).toBe(true)
    const off = await served(requirements(), "")
    expect(off.d.querySelectorAll(".eph-badge").length).toBe(0)
    expect(off.d.documentElement.classList.contains("ephemeral")).toBe(false)
    expect(off.d.title.startsWith("[ephemeral]")).toBe(false)
  })

  test("E2 a brainstorm page opened ?ephemeral still has exactly one badge and one title prefix, whoever ran first", async () => {
    const on = await served(compile(BSRC), "?ephemeral")
    expect(on.d.querySelectorAll(".eph-badge").length).toBe(1)
    expect(on.d.title.match(/\[ephemeral\]/g)?.length).toBe(1)
    expect(on.d.documentElement.classList.contains("ephemeral")).toBe(true)
  })

  // the title already carrying an unread count in front of the prefix is not prefixed again, by the live layer or by BoardRuntime.js
  const counted = (html: string) => html.replace(/<title>([^<]*)<\/title>/, "<title>(3) [ephemeral] $1</title>")
  test("E3 a title that already reads (n) [ephemeral] keeps exactly one prefix, on a requirements page and on a brainstorm page", async () => {
    for (const html of [counted(requirements()), counted(compile(BSRC))]) {
      const on = await served(html, "?ephemeral")
      // updateBadge may drop the count (nothing is unread here); the prefix stays, once
      expect(on.d.title).toMatch(/^(\(3\) )?\[ephemeral\] /)
      expect(on.d.title.match(/\[ephemeral\]/g)?.length).toBe(1)
    }
  })

  // the check is served from inside a template literal, where an unescaped \[ephemeral\] turns into a one-letter class
  test("E4 a title that starts with a letter of 'ephemeral' is still prefixed", async () => {
    const on = await served(requirements().replace(/<title>([^<]*)<\/title>/, "<title>plan $1</title>"), "?ephemeral")
    expect(on.d.title).toBe("[ephemeral] plan Reqs")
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
      // a PR board's finding is named f<N>, as Live's send names it (U-A: `taken` refused f1 until 26 Oct)
      expect(markTaken(dir, "x.html", "f1", "folded into the finding")).toBe("f:f1")
      expect(takenOf(dir, "x.html")["f:f1"]!.text).toBe("folded into the finding")
      expect(run("f12", "answered").exitCode).toBe(0)
      expect(Object.keys(takenOf(dir, "x.html"))).toContain("f:f12")
      expect(run("fx!", "no").exitCode).toBe(2)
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
    const some = await page(compile(BSRC), { listeners: listening, fetch: (u: string) => (u.startsWith("/live/replies") ? [...conv] : undefined) })
    await some.tick()
    expect(some.d.getElementById("liveBusy").textContent).toMatch(/^Claude is .+…$/)
    const said = await page(compile(BSRC), { listeners: [], conv, fetch: (u) => (u.startsWith("/live/status") ? { at, text: "rebuilding" } : undefined) })
    await said.tick()
    expect(said.d.getElementById("liveBusy").textContent).toBe("Claude is rebuilding…")
  })

  test("R1 a damaged line in the replies file is skipped, not an error", async () => {
    const dir = fixture()
    writeFileSync(join(dir, "x.replies.jsonl"), `{"at":"1","who":"Claude","text":"a"}\n{"at":"2","who":"Claude","te\n{"at":"3","who":"Claude","text":"c"}\n`)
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

  // Reversed on 2026-10-22 (pm#29): focus holds a due reload, because a comment box lost its text that way. What the old
  // rule protected, a rebuilt board reaching the reader while a box keeps focus, is now the ready bar: the update is announced
  // and one click away, and everything they type is kept as a draft, so applying it loses nothing.
  test("B1b a box with focus holds a due reload back behind a ready bar, and apply reloads", async () => {
    let version = "123"
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/version") ? version : undefined) })
    const draft = p.d.querySelector("#liveChat textarea")
    draft.focus()
    version = "124"
    await p.tick()
    expect(p.reloads).toHaveLength(0)
    const bar = p.d.getElementById("liveReady")
    expect(bar && !bar.hidden).toBe(true)
    bar.querySelector("button").click()
    expect(p.reloads.length).toBeGreaterThan(0)
  })

  test("B1c an idle page still takes a due reload on its own, with no bar", async () => {
    let version = "123"
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/version") ? version : undefined) })
    version = "124"
    await p.tick()
    expect(p.reloads.length).toBeGreaterThan(0)
    expect(p.d.getElementById("liveReady")).toBeNull()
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
    // the card's answer as it left rides along, so a rebuild that settles the card knows it was received
    expect(sent.items).toEqual([{ key: "d:Pick one?", text: "the note as sent" }, { key: "c:Pick one?", text: JSON.stringify(["", "the note as sent"]) }])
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

  // The server file is the record and the browser a cache, so board data is not lost with the browser. N3 used to pin
  // the opposite rule, offer and never apply; the load cases now live in the server-file block below.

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

  // Tonight's loss, 2026-10-22: the reader was typing a comment in the box when a rebuild changed the runtime, which cannot be
  // patched in, and the page reloaded. The box's text lived nowhere but the box. Now the reload waits behind the ready
  // bar, the text is a draft in the stored state, and the page that loads after the reload opens the box again with it.
  async function stage(first: string, second: string, stored?: Record<string, unknown>) {
    const v1 = inject(compile(first), "/d/x.html", "123"), v2 = inject(second, "/d/x.html", "124")
    let phase = 1
    const p = await page(compile(first), { listeners: listening, stored, fetch: (u) => (u === "/x.html" ? (phase === 1 ? v1 : v2) : u.startsWith("/live/version") ? (phase === 1 ? "123" : "124") : undefined) })
    return { p, next: async () => { phase = 2; await p.tick(); await p.tick(); await p.tick() } }
  }
  const KS = "brainstorm:x.html:v1"

  test("R1 a comment being typed survives a rebuild that needs a reload: held behind the ready bar, then reopened with its text", async () => {
    const src = RSRC("Same text.")
    const runtimeChanged = compile(src).replace("// Page runtime for a brainstorm board", "// Page runtime for a brainstorm board (rebuilt)")
    const { p, next } = await stage(src, runtimeChanged)
    p.d.querySelector("#pinMode").click()
    const target = p.d.querySelector('.dec[data-d="1"]')
    target.dispatchEvent(new p.w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const box = p.d.querySelector("#pinpop textarea")
    box.focus()
    box.value = "half a comment, not saved yet"
    box.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    await next()
    expect(p.reloads).toHaveLength(0)
    expect(p.d.getElementById("liveReady").hidden).toBe(false)
    const kept = JSON.parse(p.w.localStorage.getItem(KS))
    expect(kept.draft.text).toBe("half a comment, not saved yet")
    // they press apply: the reload happens, and the next page opens the box on the same card with the text
    p.d.querySelector("#liveReady button").click()
    expect(p.reloads.length).toBeGreaterThan(0)
    const after = await page(compile(src), { listeners: listening, stored: { [KS]: p.w.localStorage.getItem(KS) } })
    const pop = after.d.querySelector("#pinpop")
    expect(pop.classList.contains("on")).toBe(true)
    expect(pop.querySelector("textarea").value).toBe("half a comment, not saved yet")
    expect(after.d.querySelector('.dec[data-d="1"]').classList.contains("pin-target")).toBe(true)
    // saving it turns the draft into a pin and clears the draft
    pop.querySelector('[data-act="save"]').click()
    const done = JSON.parse(after.w.localStorage.getItem(KS))
    expect(done.draft).toBeUndefined()
    expect(done.pins.map((x: any) => x.text)).toEqual(["half a comment, not saved yet"])
  })

  test("R2 a style-only rebuild is swapped in place: no reload, the new rule is in the page", async () => {
    const src = RSRC("Same text.")
    const restyled = compile(src).replace(".pins{position:absolute;", ".pins{outline:0;position:absolute;")
    expect(restyled).not.toBe(compile(src))
    const { p, next } = await stage(src, restyled)
    await next()
    expect(p.reloads).toHaveLength(0)
    expect([...p.d.querySelectorAll("head style")].some((x: any) => x.textContent.includes(".pins{outline:0;position:absolute;"))).toBe(true)
  })

  test("R3 the chat keeps its draft across a reload and opens the drawer on it", async () => {
    const p = await page(compile(BSRC), { listeners: listening })
    const ta = p.d.querySelector("#liveChat textarea")
    ta.value = "a question I had not sent"
    ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    expect(p.w.localStorage.getItem(KS + ":chatdraft")).toBe("a question I had not sent")
    const after = await page(compile(BSRC), { listeners: listening, stored: { [KS + ":chatdraft"]: "a question I had not sent" } })
    await Bun.sleep(5); await after.settle()
    expect(after.d.querySelector("#liveChat textarea").value).toBe("a question I had not sent")
    expect(after.d.getElementById("liveSay").classList.contains("open")).toBe(true)
  })

  // Every box the drawer draws keeps its draft in localStorage on each change and forgets it only on a successful send
  //.
  const ASK = (id: string) => ({ at: `2026-11-15T21:4${id.slice(-1)}:00Z`, time: "21:40:00", who: "Claude", kind: "ask", id, text: "Which?", header: "H", question: "Which?", multi: true, options: [{ label: "A" }, { label: "B" }] })
  async function cardOf(p: any, id: string) {
    for (let i = 0; i < 30 && !p.d.querySelector(`#liveMsgs [data-ask="${id}"]`); i++) { await p.tick(); await Bun.sleep(20) }
    return p.d.querySelector(`#liveMsgs [data-ask="${id}"]`)
  }

  test("R3b a chat message the server took drops its stored draft", async () => {
    const p = await page(compile(BSRC), { listeners: listening, stored: { [KS + ":chatdraft"]: "send me" } })
    const ta = p.d.querySelector("#liveChat textarea")
    expect(ta.value).toBe("send me")
    p.d.getElementById("liveChat").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }))
    await p.settle(); await p.settle()
    expect(p.calls.some((u: string) => u.startsWith("/live/send?kind=chat"))).toBe(true)
    expect(ta.value).toBe("")
    expect(p.w.localStorage.getItem(KS + ":chatdraft")).toBeNull()
  })

  test("R3c a chat message the server refused keeps its draft, in the box and in storage", async () => {
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/send?kind=chat") ? { __fail: 500 } : undefined) })
    const ta = p.d.querySelector("#liveChat textarea")
    ta.value = "do not lose me"
    ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    p.d.getElementById("liveChat").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }))
    await p.settle(); await p.settle()
    expect(ta.value).toBe("do not lose me")
    expect(p.w.localStorage.getItem(KS + ":chatdraft")).toBe("do not lose me")
  })

  test("R3d a chat box emptied by hand drops its key, and an ephemeral view stores no draft", async () => {
    const p = await page(compile(BSRC), { listeners: listening })
    const ta = p.d.querySelector("#liveChat textarea")
    ta.value = "something"; ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    ta.value = ""; ta.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    expect(p.w.localStorage.getItem(KS + ":chatdraft")).toBeNull()
    const e = await page(compile(BSRC), { listeners: listening, search: "?ephemeral", stored: { [KS + ":chatdraft"]: "a real draft" } })
    const et = e.d.querySelector("#liveChat textarea")
    expect(et.value).toBe("")
    et.value = "probe words"; et.dispatchEvent(new e.w.Event("input", { bubbles: true }))
    expect(e.w.localStorage.getItem(KS + ":chatdraft")).toBe("a real draft")
  })

  test("R3e with storage blocked the drawer still works: typing, sending and clearing never throw", async () => {
    const p = await page(compile(BSRC), { listeners: listening, blocked: true })
    const ta = p.d.querySelector("#liveChat textarea")
    expect(ta).not.toBeNull()
    expect(() => { ta.value = "private window"; ta.dispatchEvent(new p.w.Event("input", { bubbles: true })) }).not.toThrow()
    p.d.getElementById("liveChat").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }))
    await p.settle(); await p.settle()
    expect(p.calls.some((u: string) => u.startsWith("/live/send?kind=chat"))).toBe(true)
    expect(ta.value).toBe("")
  })

  test("Q1c an ask card keeps its picks and words in localStorage on each change, and a reload gives them back", async () => {
    const conv = [ASK("q1")]
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u: string) => (u.startsWith("/live/replies") ? [...conv] : undefined) })
    const c = await cardOf(p, "q1")
    const b = c.querySelectorAll("input")[1]
    b.checked = true; b.dispatchEvent(new p.w.Event("change", { bubbles: true }))
    const other = c.querySelector(".ask-other")
    other.value = "B, and soon"; other.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    expect(JSON.parse(p.w.localStorage.getItem(KS + ":askdraft:q1"))).toEqual({ picks: ["B"], other: "B, and soon" })
    const after = await page(compile(BSRC), { listeners: listening, stored: { [KS + ":askdraft:q1"]: { picks: ["B"], other: "B, and soon" } }, fetch: (u: string) => (u.startsWith("/live/replies") ? [...conv] : undefined) })
    const c2 = await cardOf(after, "q1")
    expect([...c2.querySelectorAll("input")].map((i: any) => i.checked)).toEqual([false, true])
    expect(c2.querySelector(".ask-other").value).toBe("B, and soon")
  })

  test("Q1d two ask cards never share a draft, and one emptied by hand drops its key", async () => {
    const conv = [ASK("q1"), ASK("q2")]
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u: string) => (u.startsWith("/live/replies") ? [...conv] : undefined) })
    const c1 = await cardOf(p, "q1"), c2 = await cardOf(p, "q2")
    const o1 = c1.querySelector(".ask-other"), o2 = c2.querySelector(".ask-other")
    o1.value = "first card"; o1.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    o2.value = "second card"; o2.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    expect(JSON.parse(p.w.localStorage.getItem(KS + ":askdraft:q1")).other).toBe("first card")
    expect(JSON.parse(p.w.localStorage.getItem(KS + ":askdraft:q2")).other).toBe("second card")
    o1.value = ""; o1.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    expect(p.w.localStorage.getItem(KS + ":askdraft:q1")).toBeNull()
    expect(JSON.parse(p.w.localStorage.getItem(KS + ":askdraft:q2")).other).toBe("second card")
  })

  test("Q1e an answer the server took drops the card's draft; one it refused keeps it", async () => {
    let refuse = true
    const conv = [ASK("q1")]
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u: string) => (u.startsWith("/live/replies") ? [...conv] : u.startsWith("/live/answer") ? (refuse ? { __fail: 500, error: "refused" } : { ok: true }) : undefined) })
    const c = await cardOf(p, "q1")
    const other = c.querySelector(".ask-other")
    other.value = "my answer"; other.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    other.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))
    await p.settle(); await p.settle()
    expect(p.calls.some((u: string) => u.startsWith("/live/answer"))).toBe(true)
    expect(JSON.parse(p.w.localStorage.getItem(KS + ":askdraft:q1")).other).toBe("my answer")
    refuse = false
    const c2 = await cardOf(p, "q1")
    c2.querySelector(".ask-other").dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))
    await p.settle(); await p.settle()
    expect(p.w.localStorage.getItem(KS + ":askdraft:q1")).toBeNull()
  })

  test("Q1f Enter stays a new line in an ask card: it sends nothing and the draft is kept", async () => {
    const conv = [ASK("q1")]
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u: string) => (u.startsWith("/live/replies") ? [...conv] : undefined) })
    const c = await cardOf(p, "q1")
    const other = c.querySelector(".ask-other")
    other.value = "line one"; other.dispatchEvent(new p.w.Event("input", { bubbles: true }))
    other.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    await p.settle()
    expect(p.calls.some((u: string) => u.startsWith("/live/answer"))).toBe(false)
    expect(JSON.parse(p.w.localStorage.getItem(KS + ":askdraft:q1")).other).toBe("line one")
  })

  // The reader can answer questions on the board itself. A session asks with
  // `ask --wait`, the drawer draws the card, the reader picks and writes, and the waiting session and the tail both get ANSWER.
  test("Q1 a question goes ask, card, answer, tail: the asking process blocks until the question is answered", { timeout: 40000 }, async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      const asker = Bun.spawn(["bun", join(import.meta.dir, "Live.ts"), "ask", join(dir, "x.html"), "--header", "Usine", "--question", "Which pattern **first**?", "--option", "Permissions :: grants and validation", "--option", "Auth :: who is calling", "--wait", "--timeout", "30"], { stdout: "pipe", stderr: "pipe", env: { ...process.env } })
      let asked: any
      for (let i = 0; i < 100 && !asked; i++) { await Bun.sleep(100); asked = (await (await fetch(`${base}/live/replies?f=x.html`)).json()).find((m: any) => m.kind === "ask") }
      expect(asked.header).toBe("Usine")
      // the drawer, talking to the real server
      const p = await page(compile(BSRC), { listeners: listening, raw: (u, init) => fetch(base + u, init) })
      for (let i = 0; i < 30 && !p.d.querySelector("#liveMsgs .ask"); i++) { await p.tick(); await Bun.sleep(20) }
      const c = p.d.querySelector("#liveMsgs .ask")
      expect(c.querySelector(".ask-h").textContent).toBe("Usine")
      expect(c.querySelector(".ask-q").innerHTML).toContain("<b>first</b>")
      expect([...c.querySelectorAll(".ask-o b")].map((b: any) => b.textContent)).toEqual(["Permissions", "Auth"])
      expect(c.querySelectorAll('input[type="radio"]').length).toBe(2)
      expect(p.d.getElementById("liveSay").classList.contains("open")).toBe(true)
      // the reader picks one and adds a line; Ctrl+Enter in their own words sends, Enter alone does not
      const auth = c.querySelectorAll("input")[1]
      auth.checked = true
      auth.dispatchEvent(new p.w.Event("change", { bubbles: true }))
      const other = c.querySelector(".ask-other")
      other.value = "auth first, then permissions"
      other.dispatchEvent(new p.w.Event("input", { bubbles: true }))
      other.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
      expect(p.calls.some((u: string) => u.startsWith("/live/answer"))).toBe(false)
      other.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }))
      const out = await new Response(asker.stdout).text()
      expect(await asker.exited).toBe(0)
      expect(out.split("\n").filter(Boolean)).toEqual([`asked ${asked.id} on x`, expect.stringMatching(new RegExp(`^ANSWER \\d\\d:\\d\\d:\\d\\d x\\.html ${asked.id} 2 lines$`)), "MORE picked: Auth", "MORE other: auth first, then permissions"])
      // the tail tells the same answer once
      const told = drain(dir).filter((l) => !l.startsWith("CHAT"))
      expect(told).toEqual([expect.stringMatching(new RegExp(`^ANSWER .* x\\.html ${asked.id} 2 lines$`)), "MORE picked: Auth", "MORE other: auth first, then permissions"])
      // the card now shows what they answered, and a second answer is refused
      for (let i = 0; i < 30 && !p.d.querySelector("#liveMsgs .ask.done"); i++) { await p.tick(); await Bun.sleep(20) }
      expect(p.d.querySelector("#liveMsgs .ask.done .ask-o.on b").textContent).toBe("Auth")
      expect((await fetch(`${base}/live/answer?f=x.html`, { method: "POST", body: JSON.stringify({ id: asked.id, picks: ["Permissions"] }) })).status).toBe(409)
    } finally {
      s.stop(true)
    }
  })

  test("Q1b a message arriving while an option has focus still draws, and the option keeps the focus", async () => {
    const ask = { at: "2026-10-22T20:00:00Z", time: "20:00:00", who: "Claude", kind: "ask", id: "q1", text: "Which?", header: "H", question: "Which?", multi: false, options: [{ label: "A" }, { label: "B" }] }
    const conv: any[] = [ask]
    const p = await page(compile(BSRC), { listeners: listening, fetch: (u: string) => (u.startsWith("/live/replies") ? [...conv] : undefined) })
    for (let i = 0; i < 30 && !p.d.querySelector("#liveMsgs .ask"); i++) { await p.tick(); await Bun.sleep(20) }
    const b = p.d.querySelectorAll("#liveMsgs .ask input")[1]
    b.focus()
    conv.push({ at: "2026-10-22T20:01:00Z", time: "20:01:00", who: "Claude", text: "one more thing" })
    for (let i = 0; i < 30 && !p.d.querySelector("#liveMsgs").textContent.includes("one more thing"); i++) { await p.tick(); await Bun.sleep(20) }
    expect(p.d.querySelector("#liveMsgs").textContent).toContain("one more thing")
    expect(p.d.activeElement.value).toBe("B")
  })

  test("Q2 an ask is refused unless it fits the card, and an answer only among its options", () => {
    const dir = fixture()
    expect(askError({ header: "H", question: "Q?", options: [{ label: "only one" }] })).toContain("2 to 4")
    expect(askError({ header: "", question: "Q?", options: [{ label: "a" }, { label: "b" }] })).toContain("header")
    expect(askError({ header: "H", question: "Q?", options: [{ label: "a" }, { label: "a" }] })).toContain("differ")
    const a = askOn(dir, "x.html", { header: "H", question: "Q?", options: [{ label: "a" }, { label: "b" }] })
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["c"] })).toMatchObject({ ok: false, status: 400 })
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a", "b"] })).toMatchObject({ ok: false, status: 400 })
    expect(answerOn(dir, "x.html", { id: a.id, picks: [] })).toMatchObject({ ok: false, status: 400 })
    expect(answerOn(dir, "x.html", { id: "nope", picks: ["a"] })).toMatchObject({ ok: false, status: 404 })
    const m = askOn(dir, "x.html", { header: "H", question: "Q?", multi: true, options: [{ label: "a" }, { label: "b" }] })
    expect(answerOn(dir, "x.html", { id: m.id, picks: ["a", "b"] })).toMatchObject({ ok: true })
    expect(drain(dir).slice(-1)).toEqual(["MORE picked: a | b"])
  })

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
    // the note is written in its live markdown box (shared/mdlive.js): focus stays there, and the patch keeps the box
    const surface = ta.__mdlive ? ta.__mdlive.box : ta
    expect(p.d.activeElement === surface).toBe(true)
    if (ta.__mdlive) expect(surface.isConnected && surface.nextElementSibling === ta).toBe(true)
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
    const byTitle = Object.fromEntries([...first.matchAll(/data-k="([^"]+)" data-kind="[a-z]+"[^>]*><b class="t">(One|Two)<\/b>/g)].map((m) => [m[2]!, m[1]!]))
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
        // a mention later in the message counts too (see the earlier case), punctuation after it included; once the picker works in comment inputs, a
        // send is marked the same way, because a comment can now carry a picked skill into it
        expect(heads.filter((l) => l.includes("skill="))).toHaveLength(4)
        expect(heads[4]).toMatch(/ skill=Fixture$/)
        expect(heads[3]).toMatch(/^SEND .* skill=Fixture$/)
        expect(heads[2]).toMatch(/ skill=Fixture$/)
      } finally {
        s.stop(true)
      }
    })
  })

  test("K2b a SEND is marked only from the reader's own words, never from the board's: card questions, pin anchors, zone names", async () => {
    await withSkills(async () => {
      const dir = fixture()
      const s = serve(dir, 0)
      const base = `http://127.0.0.1:${s.port}`
      try {
        const send = (t: string) => fetch(`${base}/live/send?f=x.html`, { method: "POST", body: t })
        const boardWords = [
          "## My answers: A board about /Fixture", "",
          "- **1. Should we run /Fixture here?** keep /Fixture as is",
          "- Left open: 2",
          "", "### Comments I pinned on the board",
          "- 1. [a1] On **The /Fixture zone**, “the /Fixture label”: plain words",
          "", "### Stickies I added",
          "- plain sticky (in The /Fixture zone)",
        ].join("\n")
        await send(boardWords)
        await send(["## My answers: board", "", "- **1. Should we run /Fixture here?** keep it", "  - Note (refines or overrides the pick): please /Fixture it"].join("\n"))
        await send(["### Comments I pinned on the board", "- 1. [a1] On **Zone**, “label”: run /Fixture on this"].join("\n").replace(/^/, "## My answers: board\n\n"))
        await send("## Comments whose place changed: take into account, then clean up\n\n- 1. [a1] On Zone, “label”: use /Fixture")
        await send("## My answers: board\n\n### General comments\n\nthen /Fixture it")
        const heads = drain(dir).filter((l) => /^SEND /.test(l))
        expect(heads).toHaveLength(5)
        expect(heads[0]).not.toContain("skill=")
        expect(heads.slice(1).every((l) => l.endsWith(" skill=Fixture"))).toBe(true)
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

  describe("the / picker in every comment input", () => {
    // The / commands are listed in comment inputs too.
    const list = [{ name: "Niceboard", description: "boards" }, { name: "Nix", description: "nixos" }]
    const open = () => page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/skills") ? { skills: list } : undefined) })
    const typeIn = async (p: any, ta: any, v: string) => { ta.focus(); ta.value = v; ta.setSelectionRange?.(v.length, v.length); ta.dispatchEvent(new p.w.Event("input", { bubbles: true })); await p.settle() }
    const key = (p: any, ta: any, k: string, mods: Record<string, boolean> = {}) => { const e = new p.w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods }); ta.dispatchEvent(e); return e }
    const shown = (p: any) => { const ul = p.d.getElementById("liveSkills"); return ul && !ul.hidden ? [...ul.querySelectorAll("li b")].map((b: any) => b.textContent) : [] }

    for (const [where, sel] of [["a card note", '.dec[data-d="1"] textarea'], ["the closing comments box", "#comment"]] as const) {
      test(`typing / in ${where} lists the skills, and Enter picks while the list is open`, async () => {
        const p = await open()
        const ta = p.d.querySelector(sel)
        expect(ta === null).toBe(false)
        await typeIn(p, ta, "see /ni")
        expect(shown(p)).toEqual(["/Niceboard", "/Nix"])
        key(p, ta, "ArrowDown")
        const enter = key(p, ta, "Enter")
        expect(enter.defaultPrevented).toBe(true)
        expect(ta.value).toBe("see /Nix ")
        expect(shown(p)).toEqual([])
        // the pick is saved like typing, so it reaches the export
        await Bun.sleep(20)
        expect(p.w.brainstormAnswers()).toContain("/Nix")
      })
    }

    // the user, 2026-11-10 02:27: (translated) "the skill menu does not open in the right place, under the caret, but at the top right".
    // A comment box with live markdown hides its textarea behind mdlive's box, so the textarea measures zero and the list
    // landed in the page's corner. The list is placed from the box the reader sees.
    test("over a live-markdown box, the list sits under the visible box, not at the hidden textarea's zero rect", async () => {
      const p = await open()
      const ta = p.d.querySelector('.dec[data-d="1"] textarea')
      const box = p.d.createElement("div"); p.d.body.appendChild(box)
      box.getBoundingClientRect = () => ({ left: 300, top: 260, right: 700, bottom: 300, width: 400, height: 40 })
      ta.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
      ta.__mdlive = { box }
      await typeIn(p, ta, "see /ni")
      const ul = p.d.getElementById("liveSkills")
      expect(ul.style.left).toBe("300px")
      expect(ul.style.top).toBe("304px")
    })

    test("a caret near the right edge keeps the whole list inside the viewport", async () => {
      const p = await open()
      const ta = p.d.querySelector('.dec[data-d="1"] textarea')
      const vw = p.w.innerWidth
      const box = p.d.createElement("div"); p.d.body.appendChild(box)
      box.getBoundingClientRect = () => ({ left: vw - 60, top: 260, right: vw - 10, bottom: 300, width: 50, height: 40 })
      ta.__mdlive = { box }
      await typeIn(p, ta, "see /ni")
      const ul = p.d.getElementById("liveSkills")
      expect(parseFloat(ul.style.left) + parseFloat(ul.style.width)).toBeLessThanOrEqual(vw - 8)
    })

    // the user, 2026-11-19 01:52 (myrepo#563): picking a skill with Enter or Tab left the caret where it was in comment popups and
    // other board inputs, while the drawer put it after the command. The box they see there is mdlive's, not the hidden textarea.
    // One shared picker, so every input takes the same keystrokes and lands the caret in the same place.
    describe("a pick leaves the caret right after the inserted command, in every input (#563)", () => {
      // where the caret is, as the reader sees it: the live box's selection when the input is one, else the textarea's own
      const caretOf = (p: any, ta: any): number | null => {
        const box = ta.__mdlive && ta.__mdlive.box
        if (!box) return ta.selectionStart
        const s = p.w.getSelection()
        if (!s || !s.rangeCount || !box.contains(s.anchorNode)) return null
        const r = s.getRangeAt(0), pre = r.cloneRange()
        pre.selectNodeContents(box); pre.setEnd(r.startContainer, r.startOffset)
        return pre.toString().length
      }
      // the caret goes where the reader puts it: the box's own selection for a live box, the textarea's for a plain one
      const placeCaret = (p: any, ta: any, n: number) => {
        const box = ta.__mdlive && ta.__mdlive.box
        if (!box) { ta.setSelectionRange(n, n); return }
        const walk = p.d.createTreeWalker(box, 4); let left = n, node: any
        while ((node = walk.nextNode())) {
          if (left <= node.length) { const r = p.d.createRange(); r.setStart(node, left); r.collapse(true); const s = p.w.getSelection(); s.removeAllRanges(); s.addRange(r); return }
          left -= node.length
        }
      }
      const inputs: [string, (p: any) => any][] = [
        ["the drawer chat", (p) => p.d.querySelector("#liveChat textarea")],
        ["a card note", (p) => p.d.querySelector('.dec[data-d="1"] textarea')],
        ["the closing comments box", (p) => p.d.querySelector("#comment")],
      ]
      for (const [where, find] of inputs) for (const k of ["Enter", "Tab"]) {
        test(`${where}: ${k} inserts the command and one space, and the caret sits right after them`, async () => {
          const p = await open(), ta = find(p)
          expect(ta === null).toBe(false)
          ta.focus(); ta.value = "see /ni"
          placeCaret(p, ta, 7)
          ta.dispatchEvent(new p.w.Event("input", { bubbles: true })); await p.settle()
          expect(shown(p)).toEqual(["/Niceboard", "/Nix"])
          key(p, ta, "ArrowDown")
          expect(key(p, ta, k).defaultPrevented).toBe(true)
          expect(ta.value).toBe("see /Nix ")
          expect(caretOf(p, ta)).toBe(9)
        })
        test(`${where}: ${k} in the middle of the text puts the caret after the command, before what follows`, async () => {
          const p = await open(), ta = find(p)
          ta.focus(); ta.value = "a /ni and more"
          placeCaret(p, ta, 5)
          ta.dispatchEvent(new p.w.Event("input", { bubbles: true })); await p.settle()
          key(p, ta, k)
          expect(ta.value).toBe("a /Niceboard and more")
          expect(caretOf(p, ta)).toBe(13)
        })
      }
    })

    // the Enter or Tab that commits an IME candidate belongs to the IME: it never picks a skill
    for (const k of ["Enter", "Tab"]) {
      test(`${k} pressed while an IME composes leaves the list and the text alone`, async () => {
        // a card note: the drawer chat has its own Enter-sends handler, which is not the picker's
        const p = await open(), ta = p.d.querySelector('.dec[data-d="1"] textarea')
        await typeIn(p, ta, "see /ni")
        expect(shown(p)).toEqual(["/Niceboard", "/Nix"])
        for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
          const e = key(p, ta, k, init)
          expect(e.defaultPrevented).toBe(false)
          expect(ta.value).toBe("see /ni")
          expect(shown(p)).toEqual(["/Niceboard", "/Nix"])
        }
        // the same key once the composition is over picks as before
        expect(key(p, ta, k).defaultPrevented).toBe(true)
        expect(ta.value).toBe("see /Niceboard ")
      })
    }

    // the same holds for the chat's own Enter, which sends: the Enter that commits an IME candidate is not a send
    test("Enter pressed while an IME composes in the drawer chat sends nothing; the same Enter afterwards sends", async () => {
      const posted: string[] = []
      const p = await page(compile(BSRC), { listeners: listening, fetch: (u, init) => { if (init?.method === "POST") posted.push(u); return u.startsWith("/live/skills") ? { skills: list } : undefined } })
      const ta = p.d.querySelector("#liveChat textarea")
      await typeIn(p, ta, "bonjour")
      for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
        expect(key(p, ta, "Enter", init).defaultPrevented).toBe(false)
        await p.settle()
        expect(posted.filter((u) => u.startsWith("/live/send"))).toEqual([])
        expect(ta.value).toBe("bonjour")
      }
      expect(key(p, ta, "Enter").defaultPrevented).toBe(true)
      await p.settle()
      expect(posted.filter((u) => u.startsWith("/live/send")).length).toBe(1)
    })

    test("in the open drawer, Escape closes the list first and the drawer on the next press", async () => {
      const p = await open(), ta = p.d.querySelector("#liveChat textarea"), say = p.d.getElementById("liveSay")
      p.d.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }))
      expect(say.classList.contains("open")).toBe(true)
      await typeIn(p, ta, "/ni")
      expect(shown(p)).toEqual(["/Niceboard", "/Nix"])
      key(p, ta, "Escape")
      expect(shown(p)).toEqual([])
      expect(say.classList.contains("open")).toBe(true)
      p.w.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
      expect(say.classList.contains("open")).toBe(false)
    })

    test("the picker has one implementation: shared/slash.js, inlined once, with no copy left in Live.ts", () => {
      const live = readFileSync(join(import.meta.dir, "Live.ts"), "utf8")
      expect(live).not.toContain("setSelectionRange")
      expect(live).not.toContain("liveSkills\")")
      const served = inject(compile(BSRC), "/d/x.html", "123", "/live/", null)
      expect(served.split("NB.slash = api").length - 1).toBe(1)
      expect(served.split('sk.ul.id = "liveSkills"').length - 1).toBe(1)
    })

    test("the sketch wall's own text editor (inside .excalidraw) never opens the picker", async () => {
      const p = await open()
      const wall = p.d.createElement("div"); wall.className = "excalidraw"
      const ta = p.d.createElement("textarea"); wall.appendChild(ta); p.d.body.appendChild(wall)
      await typeIn(p, ta, "/ni")
      expect(shown(p)).toEqual([])
      expect(key(p, ta, "Enter").defaultPrevented).toBe(false)
    })

    test("with the list closed, Enter in a comment is a new line again; Escape closes only the list", async () => {
      const p = await open()
      const ta = p.d.querySelector('.dec[data-d="1"] textarea')
      await typeIn(p, ta, "/ni")
      let reached = 0
      p.d.addEventListener("keydown", () => reached++)
      const esc = key(p, ta, "Escape")
      expect(esc.defaultPrevented).toBe(true)
      expect(reached).toBe(0)
      expect(shown(p)).toEqual([])
      await typeIn(p, ta, "a plain note")
      expect(key(p, ta, "Enter").defaultPrevented).toBe(false)
    })
  })

  describe("one comment can be sent on its own", () => {
    // Each comment can be sent on its own.
    const stored = { "brainstorm:x.html:v1": { dec: { 1: { note: "first note, sent alone" }, 2: { note: "second note, stays" } }, pins: [{ id: "p1", a: { z: "z1", key: "d:2" }, where: "Calls", label: "Second?", text: "a pinned word" }] } }
    const live = async (fn: (p: any, dir: string) => Promise<void>) => {
      const dir = fixture(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
      try { await fn(await page(compile(BSRC), { listeners: listening, stored, raw: (u, init) => fetch(base + u, init) }), dir) } finally { s.stop(true) }
    }
    const sendBody = (lines: string[]) => lines.filter((l) => l.startsWith("MORE ")).map((l) => l.slice(5)).join("\n")

    test("a card note's own send button sends that note alone, in the export's shape, and the global Send no longer repeats it", async () => {
      await live(async (p, dir) => {
        const btn = p.d.querySelector('.dec[data-d="1"] .note-send')
        expect(btn === null).toBe(false)
        btn.click()
        await Bun.sleep(80); await p.settle()
        const lines = drain(dir)
        expect(lines.filter((l) => /^SEND /.test(l))).toHaveLength(1)
        const body = sendBody(lines)
        expect(body).toContain("Note (refines or overrides the pick): first note, sent alone")
        expect(body).not.toContain("second note, stays")
        expect(body).not.toContain("a pinned word")
        // the note shows it was sent, and the whole export now counts it as received
        expect(p.d.querySelector('.dec[data-d="1"] .takenmark') === null).toBe(false)
        const all = p.w.brainstormAnswers()
        expect(all).not.toContain("first note, sent alone")
        expect(all).toContain("second note, stays")
        expect(all).toContain("Already received, not repeated: 1")
        expect(p.d.querySelector('.dec[data-d="1"] .note-send').hidden).toBe(true)
      })
    })

    test("a pinned comment's box has no send of its own: the pin leaves with the board's Send", async () => {
      await live(async (p) => {
        p.d.querySelector(".pin").click()
        const pop = p.d.getElementById("pinpop")
        expect(pop.classList.contains("on")).toBe(true)
        // toBeNull passes on a happy-dom element under Bun; compare to null, as the file's other checks do
        expect(pop.querySelector('[data-act="send"]') === null).toBe(true)
        expect(p.w.brainstormAnswers()).toContain("a pinned word")
      })
    })

    test("Ctrl+Enter in a pin's box only saves; nothing is sent until the board's Send", async () => {
      await live(async (p, dir) => {
        p.d.querySelector(".pin").click()
        const ta = p.d.querySelector("#pinpop textarea")
        ta.value = "edited words"
        ta.dispatchEvent(new p.w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))
        await Bun.sleep(80); await p.settle()
        expect(drain(dir).filter((l) => /^SEND /.test(l))).toHaveLength(0)
        expect(p.w.brainstormAnswers()).toContain("edited words")
      })
    })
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

  // 2026-11-30 23:32: an open pin popup is never patched under. The patch waits, checked but not applied, and lands on the
  // first tick after the popup closes; typing in a note or the tray still takes patches (P1, Q2), and an unpatchable build
  // still goes behind the ready bar (R1).
  test("P6 an open pin popup holds a patchable rebuild until it closes, then the patch lands, and nothing reloads", async () => {
    const { p, next } = await reactive(RSRC("Alpha text."), RSRC("Beta text."))
    p.d.querySelector("#pinMode").click()
    p.d.querySelector('.dec[data-d="1"]').dispatchEvent(new p.w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const pop = p.d.querySelector("#pinpop")
    expect(pop.classList.contains("on")).toBe(true)
    await next()
    expect(p.d.querySelector("#z1").textContent).toContain("Alpha text.")
    expect(pop.classList.contains("on")).toBe(true)
    expect(p.d.getElementById("liveReady")).toBeNull()
    pop.querySelector('[data-act="close"]').click()
    expect(pop.classList.contains("on")).toBe(false)
    await p.tick(); await p.tick(); await p.tick()
    expect(p.d.querySelector("#z1").textContent).toContain("Beta text.")
    expect(p.reloads).toHaveLength(0)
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
    const surface = ta.__mdlive ? ta.__mdlive.box : ta
    expect(p.d.activeElement === surface).toBe(true)
    if (ta.__mdlive) expect(surface.isConnected && surface.nextElementSibling === ta).toBe(true)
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

  test("Q6 Reset empties the server copy too, so the next load does not put the cleared answers back", async () => {
    const dir = fixture()
    const s = serve(dir, 0)
    const base = `http://127.0.0.1:${s.port}`
    try {
      const p = await page(compile(BSRC), { listeners: listening, raw: (u, init) => fetch(base + u, init) })
      editNote(p, "words to clear")
      await Bun.sleep(150)
      expect(stateOf3(dir).state.dec["1"].note).toBe("words to clear")
      p.d.getElementById("reset").click()
      expect(p.d.querySelector(".nbdlg")).not.toBeNull() // the board's own dialog asks, nothing is cleared yet
      expect(p.w.localStorage.getItem(KEY)).not.toBeNull()
      p.d.querySelector(".nbdlg-ok").click()
      await Bun.sleep(150)
      expect(p.w.localStorage.getItem(KEY)).toBeNull()
      expect(stateOf3(dir).state.dec).toBeUndefined()
      const again = await page(compile(BSRC), { listeners: listening, seed: stateOf(dir, "x.html"), raw: (u, init) => fetch(base + u, init) })
      await Bun.sleep(150)
      expect(again.w.brainstormAnswers()).not.toContain("words to clear")
      expect(stateOf3(dir).state.dec).toBeUndefined()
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
      // A fresh connection: the server refuses the 3 MB body without reading it, and Bun's client pool can hand that
      // half-sent socket to the next request, which then resets or hangs past the timeout (5 of 60 reruns, 2026-11-15).
      // On a fresh socket it passed 200 of 200, so the assertion is about the server's answer, not the client's pool.
      expect((await fetch(`${base}/live/send?f=x.html`, { method: "POST", body: "small", keepalive: false })).ok).toBe(true)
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
      p.d.querySelector(".nbdlg-ok").click()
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
    const p = await page(compile(BSRC), { listeners: listening, seed: snap, fetch: (u) => (u.startsWith("/live/state") ? snap : undefined) })
    expect(p.w.localStorage.getItem(KEY)).toContain("only a reply")
  })

  describe("the server file is the record, the browser a cache", () => {
    const at = (h: number) => `2026-10-22T${String(h).padStart(2, "0")}:00:00.000Z`
    const snap = (note: string, h: number) => ({ at: at(h), state: { dec: { 1: { note } }, pins: [], savedAt: at(h) } })
    const serving = (sv: unknown) => (u: string, init?: any) => (u.startsWith("/live/state") && init?.method !== "POST" ? sv : undefined)
    const bar = (p: any) => p.d.getElementById("liveRestore")

    test("V1 server newer than an empty browser: applied on load, no click, no bar", async () => {
      const sv = snap("kept on the server", 21)
      const p = await page(compile(BSRC), { listeners: listening, seed: sv, fetch: serving(sv) })
      expect(p.w.brainstormAnswers()).toContain("kept on the server")
      expect(bar(p) === null).toBe(true)
      expect(p.reloads).toHaveLength(0)
    })

    test("V1r a requirements or threads copy counts too: newer on the server, it is applied on load; newer in the browser and different, it is pushed, no bar (pm#46)", async () => {
      const req = (text: string, h: number) => ({ at: at(h), state: { pri: { P1: "must" }, status: { P2: "accepted" }, threads: { "r:P1": { entries: [{ id: "e1", text, intent: "discuss" }] } }, savedAt: at(h) } })
      const sv = req("a note on the server", 21)
      const p = await page(compile(BSRC), { listeners: listening, seed: sv, fetch: serving(sv) })
      expect(p.w.localStorage.getItem(KEY)).toContain("a note on the server")
      expect(bar(p) === null).toBe(true)
      const old = req("an older note", 20)
      const posts: string[] = []
      const q = await page(compile(BSRC), {
        listeners: listening, seed: old, stored: { [KEY]: req("a newer browser note", 22).state },
        fetch: (u, init) => { if (u.startsWith("/live/state") && init?.method === "POST") { posts.push(String(init.body)); return { ok: true } } return serving(old)(u, init) },
      })
      expect(bar(q) === null).toBe(true)
      expect(posts.some((b) => b.includes("a newer browser note"))).toBe(true)
    })

    test("V2 server newer than an older browser copy: the server copy replaces it, no bar", async () => {
      const sv = snap("the newer words", 21)
      const p = await page(compile(BSRC), { listeners: listening, seed: sv, fetch: serving(sv), stored: { [KEY]: snap("old words", 20).state } })
      expect(p.w.brainstormAnswers()).toContain("the newer words")
      expect(p.w.brainstormAnswers()).not.toContain("old words")
      expect(bar(p) === null).toBe(true)
    })

    test("V3 browser newer than the server and different: the browser stays and is pushed at once, with no bar to answer", async () => {
      const sv = snap("older server words", 20)
      const posts: string[] = []
      const p = await page(compile(BSRC), {
        listeners: listening, seed: sv, stored: { [KEY]: snap("unsaved browser words", 22).state },
        fetch: (u, init) => { if (u.startsWith("/live/state") && init?.method === "POST") { posts.push(String(init.body)); return { ok: true } } return serving(sv)(u, init) },
      })
      expect(p.w.brainstormAnswers()).toContain("unsaved browser words")
      expect(bar(p) === null).toBe(true)
      expect(posts.some((b) => b.includes("unsaved browser words"))).toBe(true)
      expect(p.reloads).toHaveLength(0)
    })

    test("V3b a browser copy without content is never pushed over the server's from the load", async () => {
      const sv = snap("server words", 20)
      const posts: string[] = []
      await page(compile(BSRC), {
        listeners: listening, seed: undefined, stored: { [KEY]: { dec: {}, pins: [], savedAt: at(22) } },
        fetch: (u, init) => { if (u.startsWith("/live/state") && init?.method === "POST") { posts.push(String(init.body)); return { ok: true } } return serving(sv)(u, init) },
      })
      expect(posts).toEqual([])
    })

    test("V4 equal copies: nothing applied, no bar", async () => {
      const sv = snap("same words", 21)
      const p = await page(compile(BSRC), { listeners: listening, seed: sv, fetch: serving(sv), stored: { [KEY]: sv.state } })
      expect(p.w.brainstormAnswers()).toContain("same words")
      expect(bar(p) === null).toBe(true)
    })

    test("V5b a browser copy holding only a newer typed draft is kept, never replaced by an older server copy", async () => {
      const sv = snap("older server words", 20)
      const mine = { draft: { text: "words still being typed" }, savedAt: at(22) }
      const p = await page(compile(BSRC), { listeners: listening, seed: sv, fetch: serving(sv), stored: { [KEY]: mine } })
      expect(JSON.parse(p.w.localStorage.getItem(KEY)).draft.text).toBe("words still being typed")
      expect(p.w.localStorage.getItem(KEY)).not.toContain("older server words")
    })

    test("V5 no server copy: the browser copy stands, no bar", async () => {
      const p = await page(compile(BSRC), { listeners: listening, seed: undefined, fetch: serving({}), stored: { [KEY]: snap("browser only", 21).state } })
      expect(p.w.brainstormAnswers()).toContain("browser only")
      expect(bar(p) === null).toBe(true)
    })

    test("V6 a push the server refuses is shown, not silent", async () => {
      const p = await page(compile(BSRC), { listeners: listening, fetch: (u, init) => (u.startsWith("/live/state") && init?.method === "POST" ? { __fail: 500 } : u.startsWith("/live/state") ? {} : undefined) })
      editNote(p, "words the server refuses")
      await Bun.sleep(60)
      await p.settle()
      expect(p.d.getElementById("liveToasts").textContent).toContain("server copy not kept")
    })

    test("V7 ?ephemeral never applies the server copy and never shows the bar", async () => {
      const sv = snap("server words", 21)
      const p = await page(compile(BSRC), { listeners: listening, seed: sv, fetch: serving(sv), search: "?ephemeral" })
      expect(p.w.localStorage.getItem(KEY)).toBeNull()
      expect(bar(p) === null).toBe(true)
    })

    test("V8 a rebuild that renames the board (x.html to x.board.html) keeps its state: the server finds it and serves it in the page", async () => {
      const dir = fixture()
      saveState(dir, "x.html", J({ dec: { 1: { note: "drafted before the rename" } }, savedAt: at(21) }))
      // the rebuild: the board moves to x.board.html, the plain page takes x.html
      writeFileSync(join(dir, "x.board.html"), BOARD)
      writeFileSync(join(dir, "x.html"), "<!doctype html><html><head></head><body><p>plain</p></body></html>")
      expect(stateOf(dir, "x.board.html")?.state.dec["1"].note).toBe("drafted before the rename")
      const s = serve(dir, 0)
      try {
        const html = await (await fetch(`http://127.0.0.1:${s.port}/x.board.html`)).text()
        expect(html).toContain("drafted before the rename")
        // and a save under the new name is found again under the old one, so a rename back loses nothing either
        saveState(dir, "x.board.html", J({ dec: { 1: { note: "written after the rename" } }, savedAt: at(22) }))
        expect(stateOf(dir, "x.html")?.state.dec["1"].note).toBe("written after the rename")
      } finally {
        s.stop(true)
      }
    })

    // 2026-11-19 21:27: after a Send was folded and the board rebuilt, every reload showed the restore bar
    test("V9 a rebuild's own load is no unsent change: the copy it moved to new cards goes to the server silently, and no bar shows", async () => {
      const K = "brainstorm:x.html:v1"
      const sv = { at: at(20), state: { dec: { 1: { pick: "A" }, 2: { pick: "C" } }, pins: [], orphans: [], taken: {}, savedAt: at(20) } }
      const posts: string[] = []
      const rebuilt = compile(BSRC.replace(/- q: Pick one\?[\s\S]*?(?=- q: Second\?)/, ""))
      const p = await page(rebuilt, {
        version: "124", listeners: listening, seed: sv, stored: { [K]: sv.state, [K + ":cards"]: { 1: "Pick one?", 2: "Second?" } },
        fetch: (u, init) => { if (u.startsWith("/live/state") && init?.method === "POST") { posts.push(String(init.body)); return { ok: true } } return serving(sv)(u, init) },
      })
      // the load moved the second card's pick to its new number: the browser copy now differs from the server's
      expect(JSON.parse(p.w.localStorage.getItem(K)).dec["1"]).toEqual({ pick: "C" })
      expect(bar(p) === null).toBe(true)
      expect(posts.some((b) => JSON.parse(b).dec?.["1"]?.pick === "C")).toBe(true)
    })
  })

  describe("an answer the session received and settled does not come back", () => {
    const K = "brainstorm:x.html:v1"
    // the session folded the first card into the source: the rebuilt board carries only the second
    const settled = () => compile(BSRC.replace(/- q: Pick one\?[\s\S]*?(?=- q: Second\?)/, ""))
    const dump = (p: any) => { const o: Record<string, string> = {}; for (let i = 0; i < p.w.localStorage.length; i++) { const k = p.w.localStorage.key(i); o[k] = p.w.localStorage.getItem(k) } return o }
    const pickOn = (p: any, d: string, v: string) => { const r = p.d.querySelector(`.dec[data-d="${d}"] input[value="${v}"]`); r.checked = true; r.dispatchEvent(new p.w.Event("change", { bubbles: true })) }
    async function sent(receive: boolean, after?: (p: any) => void) {
      let received = ""
      const p = await page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/received") ? { at: received } : undefined) })
      pickOn(p, "1", "A"); pickOn(p, "2", "C")
      p.d.getElementById("liveSend").click()
      await p.settle()
      if (receive) { received = new Date(Date.now() + 5000).toISOString(); await p.tick() }
      after?.(p)
      return page(settled(), { version: "124", listeners: listening, stored: dump(p) })
    }

    test("S1 a pick received unchanged, whose card the rebuild removed, never enters the tray and never goes out again", async () => {
      const q = await sent(true)
      expect(JSON.parse(q.w.localStorage.getItem(K)).orphans).toEqual([])
      expect(q.d.getElementById("pinTray") === null).toBe(true)
      expect(q.w.brainstormAnswers()).not.toContain("Pick one?")
      expect(q.w.brainstormAnswers()).not.toContain("Cards whose question or answer changed")
      // the card still on the board keeps its pick under its new number
      expect(q.w.brainstormAnswers()).toContain("Second?** C")
    })

    test("S2 the same when the rebuild lands before the receipt shows: the send's record in the browser settles it", async () => {
      const q = await sent(false)
      expect(JSON.parse(q.w.localStorage.getItem(K)).orphans).toEqual([])
      expect(q.d.getElementById("pinTray") === null).toBe(true)
    })

    test("S3 an answer changed after its Send still goes to the tray: nothing they wrote is lost", async () => {
      const q = await sent(true, (p) => pickOn(p, "1", "B"))
      expect(JSON.parse(q.w.localStorage.getItem(K)).orphans).toEqual([{ q: "Pick one?", pick: "B", why: "question" }])
      expect(q.d.getElementById("pinTray") === null).toBe(false)
      expect(q.w.brainstormAnswers()).toContain("I had picked: B")
    })

    test("S4 a received pick whose option the rebuild removed is settled too, while the card stays", async () => {
      let received = ""
      const p = await page(compile(BSRC), { listeners: listening, fetch: (u) => (u.startsWith("/live/received") ? { at: received } : undefined) })
      pickOn(p, "1", "A")
      p.d.getElementById("liveSend").click()
      await p.settle()
      received = new Date(Date.now() + 5000).toISOString()
      await p.tick()
      const q = await page(compile(BSRC.replace("- pick: A\n", "- pick: A, as decided\n")), { version: "124", listeners: listening, stored: dump(p) })
      expect(JSON.parse(q.w.localStorage.getItem(K)).orphans).toEqual([])
      expect(q.d.getElementById("pinTray") === null).toBe(true)
    })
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

describe("the drawer's scrollbars wear the board's tokens", () => {
  // The chat scrollbar needs a better style. The browser's default bar is a grey
  // slab on a dark drawer. Each scroller in the drawer gets a thin bar from the board's own tokens, in both
  // syntaxes, with its gutter reserved so a message that starts the scroll does not shift the column.
  const page = inject(`<html><head></head><body><p>x</p><script>window.BRAINSTORM_KEY="b"</script></body></html>`, "b.html", "v1")
  test("the page under test carries the drawer, so a red here is about the scrollbars", () => {
    expect(page).toContain("#liveMsgs{")
  })
  const css = [...page.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n")
  const SCROLLERS = ["#liveMsgs", "#liveMsgs .ask .ask-other", "#liveChat textarea", "#liveSkills"]

  test("every scroller in the drawer is thin and coloured from --line, --ink and --accent", () => {
    for (const s of SCROLLERS) {
      const rule = new RegExp(`(^|[},])${s.replace(/[.#]/g, "\\$&")}[,{][^}]*scrollbar-width:thin;scrollbar-color:[^;}]*var\\(--ink`)
      expect(`${s} ${rule.test(css)}`).toBe(`${s} true`)
    }
    expect(css).toMatch(/:hover\{scrollbar-color:var\(--accent/)
  })

  test("Chromium's own bar is styled too, with an accent thumb under the pointer", () => {
    expect(css).toMatch(/#liveMsgs::-webkit-scrollbar[,{][^{]*\{width:\d+px/)
    expect(css).toMatch(/::-webkit-scrollbar-track\{background:var\(--line/)
    expect(css).toMatch(/::-webkit-scrollbar-thumb:hover\{background:var\(--accent/)
  })

  test("the conversation reserves its gutter, so the first overflowing message moves nothing", () => {
    expect(css).toMatch(/#liveMsgs\{[^}]*scrollbar-gutter:stable/)
  })
})

describe("the ready bar never sits on the ephemeral badge", () => {
  test("on an ephemeral page the ready bar lifts above the badge both centre at the bottom", () => {
    const out = inject(BOARD, "/d/x.html", "123")
    // both are fixed, centred, 1rem from the bottom: the bar steps up whenever the badge is on the page
    expect(out).toContain("body:has(.eph-badge) #liveReady{bottom:3.4rem}")
    expect(readFileSync(join(import.meta.dir, "Board.css"), "utf8")).toMatch(/\.eph-badge\{position:fixed;left:50%;bottom:16px/)
  })
})

// myrepo#751: a forge link in a drawer message (a `say`, or the reader's own chat) gets the hover card a link on the board has. The
// card is read through gh, read-only, by a detached `Live.ts cards` started after the message is written, so the message
// never waits on the forge; the page asks /live/cards, which reads the cache only.
describe("hover cards for the drawer's forge links", () => {
  const L = join(import.meta.dir, "Live.ts")
  const KEY = "github.com/happenings-community/requests-and-offers#609"
  const LINK = "https://github.com/happenings-community/requests-and-offers/pull/609"
  const ANSWER = { data: { repository: { isPrivate: false, i609: { __typename: "PullRequest", number: 609, title: "feat: steward grants", state: "OPEN", isDraft: false, updatedAt: "2026-11-23T20:00:00Z", author: { login: "sam" }, body: "Body of 609." } } } }
  /** a fake gh on PATH that logs each call: it answers the GraphQL question, or waits and fails */
  function forge(mode: "ok" | "fail") {
    const root = mkdtempSync(join(tmpdir(), "live-cards-")), bin = join(root, "bin"), cache = join(root, "cache"), log = join(root, "calls.log")
    mkdirSync(bin)
    writeFileSync(join(root, "answer.json"), JSON.stringify(ANSWER))
    writeFileSync(join(bin, "gh"), mode === "ok" ? `#!/bin/sh\necho "$@" >> "${log}"\ncat "${join(root, "answer.json")}"\n` : `#!/bin/sh\necho "$@" >> "${log}"\nsleep 2\necho "HTTP 404: Not Found" >&2\nexit 1\n`)
    chmodSync(join(bin, "gh"), 0o755)
    const env = { ...process.env, NODE_ENV: "production", NICEBOARD_NO_PREVIEWS: "", NICEBOARD_PREVIEW_CACHE: cache, PATH: `${bin}:${process.env.PATH}` }
    return { root, cache, log, env, file: join(cache, "github.com", "happenings-community__requests-and-offers.json") }
  }
  const waitFor = async (ok: () => boolean, ms = 15_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error("timed out"); await Bun.sleep(100) } }
  const get = async (dir: string, path: string) => (await liveResponse(dir, new Request(`http://127.0.0.1${path}?f=x.html`), path, new Map()))!.json()
  const never: Run = () => { throw new Error("/live/cards asked a forge") }

  test("a say carrying a link the board does not hold gets that PR's card, read through gh after the message is written", async () => {
    const dir = fixture(), f = forge("ok")
    const say = Bun.spawnSync(["bun", L, "say", join(dir, "x.html"), `Merged [#609](${LINK}) tonight.`], { env: f.env })
    expect(say.exitCode).toBe(0)
    expect((await get(dir, "/live/replies")).map((r: { text: string }) => r.text)).toEqual([`Merged [#609](${LINK}) tonight.`])
    await waitFor(() => existsSync(f.file))
    expect(readFileSync(f.log, "utf8")).toContain("api graphql")
    liveCards.opts = { cache: f.cache, run: never }
    try {
      const got = await get(dir, "/live/cards")
      expect(got[KEY]).toMatchObject({ k: "pull", n: 609, t: "feat: steward grants", s: "open", a: "sam" })
    } finally { liveCards.opts = {} }
  }, 30_000)

  test("a link gh cannot read shows no card, and the message is delivered without waiting on the forge", async () => {
    const dir = fixture(), f = forge("fail")
    const t0 = Date.now()
    const say = Bun.spawnSync(["bun", L, "say", join(dir, "x.html"), `See ${LINK}`], { env: f.env })
    const took = Date.now() - t0
    expect(say.exitCode).toBe(0)
    expect((await get(dir, "/live/replies")).map((r: { text: string }) => r.text)).toEqual([`See ${LINK}`])
    // the fake forge takes two seconds to fail; the say had returned before it answered
    await waitFor(() => existsSync(f.log))
    await Bun.sleep(2_500)
    expect(took).toBeLessThan(Date.now() - t0 - 2_000)
    liveCards.opts = { cache: f.cache, run: never }
    try { expect(await get(dir, "/live/cards")).toEqual({}) } finally { liveCards.opts = {} }
  }, 30_000)

  test("the reader's own chat message's links get their cards too, and a message with no forge link starts no reader", async () => {
    const dir = fixture(), f = forge("ok")
    liveCards.env = f.env
    try {
      const post = (text: string) => liveResponse(dir, new Request("http://127.0.0.1/live/send?kind=chat&f=x.html", { method: "POST", body: text }), "/live/send", new Map())
      expect((await post("no link here, only https://example.org/pull/1"))!.ok).toBe(true)
      await Bun.sleep(1_000)
      expect(existsSync(f.log)).toBe(false)
      expect((await post(`What about ${LINK}?`))!.ok).toBe(true)
      await waitFor(() => existsSync(f.file))
    } finally { liveCards.env = process.env }
    liveCards.opts = { cache: f.cache, run: never }
    try { expect((await get(dir, "/live/cards"))[KEY]).toMatchObject({ n: 609, t: "feat: steward grants" }) } finally { liveCards.opts = {} }
  }, 30_000)

  test("under bun test no reader is started at all, and /live/cards reads no cache", async () => {
    const dir = fixture(), f = forge("ok")
    const say = Bun.spawnSync(["bun", L, "say", join(dir, "x.html"), `See ${LINK}`], { env: { ...f.env, NODE_ENV: "test" } })
    expect(say.exitCode).toBe(0)
    await Bun.sleep(1_500)
    expect(existsSync(f.log)).toBe(false)
    expect(await get(dir, "/live/cards")).toEqual({})
  }, 30_000)
})
