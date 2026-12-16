/**
 * Sibling boards keep each other's breadcrumbs (#227): building a lifecycle board makes every sibling it names
 * name it back, and every crumb on every page opens its board, from disk and with each folder served by its own
 * server. Three siblings in three folders, built through the Board.ts CLI as a session builds them.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { Window } from "happy-dom"
import { frontmatterOf } from "./lifecycle.ts"

// every test spawns Board.ts builds (about 1.1 s each on an idle machine, and a build rewrites its siblings' pages,
// so one test runs 3 to 6 of them): measured 2.3 to 6.7 s a test under load 8, past bun's default 5 s. The suite runs
// beside builders and gates, so the cap leaves about 9x room over the slowest measured test; a real hang still fails.
setDefaultTimeout(60_000)

const BOARD = join(import.meta.dir, "..", "Board.ts")
const repo = mkdtempSync(join(tmpdir(), "lc-sync-"))
execFileSync("git", ["init", "-q", repo])
for (const d of ["brainstorms", "requirements", "architecture"]) mkdirSync(join(repo, ".local", d), { recursive: true })
const servers: { stop: (force?: boolean) => void }[] = []
afterAll(() => { for (const s of servers) s.stop(true); rmSync(repo, { recursive: true, force: true }) })

const src = { bs: ".local/brainstorms/x-brainstorm.md", req: ".local/requirements/x-requirements.md", arch: ".local/architecture/x-architecture.md", old: ".local/architecture/old-architecture.md" }
const abs = (rel: string) => join(repo, rel)
const write = (rel: string, fm: string, body: string) => writeFileSync(abs(rel), `---\n${fm}\n---\n${body}`)
const STICKIES = "# B\n\n## Z\n\n```board-stickies\n- title: one\n  kind: fact\n```\n"
const REQS = "# R\n\n## G\n\n```board-requirements\n- id: R1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n```\n"
const COMPS = (t: string) => `# ${t}\n\n## C\n\n\`\`\`board-components\n- id: app\n  name: App\n  level: system\n  kind: service\n\`\`\`\n`
const build = (rel: string, ...flags: string[]) => spawnSync("bun", [BOARD, abs(rel), "--no-diagrams", "--no-sketch", ...flags], { cwd: repo, encoding: "utf8" })
const fmOf = (rel: string) => frontmatterOf(readFileSync(abs(rel), "utf8"))
const pageOf = { bs: abs(".local/brainstorms/x-brainstorm.board.html"), req: abs(".local/requirements/x-requirements.board.html"), arch: abs(".local/architecture/x-architecture.board.html") }
/** each linked crumb of a page: its stage, its href and its live address */
const crumbs = (page: string) => [...readFileSync(page, "utf8").matchAll(/<a class="stage" href="([^"]*)"(?: data-live="([^"]*)")? data-stage="([^"]+)">/g)].map((m) => ({ stage: m[3]!, href: m[1]!, live: m[2] }))

// the requirements board still names an older architecture board of another scope, the case the user caught on 2026-10-26
write(src.req, "template: requirements\nlifecycle: requirements\nlifecycle-architecture: .local/architecture/old-architecture.md", REQS)
write(src.old, "template: architecture\nlifecycle: architecture", COMPS("Old"))
write(src.arch, "template: architecture\nlifecycle: architecture\nlifecycle-requirements: .local/requirements/x-requirements.md", COMPS("New"))
write(src.bs, "lifecycle: brainstorm\nlifecycle-requirements: .local/requirements/x-requirements.md\nlifecycle-architecture: .local/architecture/x-architecture.md", STICKIES)

