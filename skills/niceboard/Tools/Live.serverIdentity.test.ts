// A live server is known by the folder it serves, not by its port, and a board it does not hold gets a page that says where it is.
// Why: `url` read a stale server.json naming port 4390, the ping on 4390 answered "ok" from the server of
// another folder, and the user got a link that opened a bare "not found".
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { running, serve } from "./Live.ts"
import { liveServers, nearest, notFoundPage } from "./shared/livePages.ts"

let root = "", a = "", b = ""
const servers: { stop: (force?: boolean) => void }[] = []
const was = process.env.NICEBOARD_LIVE_REGISTRY
const BOARD = "<!doctype html><html><head></head><body><p>board</p></body></html>"

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "live-identity-")))
  a = join(root, "a"); b = join(root, "b")
  mkdirSync(a); mkdirSync(b)
  writeFileSync(join(a, "alpha-facts-2026.board.html"), BOARD)
  writeFileSync(join(b, "beta-lessons-2026.board.html"), BOARD)
  process.env.NICEBOARD_LIVE_REGISTRY = join(root, "registry")
})
afterEach(() => {
  for (const s of servers.splice(0)) s.stop(true)
  rmSync(root, { recursive: true, force: true })
  if (was === undefined) delete process.env.NICEBOARD_LIVE_REGISTRY
  else process.env.NICEBOARD_LIVE_REGISTRY = was
})

const start = (dir: string) => { const s = serve(dir, 0); servers.push(s); return s }

describe("which server serves a folder", () => {
  test("a record pointing at a port another folder's server holds is not running, and is removed", async () => {
    const sb = start(b)
    mkdirSync(join(a, ".live"), { recursive: true })
    writeFileSync(join(a, ".live", "server.json"), JSON.stringify({ port: sb.port, pid: 1, dir: a }))
    expect(await running(a)).toBeNull()
    expect(existsSync(join(a, ".live", "server.json"))).toBe(false)
  })

  test("the folder's own server is found", async () => {
    const sa = start(a)
    expect((await running(a))?.port).toBe(sa.port)
  })

  test("every started server is in the registry with its folder", () => {
    const sa = start(a), sb = start(b)
    const got = liveServers().map((s) => [s.port, s.dir])
    expect(got).toContainEqual([sa.port, a])
    expect(got).toContainEqual([sb.port, b])
  })

  // 2026-11-23: a full Live run left 26 records of /tmp test servers in ~/.local/state/niceboard/live-servers
  test("a test run that names no registry writes nothing to the real one", () => {
    const state = join(root, "state"), xdg = process.env.XDG_STATE_HOME
    process.env.XDG_STATE_HOME = state
    delete process.env.NICEBOARD_LIVE_REGISTRY
    try {
      start(a)
      expect(existsSync(join(state, "niceboard", "live-servers"))).toBe(false)
    } finally {
      if (xdg === undefined) delete process.env.XDG_STATE_HOME
      else process.env.XDG_STATE_HOME = xdg
    }
  })

  test("a dead server's registry record is dropped", () => {
    const reg = process.env.NICEBOARD_LIVE_REGISTRY!
    mkdirSync(reg, { recursive: true })
    writeFileSync(join(reg, "1.json"), JSON.stringify({ port: 1, pid: 2 ** 22 + 7, dir: a }))
    expect(liveServers().some((s) => s.port === 1)).toBe(false)
    expect(existsSync(join(reg, "1.json"))).toBe(false)
  })
})

describe("the not found page", () => {
  test("a board served by another server links to it, with the folder it lives in", async () => {
    const sa = start(a), sb = start(b)
    const r = await fetch(`http://127.0.0.1:${sa.port}/beta-lessons-2026.board.html`)
    expect(r.status).toBe(404)
    expect(r.headers.get("content-type")).toContain("text/html")
    const html = await r.text()
    expect(html).toContain(`http://127.0.0.1:${sb.port}/beta-lessons-2026.board.html`)
    expect(html).toContain(b)
    expect(html).toContain("alpha-facts-2026.board.html")
  })

  test("a board nobody serves says so and tells how to serve it", async () => {
    const sa = start(a)
    const html = await (await fetch(`http://127.0.0.1:${sa.port}/nowhere.board.html`)).text()
    expect(html).toContain("Aucun autre serveur live")
    expect(html).toContain("Live.ts serve")
  })

  test("what was asked is escaped", () => {
    const html = notFoundPage({ asked: "<script>x</script>.html", dir: a, port: 1, boards: [], elsewhere: [] })
    expect(html).not.toContain("<script>x")
  })

  test("close names share words with the name asked", () => {
    expect(nearest("marc-n8n-faits.board.html", ["marc-n8n-alternatives-faits-2026.board.html", "other.board.html"])).toEqual(["marc-n8n-alternatives-faits-2026.board.html"])
  })

  // 2026-11-23 screenshot: n8n-lessons listed item84941-shared-secrets as near, on "board" and the date digits alone
  test("a board sharing only `board` and a date is not near", () => {
    const asked = "n8n-lessons-acme-brainstorm-2026-11-22.board.html"
    expect(nearest(asked, ["item84941-shared-secrets-11255-faits-2026-10-13.board.html", "board-2026-11-22.board.html"])).toEqual([])
    expect(nearest(asked, ["n8n-lessons-acme-2026-10-01.board.html", "item84941-shared-secrets-11255-faits-2026-11-22.board.html"])).toEqual(["n8n-lessons-acme-2026-10-01.board.html"])
  })

  test("the index and a refused path are pages too", async () => {
    const sa = start(a)
    const idx = await (await fetch(`http://127.0.0.1:${sa.port}/`)).text()
    expect(idx).toContain("alpha-facts-2026.board.html")
    expect(idx).toContain("<main>")
    const r = await fetch(`http://127.0.0.1:${sa.port}/.live/server.json`)
    expect(r.status).toBe(403)
    expect(await r.text()).toContain("<main>")
  })
})
