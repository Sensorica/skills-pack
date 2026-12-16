// Live.ts keeps the pill's `live:start-session` as a request in a queue a host reads.
// The queue is a file beside the board (`x.launch.json`); Live.ts never starts anything, only a host empties it.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { inject, liveResponse } from "./Live.ts"
import { buildBoard, parseBoard } from "./Board.ts"
import { drawerGate, drawerSecret, SECRET_HEADER } from "./shared/drawer-secret.ts"
import { ask, done, expire, LAUNCH_TTL_MS, launchPath, LOCK_STALE_MS, take, update, type LaunchRequest, type LaunchState } from "./shared/launch-queue.ts"
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
drawerGate.enforce = false

const T0 = "2026-11-28T10:00:00.000Z"
const req = (id = "r1", asked = T0): LaunchRequest => ({ id, board: "x.html", folder: "/d", source: "b.md", asked })
const NONE: LaunchState = { state: "none" }

describe("launch-queue: pure transitions", () => {
  test("launchPath keeps the request beside the board, as its other sidecars", () => {
    expect(launchPath("/d/x.html")).toBe("/d/x.launch.json")
    expect(launchPath("/d/x.htm")).toBe("/d/x.launch.json")
  })

  test("ask on an empty queue leaves a pending request", () => {
    expect(ask(NONE, req())).toEqual({ state: "pending", request: req() })
  })

  test("a second ask while one waits or is taken gives back the same request", () => {
    const p = ask(NONE, req("r1"))
    expect(ask(p, req("r2"))).toEqual(p)
    const t = take(p, "r1", "herdr", T0).next
    expect(ask(t, req("r2"))).toEqual(t)
  })

  test("a request that ended (launched, refused, expired) lets a new one in", () => {
    const l: LaunchState = { state: "launched", request: req("r1"), terminal: "t1", at: T0 }
    expect(ask(l, req("r2"))).toEqual({ state: "pending", request: req("r2") })
    const r: LaunchState = { state: "refused", request: req("r1"), why: "x", at: T0 }
    expect(ask(r, req("r2")).state).toBe("pending")
    const e: LaunchState = { state: "expired", request: req("r1"), why: "x", at: T0 }
    expect(ask(e, req("r2")).state).toBe("pending")
  })

  test("take: the first wins, the second does not, a wrong id never does", () => {
    const p = ask(NONE, req("r1"))
    const a = take(p, "r1", "herdr-a", T0)
    expect(a.won).toBe(true)
    expect(a.next).toEqual({ state: "taken", request: req("r1"), by: "herdr-a", at: T0 })
    const b = take(a.next, "r1", "herdr-b", T0)
    expect(b.won).toBe(false)
    expect(b.next).toEqual(a.next)
    expect(take(p, "other", "h", T0).won).toBe(false)
    expect(take(NONE, "r1", "h", T0).won).toBe(false)
  })

  test("done: a taken request becomes launched with its terminal, or refused with why", () => {
    const t = take(ask(NONE, req("r1")), "r1", "h", T0).next
    expect(done(t, "r1", { terminal: "term-7" }, T0)).toEqual({ state: "launched", request: req("r1"), terminal: "term-7", at: T0 })
    expect(done(t, "r1", { refused: "label too long" }, T0)).toEqual({ state: "refused", request: req("r1"), why: "label too long", at: T0 })
    expect(done(t, "other", { terminal: "x" }, T0)).toEqual(t)
    const p = ask(NONE, req("r1"))
    expect(done(p, "r1", { terminal: "x" }, T0)).toEqual(p) // never taken: nothing to finish
  })

  test("expire: a request nobody took within the TTL expires, one still young does not", () => {
    const p = ask(NONE, req("r1", T0))
    const t0 = Date.parse(T0)
    expect(expire(p, t0 + LAUNCH_TTL_MS - 1)).toEqual(p)
    const e = expire(p, t0 + LAUNCH_TTL_MS)
    expect(e.state).toBe("expired")
    expect(e.state === "expired" && e.why).toContain("10 minutes")
    expect(expire(NONE, t0 + 10 * LAUNCH_TTL_MS)).toEqual(NONE)
    const l: LaunchState = { state: "launched", request: req(), terminal: "t", at: T0 }
    expect(expire(l, t0 + 10 * LAUNCH_TTL_MS)).toEqual(l)
  })
})

