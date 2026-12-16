/**
 * Code refs open in the IDE (#231): a lifecycle board's refs all resolve to the editor instance of their repo and
 * sha, one that cannot open says why beside it, and the served editor opens each at its lines with a way back to the
 * board. The repo is a fixture committed in a fresh directory; the editor runs in a DOM against a real server.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { codeLink, codeLinkHtml, ideDir } from "./codelink.ts"
import { buildRequirements } from "../requirements/Requirements.ts"
import { buildArchitecture } from "../architecture/Architecture.ts"
import { buildIde } from "../pr/Ide.ts"

const repo = mkdtempSync(join(tmpdir(), "codelink-"))
const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim()
git("init", "-q")
mkdirSync(join(repo, "src"))
writeFileSync(join(repo, "src", "store.ts"), ["// the store", "export const notes: string[] = []", "export function save(t: string): number {", "  notes.push(t)", "  return notes.length", "}", ""].join("\n"))
writeFileSync(join(repo, "src", "server.ts"), ["import { save } from './store'", "export function handle(body: string) {", "  return save(body.trim())", "}", ""].join("\n"))
git("add", "src"); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "fixture")
const sha = git("rev-parse", "HEAD")
mkdirSync(join(repo, ".local", "requirements"), { recursive: true }); mkdirSync(join(repo, ".local", "architecture"), { recursive: true })
const servers: { stop: (f?: boolean) => void }[] = []
afterAll(() => { for (const s of servers) s.stop(true); try { git("worktree", "remove", "--force", join(ideDir(repo, sha), "ide.code")) } catch {} ; rmSync(repo, { recursive: true, force: true }) })

const REQ = (code: string[]) => `---\ntemplate: requirements\n---\n# R\n\n## G\n\n\`\`\`board-requirements\n- id: R1\n  statement: s\n  falsifier: f\n  source: x\n  priority: must\n  kind: functional\n  code: [${code.map((c) => `"${c}"`).join(", ")}]\n\`\`\`\n`
const ARCH = `---\ntemplate: architecture\n---\n# A\n\n## C\n\n\`\`\`board-components\n- id: store\n  name: Store\n  level: system\n  kind: store\n  code: ["src/store.ts:3-6"]\n\`\`\`\n\nThe handler calls it (\`src/server.ts:3\`), not \`localhost:8080\`.\n`
const reqAt = (src: string) => buildRequirements(src, { out: join(repo, ".local", "requirements", "r.board.html"), source: "r.md", sourcePath: join(repo, ".local", "requirements", "r.md") })
const archAt = (src: string) => buildArchitecture(src, { out: join(repo, ".local", "architecture", "a.board.html"), source: "a.md", sourcePath: join(repo, ".local", "architecture", "a.md"), noDiagrams: true })
const opts = { sourcePath: join(repo, ".local", "requirements", "r.md"), out: join(repo, ".local", "requirements", "r.board.html") }
/** the IDE links drawn in the page's markup (the runtime's own link template, in its script, is not one) */
const hrefs = (html: string) => [...html.matchAll(/class="(?:sref )?idelink" href="([^"']+)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&"))

describe("before the instance exists, and what can never open", () => {
  test("a ref says the IDE at its sha is not built yet, with the command that builds it", () => {
    const l = codeLink("src/store.ts:3", opts)
    expect(l.href).toBe("")
    expect(l.state).toBe("unbuilt")
    expect(l.note).toBe("IDE not built yet")
    expect(l.hint).toContain(`Ide.ts ${repo} --sha ${sha.slice(0, 8)}`)
    // a step to take, not a broken ref: never struck out, the command in its title (#247)
    const html = codeLinkHtml("src/store.ts:3", opts)
    expect(html).toContain('class="idelink pending"')
    expect(html).not.toContain("missing")
    expect(html).toContain('<span class="idenote soft">IDE not built yet</span>')
    expect(html).toContain(`Ide.ts ${repo} --sha ${sha.slice(0, 8)}`)
  })

  test("a code span naming a whole file keeps its plain link while the instance is not built, never a link to a missing IDE", () => {
    const { linkCodePaths, linkContext } = require("../Board.ts") as typeof import("../Board.ts")
    const ctx = linkContext(join(repo, "notes.md"), join(repo, "notes.html"))
    const html = linkCodePaths("<p><code>src/store.ts</code></p>", ctx)
    expect(html).toBe('<p><a class="flink" target="_blank" rel="noopener" href="src/store.ts"><code>src/store.ts</code></a></p>')
    expect(html).not.toContain("ide.html")
  })

  test("a symlinked path to the repository opens a whole file as the real path does", () => {
    const link = mkdtempSync(join(tmpdir(), "codelink-link-")), via = join(link, "repo")
    require("node:fs").symlinkSync(repo, via)
    try {
      const { fileLink } = require("./codelink.ts") as typeof import("./codelink.ts")
      // not built yet: null either way, but the path must be read inside the repo, not as ../
      expect(fileLink("src/store.ts", join(via, "src", "store.ts"), opts)).toBeNull()
      mkdirSync(ideDir(repo, sha), { recursive: true }); const page = join(ideDir(repo, sha), "ide.html"), had = require("node:fs").existsSync(page)
      if (!had) writeFileSync(page, "")
      try { expect(fileLink("src/store.ts", join(via, "src", "store.ts"), opts)?.href).toContain("ide.html#r=src/store.ts") }
      finally { if (!had) rmSync(page) }
    } finally { rmSync(link, { recursive: true, force: true }) }
  })

  test("a ref in the prose that names a file says why it cannot open, as a declared one does (#247)", () => {
    const { linkCodePaths, linkContext } = require("../Board.ts") as typeof import("../Board.ts")
    const ctx = linkContext(join(repo, "notes.md"), join(repo, "notes.html"))
    const html = linkCodePaths("<p>See <code>src/store.ts:3</code>, <code>src/store.ts:3-40</code> and <code>localhost:8080</code>.</p>", ctx)
    expect(html).toContain('<span class="idelink pending"')
    expect(html).toContain("goes past the end of src/store.ts")
    // an address only looks like a ref: it names no file and stays code
    expect(html).toContain("<code>localhost:8080</code>")
    expect(html).not.toContain("localhost:8080 is not")
  })

  test("a missing file, a line past its end and a sha that is not a commit are notes beside the ref, never links", () => {
    expect(codeLink("src/gone.ts:1", opts).note).toBe(`src/gone.ts is not in ${sha.slice(0, 8)}`)
    expect(codeLink("src/store.ts:3-40", opts).note).toBe(`src/store.ts:3-40 goes past the end of src/store.ts (6 lines at ${sha.slice(0, 8)})`)
    expect(codeLink("src/store.ts:3", { ...opts, sha: "deadbeef" }).note).toContain("sha deadbeef is not a commit")
    const html = codeLinkHtml("src/gone.ts:1", opts)
    expect(html).toContain('class="idelink missing"')
    expect(html).toContain('<span class="idenote">src/gone.ts is not in')
    expect(html).not.toContain("href=")
  })
})

describe("once built, every ref on a lifecycle board opens the editor of its repo and sha at its lines", () => {
  test("the instance is the PR board with no pull request: the editor and the tree, no review chrome", async () => {
    const { html, dir } = await buildIde(repo, "HEAD", { index: false })
    expect(dir).toBe(ideDir(repo, sha))
    const page = await Bun.file(html).text()
    expect(page).toMatch(/<body(?: data-lang="\w+")? class="prb view-author ide-only">/)
    expect(page).toContain('<span class="pr-id">IDE</span>')
    expect(page).not.toContain('id="publishGo"')
    expect(/<nav class="bar">[\s\S]*?<\/nav>/.exec(page)![0]).not.toMatch(/GitHub ↗|CI \d|no CI|data-view-as/)
  })

  test("requirements and architecture refs, and a prose ref naming a repo file, all resolve to the instance; an address stays code", () => {
    const want = (p: string) => `../ide/${sha.slice(0, 12)}/ide.html#r=${p}`
    expect(hrefs(reqAt(REQ(["src/store.ts:3-6", "src/server.ts:2"])))).toEqual([want("src/store.ts:3-6"), want("src/server.ts:2")])
    const a = archAt(ARCH)
    expect(hrefs(a)).toEqual([want("src/store.ts:3-6"), want("src/server.ts:3")])
    expect(a).toContain("<code>localhost:8080</code>")
    expect(a).not.toContain('href="localhost')
  })

  test("a code span naming a whole file of the repository opens it in the IDE; a folder or a file outside the commit keeps its plain link", () => {
    const { linkCodePaths, linkContext } = require("../Board.ts") as typeof import("../Board.ts")
    const ctx = linkContext(join(repo, ".local", "requirements", "n.md"), join(repo, ".local", "requirements", "n.html"))
    mkdirSync(join(repo, "docs"), { recursive: true }); writeFileSync(join(repo, "docs", "loose.css"), "a{}\n")
    const html = linkCodePaths("<p><code>src/store.ts</code>, <code>src</code>, <code>docs/loose.css</code></p>", ctx)
    expect(hrefs(html)).toEqual([`../ide/${sha.slice(0, 12)}/ide.html#r=src/store.ts`])
    // a folder is no file at the commit, and a file the commit lacks keeps its plain link to the file on disk
    expect(html).toContain('<a class="flink" target="_blank" rel="noopener" href="../../docs/loose.css">')
    // a file moved out of the working tree still opens: the IDE reads it at the commit
    git("mv", "src/server.ts", "src/moved.ts")
    try { expect(hrefs(linkCodePaths("<p><code>src/server.ts</code></p>", ctx))).toEqual([`../ide/${sha.slice(0, 12)}/ide.html#r=src/server.ts`]) }
    finally { git("mv", "src/moved.ts", "src/server.ts"); git("reset", "-q"); rmSync(join(repo, "docs"), { recursive: true }) }
  })

  test("a board built from the CLI reads its refs at its `sha:` frontmatter, not at HEAD", () => {
    const src = join(repo, ".local", "requirements", "pinned.md"), out = join(repo, ".local", "requirements", "pinned.board.html")
    writeFileSync(src, `---\nsha: ${sha.slice(0, 10)}\n---\n# P\n\n## Z\n\nSee \`src/store.ts\` and \`src/store.ts:3\`.\n`)
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "HEAD moves on")
    try {
      const run = Bun.spawnSync(["bun", join(import.meta.dir, "..", "Board.ts"), src, "--out", out, "--no-diagrams", "--no-sketch"], { stdout: "pipe", stderr: "pipe" })
      expect(run.exitCode).toBe(0)
      const want = (p: string) => `../ide/${sha.slice(0, 12)}/ide.html#r=${p}`
      expect(hrefs(readFileSync(out, "utf8"))).toEqual([want("src/store.ts"), want("src/store.ts:3")])
    } finally { git("reset", "-q", "--soft", sha); rmSync(src); rmSync(out, { force: true }); rmSync(out.replace(/\.html$/, ".manifest.json"), { force: true }) }
  })

  test("the snippet beside a ref is read at the board's sha, not from the working tree", () => {
    writeFileSync(join(repo, "src", "store.ts"), "// rewritten after the commit\n")
    const page = reqAt(REQ(["src/store.ts:3-6"]))
    expect(page).toContain("push")
    expect(page).not.toContain("rewritten after the commit")
    git("checkout", "-q", "--", "src/store.ts")
  })
})

describe("served, the editor opens each ref at its lines and leads back to the board", () => {
  let base = ""
  test("with the instances' folder served, a board's refs are its loopback addresses", () => {
    const dir = join(repo, ".local", "ide")
    const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (q) => { const f = Bun.file(join(dir, decodeURIComponent(new URL(q.url).pathname))); return f.size ? new Response(f) : new Response("not found", { status: 404 }) } })
    servers.push(s)
    mkdirSync(join(dir, ".live"), { recursive: true })
    writeFileSync(join(dir, ".live", "server.json"), JSON.stringify({ port: s.port, pid: process.pid, dir }))
    base = `http://127.0.0.1:${s.port}/${sha.slice(0, 12)}/ide.html`
    expect(hrefs(reqAt(REQ(["src/store.ts:3-6", "src/server.ts:2"])))).toEqual([`${base}#r=src/store.ts:3-6`, `${base}#r=src/server.ts:2`])

    const { linkCodePaths, linkContext } = require("../Board.ts") as typeof import("../Board.ts")
    const ctx = linkContext(join(repo, ".local", "requirements", "n.md"), join(repo, ".local", "requirements", "n.html"))
    expect(hrefs(linkCodePaths("<p><code>src/store.ts</code></p>", ctx))).toEqual([`${base}#r=src/store.ts`])
  })

  const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "Infinity", "NaN", "undefined", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "console", "setTimeout", "clearTimeout", "queueMicrotask", "URL", "URLSearchParams"])
  async function openIde(url: string) {
    const w = new Window({ url, width: 1400, height: 900 }) as any
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    w.fetch = (u: string, o: RequestInit) => fetch(new URL(u, url).toString(), o)
    w.document.write(await (await fetch(url.split("#")[0])).text())
    const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
    for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
    await new Promise((r) => setTimeout(r, 250))
    return w
  }

  for (const [ref, from, to, word] of [["src/store.ts:3-6", 3, 6, "notes.push"], ["src/server.ts:2", 2, 2, "handle"]] as const)
    test(`${ref} opens on its file with lines ${from} to ${to} lit, and a back link to the board`, async () => {
      const board = "http://127.0.0.1:1/r.board.html#trace"
      const w = await openIde(`${base}?from=${encodeURIComponent(board)}&label=${encodeURIComponent("R · R1")}#r=${ref}`)
      const lit = Array.from(w.document.querySelectorAll("#view tr.flash.span")).map((r: any) => Number(r.id.replace("r-R", "")))
      expect(lit).toEqual(Array.from({ length: to - from + 1 }, (_, i) => from + i))
      expect(w.document.querySelector("#view").textContent).toContain(word)
      const back = w.document.getElementById("ideBack")
      expect(back.hidden).toBe(false)
      expect(back.getAttribute("href")).toBe(board)
      expect(back.textContent).toBe("← R · R1")
    })

  test("a span link opens with one history entry: the address keeps its span and nothing is pushed on top (#247)", async () => {
    const w = await openIde(`${base}#r=src/store.ts:3-6`)
    expect(w.location.hash).toBe("#r=src%2Fstore.ts:3-6")
    expect(w.history.length).toBe(1)
  })

  test("a back address that is not a page (javascript:) is never shown", async () => {
    const w = await openIde(`${base}?from=${encodeURIComponent("javascript:alert(1)")}#r=src/server.ts:2`)
    expect(w.document.getElementById("ideBack").hidden).toBe(true)
  })

  test("a click on a ref on a board adds the board and the element to the address", () => {
    const w = new Window({ url: "http://127.0.0.1:9/r.board.html#R1" }) as any
    w.document.body.innerHTML = `<a class="idelink" href="${base}#r=src/store.ts:3" data-from="trace" data-from-label="R1"><code>x</code></a>`
    w.document.title = "R"
    const page = require("node:fs").readFileSync(join(import.meta.dir, "page.js"), "utf8")
    new Function("window", page.replace("typeof window !== \"undefined\" ? window : this", "window"))(w)
    const a = w.document.querySelector("a")
    a.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const u = new URL(a.href)
    expect(u.searchParams.get("from")).toBe("http://127.0.0.1:9/r.board.html#trace")
    expect(u.searchParams.get("label")).toBe("R · R1")
    expect(u.hash).toBe("#r=src/store.ts:3")
  })

  // the user, 2026-11-15 20:20 (#476): a code ref opens in a new tab, and still carries its way back to the board
  test("every IDE link opens in a new tab, and the click still adds the way back before the tab opens", () => {
    const tags = [archAt(ARCH), reqAt(REQ(["src/store.ts:3"])), codeLinkHtml("src/store.ts:3", opts)].flatMap((h) => [...h.matchAll(/<a class="(?:sref )?idelink"[^>]*>/g)].map((m) => m[0]))
    expect(tags.length).toBeGreaterThanOrEqual(3)
    for (const t of tags) { expect(t).toContain('target="_blank"'); expect(t).toContain('rel="noopener"') }
    // the links the runtimes draw after load, in the requirements, interfaces and CodeExplain boards
    for (const f of ["../requirements/requirements.js", "../interfaces/interfaces.js", "../codeexplain/codeexplain.js"]) {
      const js = readFileSync(join(import.meta.dir, f), "utf8")
      const drawn = [...js.matchAll(/<a class="(?:sref )?idelink" href="[^\n]*?data-from-label/g)].map((m) => m[0])
      expect(drawn.length).toBeGreaterThan(0)
      for (const d of drawn) expect(d).toContain('target="_blank" rel="noopener"')
    }
    const w = new Window({ url: "http://127.0.0.1:9/a.board.html" }) as any
    w.document.body.innerHTML = `<a class="idelink" href="${base}#r=src/store.ts:3" target="_blank" rel="noopener" data-from="c-store" data-from-label="Store"><code>x</code></a>`
    w.document.title = "A"
    new Function("window", readFileSync(join(import.meta.dir, "page.js"), "utf8").replace("typeof window !== \"undefined\" ? window : this", "window"))(w)
    const a = w.document.querySelector("a")
    let seen = ""
    // a listener on the link itself runs after the page's capture-phase handler and before the browser follows the link
    a.addEventListener("click", (e: any) => { seen = a.href; e.preventDefault() })
    a.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(new URL(seen).searchParams.get("from")).toBe("http://127.0.0.1:9/a.board.html#c-store")
    expect(a.getAttribute("target")).toBe("_blank")
  })
})