describe("building a lifecycle board makes its siblings name it back", () => {
  test("the new architecture board takes the requirements board's Architecture crumb from the older one, and the requirements page is rebuilt", () => {
    for (const rel of [src.req, src.old]) expect(build(rel, "--no-sync").status).toBe(0)
    const before = readFileSync(abs(src.old), "utf8")
    const r = build(src.arch)
    expect(r.status, r.stderr).toBe(0)
    expect(fmOf(src.req)["lifecycle-architecture"]).toBe(src.arch)
    expect(r.stderr).toContain(`lifecycle-architecture ${src.old} → ${src.arch}`)
    expect(crumbs(pageOf.req).find((c) => c.stage === "architecture")!.href).toBe("../architecture/x-architecture.board.html")
    expect(readFileSync(abs(src.old), "utf8")).toBe(before)
  })

  test("the brainstorm, built last, is named back by both, and each learns the stages it did not know", () => {
    const r = build(src.bs)
    expect(r.status, r.stderr).toBe(0)
    expect(fmOf(src.req)["lifecycle-brainstorm"]).toBe(src.bs)
    expect(fmOf(src.arch)["lifecycle-brainstorm"]).toBe(src.bs)
    expect(fmOf(src.arch)["lifecycle-requirements"]).toBe(src.req)
    // only the frontmatter's lifecycle lines moved: the body is what was written
    expect(readFileSync(abs(src.arch), "utf8").endsWith(COMPS("New"))).toBe(true)
  })

  test("every crumb on every page opens its sibling's board from disk", () => {
    const want: Record<string, string> = { brainstorm: pageOf.bs, requirements: pageOf.req, architecture: pageOf.arch }
    for (const [name, page] of Object.entries(pageOf)) {
      const cs = crumbs(page)
      expect(cs.map((c) => c.stage).sort(), name).toEqual(Object.keys(want).filter((s) => want[s] !== page).sort())
      for (const c of cs) expect(resolve(dirname(page), c.href), `${name} → ${c.stage}`).toBe(want[c.stage]!)
      for (const c of cs) expect(existsSync(resolve(dirname(page), c.href))).toBe(true)
    }
  })

  test("a board whose siblings already name it back writes nothing but its own page", () => {
    const sources = Object.values(src).map((rel) => readFileSync(abs(rel), "utf8"))
    const r = build(src.bs)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stderr).not.toContain("Board: lifecycle:")
    expect(Object.values(src).map((rel) => readFileSync(abs(rel), "utf8"))).toEqual(sources)
  })
})