let dir = ""
const BOARD_HTML = "<!doctype html><html><head></head><body><p>board</p></body></html>"
const call = (path: string, f: string | null, method = "GET", body?: unknown, extra = "") =>
  liveResponse(dir, new Request(`http://127.0.0.1${path}${f ? `?f=${f}` : "?"}${extra}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), path, new Map())
const json = async (r: Response | null) => (await r!.json()) as any

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "live-launch-")))
  writeFileSync(join(dir, "x.html"), BOARD_HTML)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("Live /live/launch routes", () => {
  test("rouge d'abord: the route exists and starts empty", async () => {
    const r = await call("/live/launch", "x.html")
    expect(r!.status).toBe(200)
    expect(await json(r)).toEqual({ state: "none" })
  })

  test("a request is left, read as pending, taken once (the second take gets 409), and finished with a terminal", async () => {
    const posted = await json(await call("/live/launch", "x.html", "POST", { source: "docs/b.md" }))
    expect(posted.state).toBe("pending")
    expect(posted.request).toMatchObject({ board: "x.html", source: "docs/b.md" })
    expect(JSON.parse(readFileSync(join(dir, "x.launch.json"), "utf8")).request.folder).toBe(dir) // kept on disk for a host, never sent out
    const id = posted.request.id as string

    // a second ask while it waits gives the same request
    expect((await json(await call("/live/launch", "x.html", "POST", {}))).request.id).toBe(id)
    expect((await json(await call("/live/launch", "x.html"))).state).toBe("pending")

    const pending = await json(await call("/live/launch/pending", null))
    expect(pending.pending.map((q: LaunchRequest) => q.id)).toEqual([id])

    const won = await call("/live/launch/take", "x.html", "POST", undefined, `&id=${id}&by=herdr-1`)
    expect(won!.status).toBe(200)
    const lost = await call("/live/launch/take", "x.html", "POST", undefined, `&id=${id}&by=herdr-2`)
    expect(lost!.status).toBe(409)
    expect((await json(await call("/live/launch", "x.html"))).by).toBe("herdr-1")
    expect((await json(await call("/live/launch/pending", null))).pending).toEqual([])

    const fin = await call("/live/launch/done", "x.html", "POST", { terminal: "term-3" }, `&id=${id}`)
    expect(fin!.status).toBe(200)
    expect(await json(await call("/live/launch", "x.html"))).toMatchObject({ state: "launched", terminal: "term-3" })
  })

  test("a refusal from the host is kept and shown", async () => {
    const id = (await json(await call("/live/launch", "x.html", "POST", {}))).request.id
    await call("/live/launch/take", "x.html", "POST", undefined, `&id=${id}&by=h`)
    await call("/live/launch/done", "x.html", "POST", { refused: "a source over 64 characters" }, `&id=${id}`)
    expect(await json(await call("/live/launch", "x.html"))).toMatchObject({ state: "refused", why: "a source over 64 characters" })
  })

  test("a request nobody takes expires, and the state says so", async () => {
    const old = new Date(Date.now() - LAUNCH_TTL_MS - 1000).toISOString()
    writeFileSync(join(dir, "x.launch.json"), JSON.stringify({ state: "pending", request: { ...req("old", old), folder: dir } }))
    const s = await json(await call("/live/launch", "x.html"))
    expect(s.state).toBe("expired")
    expect((await json(await call("/live/launch/pending", null))).pending).toEqual([])
    // and a new ask gets in
    expect((await json(await call("/live/launch", "x.html", "POST", {}))).state).toBe("pending")
  })

  test("a refused source: absolute, climbing, or too long names no source", async () => {
    for (const bad of ["/etc/passwd", "../x.md", "a/../../x.md", "x".repeat(600), 7]) {
      rmSync(join(dir, "x.launch.json"), { force: true })
      expect((await json(await call("/live/launch", "x.html", "POST", { source: bad }))).request.source).toBe(null)
    }
  })

  test("two asks at once leave one request", async () => {
    const [a, b] = await Promise.all([call("/live/launch", "x.html", "POST", {}), call("/live/launch", "x.html", "POST", {})])
    expect((await json(a)).request.id).toBe((await json(b)).request.id)
  })

  test("writes are atomic: the file holds whole JSON and no temp file is left", async () => {
    await call("/live/launch", "x.html", "POST", {})
    expect(JSON.parse(readFileSync(join(dir, "x.launch.json"), "utf8")).state).toBe("pending")
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([])
  })

  test("a board that does not exist, or no board named, is a 404; a take without an id is a 400", async () => {
    expect((await call("/live/launch", "nope.html"))!.status).toBe(404)
    expect((await call("/live/launch", null, "POST"))!.status).toBe(404)
    await call("/live/launch", "x.html", "POST", {})
    expect((await call("/live/launch/take", "x.html", "POST"))!.status).toBe(400)
  })

  test("a board in a subfolder keeps its request there, and pending finds it", async () => {
    mkdirSync(join(dir, "sub"))
    writeFileSync(join(dir, "sub", "y.html"), BOARD_HTML)
    const id = (await json(await call("/live/launch", "y.html", "POST", {}))).request.id
    expect(existsSync(join(dir, "sub", "y.launch.json"))).toBe(true)
    expect((await json(await call("/live/launch", "y.html", "GET"))).request.board).toBe("sub/y.html")
    expect((await json(await call("/live/launch/pending", null))).pending.map((q: LaunchRequest) => q.id)).toEqual([id])
  })

  test("A3: no process is started by any launch route, and neither source names herdr-core or hc", async () => {
    const spawn = spyOn(Bun, "spawn"), sync = spyOn(Bun, "spawnSync")
    try {
      const id = (await json(await call("/live/launch", "x.html", "POST", {}))).request.id
      await call("/live/launch", "x.html")
      await call("/live/launch/pending", null)
      await call("/live/launch/take", "x.html", "POST", undefined, `&id=${id}&by=h`)
      await call("/live/launch/done", "x.html", "POST", { terminal: "t" }, `&id=${id}`)
      expect(spawn).not.toHaveBeenCalled()
      expect(sync).not.toHaveBeenCalled()
    } finally { spawn.mockRestore(); sync.mockRestore() }
    for (const f of ["Live.ts", "shared/launch-queue.ts"]) expect(readFileSync(join(import.meta.dir, f), "utf8")).not.toMatch(/herdr-core|\bhc\b/)
  })
})

// demo#849 review (builder#67): the queue is shared by processes (a host and the server, two hosts), so « the first take wins »
// has to hold across processes, not only inside one.
describe("launch-queue update: one writer at a time, across processes", () => {
  const pending = (id = "r1"): LaunchState => ask(NONE, req(id, new Date().toISOString()))
  const leftovers = () => readdirSync(dir).filter((f) => !f.endsWith(".launch.json") && f !== "x.html")
  const slow = (f: () => void) => { const t = Date.now(); f(); return Date.now() - t }

  test("the lock and the temp file are gone after an update, after a throw, and after a rename that fails", () => {
    const f = join(dir, "q.launch.json")
    update(f, (s) => ({ next: pending(), out: s.state }))
    expect(JSON.parse(readFileSync(f, "utf8")).state).toBe("pending")
    expect(leftovers()).toEqual([])
    expect(() => update(f, () => { throw new Error("boom") })).toThrow("boom")
    expect(leftovers()).toEqual([])
    // the queue path is a folder with something in it: the temp file is written, the rename onto it fails
    const bad = join(dir, "bad.launch.json")
    mkdirSync(bad); writeFileSync(join(bad, "keep"), "x")
    expect(() => update(bad, () => ({ next: pending(), out: 0 }))).toThrow()
    expect(leftovers().filter((n) => n !== "bad.launch.json")).toEqual([])
    // and the lock is not left behind to wedge the next update
    expect(update(f, (s) => ({ next: s, out: s.state }))).toBe("pending")
  })

  test("a lock whose owner is dead is broken, so a crashed process cannot wedge every later update", () => {
    const f = join(dir, "q.launch.json")
    const dead = Bun.spawnSync(["true"]).pid
    writeFileSync(`${f}.lock`, String(dead))
    expect(slow(() => { expect(update(f, () => ({ next: pending(), out: 1 }))).toBe(1) })).toBeLessThan(1000)
    expect(existsSync(`${f}.lock`)).toBe(false)
  })

  test("a lock older than the staleness limit is broken even when its owner pid is alive, or unreadable", () => {
    for (const body of [String(process.pid), "not a pid", ""]) {
      const f = join(dir, `s${body.length}.launch.json`)
      writeFileSync(`${f}.lock`, body)
      const old = new Date(Date.now() - LOCK_STALE_MS - 2000)
      utimesSync(`${f}.lock`, old, old)
      expect(slow(() => { expect(update(f, () => ({ next: pending(), out: 1 }))).toBe(1) })).toBeLessThan(1000)
      expect(existsSync(`${f}.lock`)).toBe(false)
    }
  })

  test("two bun processes racing to take 300 queues: no queue is won twice, none is lost, nothing is left behind", async () => {
    const N = 300
    for (let i = 0; i < N; i++) writeFileSync(join(dir, `q${i}.launch.json`), JSON.stringify(pending("r1")))
    const startAt = String(Date.now() + 1500)
    const worker = join(import.meta.dir, "shared", "launch-queue.race-worker.ts")
    const run = (by: string) => Bun.spawn([process.execPath, worker, dir, String(N), startAt, by], { stdout: "pipe", stderr: "pipe" })
    const procs = [run("a"), run("b")]
    const outs = await Promise.all(procs.map(async (p) => ({ out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited })))
    for (const o of outs) expect([o.code, o.err]).toEqual([0, ""])
    const wins = outs.map((o) => JSON.parse(o.out) as { by: string; won: number[] })
    const times = new Array<number>(N).fill(0)
    for (const w of wins) for (const i of w.won) times[i]!++
    const double = times.filter((t) => t > 1).length, none = times.filter((t) => t === 0).length
    console.log(`two-process take race over ${N} queues: a won ${wins[0]!.won.length}, b won ${wins[1]!.won.length}, double wins ${double}, lost ${none}`)
    expect(double).toBe(0)
    expect(none).toBe(0)
    for (const w of wins) for (const i of w.won) expect(JSON.parse(readFileSync(join(dir, `q${i}.launch.json`), "utf8")).by).toBe(w.by)
    expect(leftovers()).toEqual([])
  }, 60_000)
})

describe("launch-queue: who may finish a request", () => {
  test("done checks the taker when it is named: another host cannot end a request it did not take", () => {
    const t = take(ask(NONE, req("r1")), "r1", "herdr-a", T0).next
    expect(done(t, "r1", { terminal: "x" }, T0, "herdr-b")).toEqual(t)
    expect(done(t, "r1", { terminal: "x" }, T0, "herdr-a").state).toBe("launched")
    expect(done(t, "r1", { terminal: "x" }, T0).state).toBe("launched") // a host that names nobody keeps working
  })

  test("over the route, a done from the wrong taker gets 409 and the request stays taken", async () => {
    const id = (await json(await call("/live/launch", "x.html", "POST", {}))).request.id
    await call("/live/launch/take", "x.html", "POST", undefined, `&id=${id}&by=herdr-a`)
    expect((await call("/live/launch/done", "x.html", "POST", { terminal: "t" }, `&id=${id}&by=herdr-b`))!.status).toBe(409)
    expect((await json(await call("/live/launch", "x.html"))).state).toBe("taken")
    expect((await call("/live/launch/done", "x.html", "POST", { terminal: "t" }, `&id=${id}&by=herdr-a`))!.status).toBe(200)
  })
})

describe("Live /live/launch: reads never write, and say nothing about this machine's paths", () => {
  const overdue = () => new Date(Date.now() - LAUNCH_TTL_MS - 1000).toISOString()

  test("GET /live/launch on an overdue request answers expired and leaves the file and the folder as they were", async () => {
    const f = join(dir, "x.launch.json")
    writeFileSync(f, JSON.stringify({ state: "pending", request: { ...req("old", overdue()), folder: dir } }))
    const past = new Date(Date.now() - 60_000); utimesSync(f, past, past)
    const before = { text: readFileSync(f, "utf8"), mtime: statSync(f).mtimeMs, names: readdirSync(dir).sort() }
    expect((await json(await call("/live/launch", "x.html"))).state).toBe("expired")
    expect((await json(await call("/live/launch/pending", null))).pending).toEqual([])
    expect({ text: readFileSync(f, "utf8"), mtime: statSync(f).mtimeMs, names: readdirSync(dir).sort() }).toEqual(before)
  })

  test("a write settles it: the next ask over an overdue request keeps the new request", async () => {
    writeFileSync(join(dir, "x.launch.json"), JSON.stringify({ state: "pending", request: { ...req("old", overdue()), folder: dir } }))
    const posted = await json(await call("/live/launch", "x.html", "POST", {}))
    expect(posted.state).toBe("pending")
    expect(posted.request.id).not.toBe("old")
    expect(JSON.parse(readFileSync(join(dir, "x.launch.json"), "utf8")).request.id).toBe(posted.request.id)
  })

  test("GET /live/launch/pending names boards relative to the served folder and never the folder's absolute path", async () => {
    mkdirSync(join(dir, "sub"))
    writeFileSync(join(dir, "sub", "y.html"), BOARD_HTML)
    await call("/live/launch", "x.html", "POST", { source: "docs/b.md" })
    await call("/live/launch", "y.html", "POST", {})
    const r = await call("/live/launch/pending", null)
    const text = await r!.text()
    expect(text).not.toContain(dir)
    expect(text).not.toContain(tmpdir())
    const { pending } = JSON.parse(text) as { pending: Array<Record<string, unknown>> }
    expect(pending.map((q) => q.board).sort()).toEqual(["sub/y.html", "x.html"])
    for (const q of pending) expect(q).not.toHaveProperty("folder")
    // the board's own state does not carry it either
    expect(await (await call("/live/launch", "x.html"))!.text()).not.toContain(dir)
  })

  test("pending refuses a subfolder that is a symlink leading out of the served folder", async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "live-launch-outside-")))
    try {
      writeFileSync(join(outside, "z.launch.json"), JSON.stringify({ state: "pending", request: { ...req("leak", new Date().toISOString()), board: "z.html", folder: outside } }))
      symlinkSync(outside, join(dir, "link"))
      mkdirSync(join(dir, "real")); writeFileSync(join(dir, "real", "w.launch.json"), JSON.stringify({ state: "pending", request: { ...req("ok", new Date().toISOString()), board: "real/w.html", folder: dir } }))
      const ids = ((await json(await call("/live/launch/pending", null))).pending as LaunchRequest[]).map((q) => q.id)
      expect(ids).toEqual(["ok"])
    } finally { rmSync(outside, { recursive: true, force: true }) }
  })
})

describe("launch: a body that drops the source says so", () => {
  test("a body over 2000 characters leaves the request without a source and the answer says why", async () => {
    const r = await json(await call("/live/launch", "x.html", "POST", { source: "b.md", pad: "x".repeat(2100) }))
    expect(r.request.source).toBe(null)
    expect(r.note).toContain("2000")
  })
  test("a source that is refused says so too, and an accepted one carries no note", async () => {
    expect((await json(await call("/live/launch", "x.html", "POST", { source: "/etc/passwd" }))).note).toContain("source")
    rmSync(join(dir, "x.launch.json"), { force: true })
    expect((await json(await call("/live/launch", "x.html", "POST", { source: "docs/b.md" }))).note).toBeUndefined()
  })
})

// The gate on the write routes (demo#503): the tests above run with it off; these run it on, with a secret of their own in a
// throwaway folder, so no real drawer secret is read or written.
describe("Live /live/launch write routes behind the drawer secret", () => {
  let root = ""
  const was = { file: process.env.NICEBOARD_DRAWER_SECRET_FILE, gate: drawerGate.enforce }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "live-launch-gate-"))
    process.env.NICEBOARD_DRAWER_SECRET_FILE = join(root, "secret")
    drawerGate.enforce = true
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    if (was.file === undefined) delete process.env.NICEBOARD_DRAWER_SECRET_FILE
    else process.env.NICEBOARD_DRAWER_SECRET_FILE = was.file
    drawerGate.enforce = was.gate
  })
  const send = (path: string, method: string, headers: Record<string, string> = {}, body?: unknown, extra = "") =>
    liveResponse(dir, new Request(`http://127.0.0.1${path}?f=x.html${extra}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), path, new Map())
  const signed = () => ({ [SECRET_HEADER]: drawerSecret() })

  test("an unsigned or wrongly signed ask, take or done gets 403 and changes nothing", async () => {
    const asked = await json(await send("/live/launch", "POST", signed(), {}))
    const id = asked.request.id as string
    const before = readFileSync(join(dir, "x.launch.json"), "utf8")
    for (const h of [{}, { [SECRET_HEADER]: "wrong" }]) {
      expect((await send("/live/launch", "POST", h, {}))!.status).toBe(403)
      expect((await send("/live/launch/take", "POST", h, undefined, `&id=${id}&by=h`))!.status).toBe(403)
      expect((await send("/live/launch/done", "POST", h, { terminal: "t" }, `&id=${id}`))!.status).toBe(403)
    }
    expect(readFileSync(join(dir, "x.launch.json"), "utf8")).toBe(before)
  })

  test("an unsigned ask on a board with no queue leaves no queue file", async () => {
    expect((await send("/live/launch", "POST", {}, {}))!.status).toBe(403)
    expect(existsSync(join(dir, "x.launch.json"))).toBe(false)
  })

  test("signed, the same writes go through; the reads need no secret", async () => {
    const asked = await json(await send("/live/launch", "POST", signed(), {}))
    expect(asked.state).toBe("pending")
    expect((await send("/live/launch", "GET"))!.status).toBe(200)
    expect((await send("/live/launch/pending", "GET"))!.status).toBe(200)
    expect((await send("/live/launch/take", "POST", signed(), undefined, `&id=${asked.request.id}&by=h`))!.status).toBe(200)
    expect((await send("/live/launch/done", "POST", signed(), { terminal: "t" }, `&id=${asked.request.id}`))!.status).toBe(200)
  })
})