describe("each folder served on its own", () => {
  const serve = (folder: string) => {
    const dir = abs(`.local/${folder}`)
    const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (q) => { const f = join(dir, decodeURIComponent(new URL(q.url).pathname)); return existsSync(f) ? new Response(Bun.file(f)) : new Response("not found", { status: 404 }) } })
    servers.push(s)
    mkdirSync(join(dir, ".live"), { recursive: true })
    writeFileSync(join(dir, ".live", "server.json"), JSON.stringify({ port: s.port, pid: process.pid, dir }))
    return s.port
  }
  const ports = { brainstorms: 0, requirements: 0, architecture: 0 }

  test("a crumb out of its folder carries the sibling's address on that folder's server, and every one answers with the sibling's page", async () => {
    for (const f of Object.keys(ports) as (keyof typeof ports)[]) ports[f] = serve(f)
    for (const rel of [src.bs, src.req, src.arch]) expect(build(rel).status).toBe(0)
    for (const page of Object.values(pageOf)) expect(crumbs(page).length).toBe(2)
    for (const [name, page] of Object.entries(pageOf)) for (const c of crumbs(page)) {
      expect(c.live, `${name} → ${c.stage}`).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//)
      const res = await fetch(c.live!)
      expect(res.status, c.live).toBe(200)
      expect(await res.text()).toBe(readFileSync(resolve(dirname(page), c.href), "utf8"))
    }
  })

  const js = readFileSync(join(import.meta.dir, "lifecycle.js"), "utf8")
  /** the requirements page's bar run at url, nav markup optionally edited; what its brainstorm crumb and Next open once settled */
  const openBar = async (url: string, edit = (h: string) => h) => {
    const w = new Window({ url }) as any
    w.fetch = (u: string, o: RequestInit) => fetch(u, o)
    w.document.body.innerHTML = edit(/<nav class="lifecycle"[\s\S]*?<\/nav>/.exec(readFileSync(pageOf.req, "utf8"))![0])
    new Function("window", js)(w)
    w.NB.lifecycle({})
    await new Promise((r) => setTimeout(r, 150))
    return { a: w.document.querySelector('a[data-stage="brainstorm"]').getAttribute("href"), next: w.document.getElementById("nextStage").dataset.href }
  }

  test("served over http, the bar opens the live addresses once their servers answer; from disk it keeps the relative links", async () => {
    const live = crumbs(pageOf.req).find((c) => c.stage === "brainstorm")!.live
    expect(await openBar(`http://127.0.0.1:${ports.requirements}/x-requirements.board.html`)).toEqual({ a: live, next: crumbs(pageOf.req).find((c) => c.stage === "architecture")!.live })
    expect((await openBar(`file://${pageOf.req}`)).a).toBe("../brainstorms/x-brainstorm.board.html")
  })

  test("a live address whose server has stopped since the build leaves the relative link", async () => {
    const dead = Bun.serve({ port: 0, fetch: () => new Response("") }), port = dead.port
    dead.stop(true)
    const r = await openBar(`http://127.0.0.1:${ports.requirements}/x-requirements.board.html`, (h) => h.replace(/data-live="http:\/\/127\.0\.0\.1:\d+\/x-brainstorm/, `data-live="http://127.0.0.1:${port}/x-brainstorm`))
    expect(r.a).toBe("../brainstorms/x-brainstorm.board.html")
  })

  test("a crumb out of a served folder to a folder no server serves is named by the build, with what to serve", () => {
    const rec = abs(".local/architecture/.live/server.json"), kept = readFileSync(rec, "utf8")
    rmSync(rec)
    const r = build(src.req)
    writeFileSync(rec, kept)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stderr).toContain("Board: lifecycle: lifecycle-architecture: .local/architecture/x-architecture.board.html is outside this board's folder and no Live server serves its folder")
    expect(r.stderr).toContain("serve .local/architecture")
    expect(r.stderr).not.toContain("lifecycle-brainstorm: .local/brainstorms")
  })

  test("a sibling named by its loopback URL is found through its server and names this board back by this board's own URL", () => {
    const reqUrl = crumbs(pageOf.bs).find((c) => c.stage === "requirements")!.live!
    write(src.bs, `lifecycle: brainstorm\nlifecycle-requirements: ${reqUrl}\nlifecycle-architecture: ${src.arch}`, STICKIES)
    writeFileSync(abs(src.req), readFileSync(abs(src.req), "utf8").replace(/^lifecycle-brainstorm:.*\n/m, ""))
    const r = build(src.bs)
    expect(r.status, r.stderr).toBe(0)
    expect(fmOf(src.req)["lifecycle-brainstorm"]).toBe(`http://127.0.0.1:${ports.brainstorms}/x-brainstorm.board.html`)
  })

  test("a URL form this board cannot give (its folder not served) fails, naming the sibling and the key", () => {
    rmSync(abs(".local/brainstorms/.live/server.json"))
    writeFileSync(abs(src.req), readFileSync(abs(src.req), "utf8").replace(/^lifecycle-brainstorm:.*\n/m, ""))
    const r = build(src.bs)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`${src.req}: lifecycle-brainstorm must name this board by a loopback URL`)
  })

  test("a sibling whose rebuild fails fails the build, after its key is synced", () => {
    write(".local/requirements/z-requirements.md", "template: requirements\nlifecycle: requirements", "# Z\n\n## G\n\n```board-requirements\n- id: R1\n  statement: s\n```\n")
    writeFileSync(abs(".local/requirements/z-requirements.html"), "<p>an older build</p>")
    write(".local/brainstorms/z-brainstorm.md", "lifecycle: brainstorm\nlifecycle-requirements: .local/requirements/z-requirements.md", STICKIES)
    const r = build(".local/brainstorms/z-brainstorm.md")
    expect(r.status).toBe(1)
    expect(r.stderr).toContain("Board: lifecycle: rebuilding .local/requirements/z-requirements.html failed")
    expect(fmOf(".local/requirements/z-requirements.md")["lifecycle-brainstorm"]).toBe(".local/brainstorms/z-brainstorm.md")
  })

  test("a sibling key naming a board of another stage fails, naming both", () => {
    write(".local/brainstorms/y-brainstorm.md", `lifecycle: brainstorm\nlifecycle-interfaces: ${src.old}`, STICKIES)
    const r = build(".local/brainstorms/y-brainstorm.md")
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`lifecycle-interfaces names ${src.old}, whose stage is architecture`)
  })
})