describe("the pill's start without a host page", () => {
  const BRD = buildBoard(parseBoard("# Brain\n\n## Ideas\n\n```board-stickies\n- title: An idea\n```\n"), { out: "/tmp/x.html", source: "b.md", noDiagrams: true, noSketch: true })
  const OUT = inject(BRD, "/d/x.html", "123")
  const SCRIPT = OUT.slice(OUT.lastIndexOf("<script>(function(){var D=") + 8, OUT.lastIndexOf("</script>"))

  // a tiny server the page talks to: the queue state lives here, as on the real route
  async function render(opts: { queue: boolean; host?: boolean; start?: LaunchState }) {
    const w = new Window({ url: "http://127.0.0.1/x.html" }) as any
    w.document.write(OUT.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (opts.host) w.document.documentElement.classList.add("live-host-start")
    let st: LaunchState = opts.start ?? NONE
    const posts: string[] = []
    const fetch = (u: string, o?: { method?: string }) => {
      if (u.startsWith("/live/launch")) {
        if (!opts.queue) return Promise.resolve({ ok: true, json: () => Promise.resolve([]), text: () => Promise.resolve("") })
        if (o?.method === "POST") { posts.push(u); st = ask(st, req("p1", new Date().toISOString())) }
        return Promise.resolve({ ok: true, json: () => Promise.resolve(st), text: () => Promise.resolve("") })
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve(u.startsWith("/live/listeners") ? { listeners: [], staleMs: 1 } : []), text: () => Promise.resolve("123") })
    }
    const ticks: Array<() => void> = []
    new Function("window", "document", "location", "localStorage", "fetch", "setInterval", SCRIPT)(w, w.document, w.location, w.localStorage, fetch, (f: () => void) => { ticks.push(f); return 0 })
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await Bun.sleep(0) }
    await flush()
    const d = w.document
    return { w, d, posts, set: (s: LaunchState) => { st = s }, poll: async () => { ticks.forEach((t) => t()); await flush() }, flush, start: () => d.querySelector("#liveWho [data-live-start]"), short: () => d.querySelector("#liveWho .s").textContent as string, det: () => d.querySelector("#liveWho .det").textContent as string }
  }

  test("with a queue behind the page, nobody listening offers the start, and a click leaves one request", async () => {
    const p = await render({ queue: true })
    const b = p.start()
    expect(b).not.toBe(null)
    b.click(); b.click()
    await p.flush()
    expect(p.posts.length).toBe(1)
  })

  test("the pill says it is waiting while nobody takes the request", async () => {
    const p = await render({ queue: true })
    p.start().click()
    await p.flush()
    expect(p.short()).toContain("waiting")
    expect(p.start().disabled).toBe(true)
    await p.poll()
    expect(p.short()).toContain("waiting")
  })

  test("a reloaded page finds a request already waiting and still says so", async () => {
    const p = await render({ queue: true, start: ask(NONE, req("old", new Date().toISOString())) })
    expect(p.short()).toContain("waiting")
  })

  test("taken, launched, refused and expired are each said, and refused or expired let the reader ask again", async () => {
    const p = await render({ queue: true })
    const r = req("p1", new Date().toISOString())
    p.set({ state: "taken", request: r, by: "herdr-1", at: T0 }); await p.poll()
    expect(p.det()).toContain("herdr-1")
    p.set({ state: "launched", request: r, terminal: "term-9", at: T0 }); await p.poll()
    expect(p.det()).toContain("term-9")
    p.set({ state: "refused", request: r, why: "label too long", at: T0 }); await p.poll()
    expect(p.det()).toContain("label too long")
    expect(p.start().disabled).toBe(false)
    p.set({ state: "expired", request: r, why: "nobody took it in 10 minutes", at: T0 }); await p.poll()
    expect(p.det()).toContain("nobody took it")
    expect(p.start().disabled).toBe(false)
  })

  test("a host page keeps today's event and never touches the queue", async () => {
    const p = await render({ queue: true, host: true })
    const asked: unknown[] = []
    p.w.addEventListener("live:start-session", (e: unknown) => asked.push(e))
    p.start().click()
    await p.flush()
    expect(asked.length).toBe(1)
    expect(p.posts.length).toBe(0)
  })
})
