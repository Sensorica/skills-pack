import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { filesOf, gatherLocal, slugOf, type ForgeDeps } from "./Gather.ts"
import { Window } from "happy-dom"
import { buildPR } from "./PR.ts"
import { localPulse } from "./Watch.ts"

// A branch with no forge PR (the Implementation stage of the lifecycle): a fixture repo with a base commit on main and
// a head branch adding two files and a test, gathered from local git alone.
const root = mkdtempSync(join(tmpdir(), "local-board-"))
const repo = join(root, "repo")
const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" })
  if (r.exitCode !== 0) throw new Error(r.stderr.toString())
  return r.stdout.toString().trim()
}
mkdirSync(repo)
git("init", "-q", "-b", "main")
writeFileSync(join(repo, "README.md"), "# fixture\n")
git("add", "README.md")
git("commit", "-q", "-m", "base")
git("checkout", "-q", "-b", "feat/two-files")
mkdirSync(join(repo, "src"))
writeFileSync(join(repo, "src", "a.ts"), "export const a = 1\n")
writeFileSync(join(repo, "src", "b.ts"), "export const b = 2\n")
writeFileSync(join(repo, "src", "a.test.ts"), "import { a } from './a'\n")
git("add", "src")
git("commit", "-q", "-m", "add two files and a test")
const baseSha = git("rev-parse", "main"), headSha = git("rev-parse", "feat/two-files")

// every forge entry point throws: a local gather that reaches for one fails the test
const noForge: ForgeDeps = {
  gh: () => { throw new Error("gh called on a local board") },
  gitea: () => { throw new Error("gitea called on a local board") },
  viewed: () => { throw new Error("viewed called on a local board") },
}

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe("a local board, gathered from a branch with no forge PR", () => {
  test("files, rows and tree are what filesOf yields between the merge-base and the head, and no forge is called", async () => {
    const out = join(root, "out")
    const { data, json } = await gatherLocal("feat/two-files", "main", repo, out, false, false, noForge)
    expect(data.forge).toBe("local")
    expect(data.number).toBeUndefined()
    expect(data.slug).toBe("feat-two-files")
    expect(json).toBe(join(out, "feat-two-files.pr.json"))
    expect([data.baseSha, data.headSha]).toEqual([baseSha, headSha])
    expect(data.files).toEqual(filesOf(repo, baseSha, headSha))
    expect(data.files.map((f) => f.path).sort()).toEqual(["src/a.test.ts", "src/a.ts", "src/b.ts"])
    expect(data.tree.sort()).toEqual(["README.md", "src/a.test.ts", "src/a.ts", "src/b.ts"])
    expect(data.commits.map((c) => c.headline)).toEqual(["add two files and a test"])
    expect(JSON.parse(readFileSync(json, "utf8")).headSha).toBe(headSha)
  })

  test("the CLI's --branch mode writes the same board data under .local/forge/<slug>, with a gh that fails first on PATH", () => {
    // the deps stubs cover gatherLocal; a direct sh(["gh", ...]) on the CLI path would reach this one and fail the gather
    const bin = join(root, "bin")
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, "gh"), "#!/bin/sh\necho 'gh called on a local board' >&2\nexit 97\n", { mode: 0o755 })
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "Gather.ts"), "--branch", "feat/two-files", "--base", "main", "--repo", repo, "--no-code", "--no-index"], { stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } })
    expect(r.stderr.toString()).not.toContain("gh called on a local board")
    expect(r.exitCode).toBe(0)
    const d = JSON.parse(readFileSync(join(repo, ".local", "forge", "feat-two-files", "feat-two-files.pr.json"), "utf8"))
    expect(d.forge).toBe("local")
    expect(d.files).toEqual(filesOf(repo, baseSha, headSha))
  })

  test("the board names the branch, links to no forge, and its lifecycle bar marks Implementation current with Interfaces linked", async () => {
    const dir = join(root, "board")
    await gatherLocal("feat/two-files", "main", repo, dir, false, false, noForge)
    const src = `---\ntemplate: pr\ndata: feat-two-files.pr.json\nlifecycle: implementation\nlifecycle-interfaces: http://127.0.0.1:4396/x-interfaces.html\n---\n\nReading.\n`
    const html = buildPR(src, { sourcePath: join(dir, "feat-two-files.md"), out: join(dir, "feat-two-files.html"), source: "feat-two-files.md", drawer: false })
    expect(html).toContain("<title>Branch · feat/two-files</title>")
    expect(html).toContain(`title="gathered from local git: no forge PR, nothing is published">local</span>`)
    expect(html).not.toContain("github.com")
    // the way back to a board is a pill that starts hidden; `.pill` sets a display, which beats the attribute
    // unless a rule hides it again, so it drew as an empty button beside "local"
    expect(html).toContain(`<a class="pill back" id="ideBack" href="#" hidden></a>`)
    expect(html).toMatch(/\.pill\[hidden\]\s*\{\s*display:\s*none\s*\}/)
    expect(html).toMatch(/<span class="stage current" aria-current="step" data-stage="implementation">/)
    expect(html).toContain(`<a class="stage" href="http://127.0.0.1:4396/x-interfaces.html" data-stage="interfaces">`)
  })

  test("a local board whose data names its review on a forge links there instead of saying local (a review on a forge the board does not gather)", async () => {
    const dir = join(root, "board-mr")
    await gatherLocal("feat/two-files", "main", repo, dir, false, false, noForge)
    const json = join(dir, "feat-two-files.pr.json")
    writeFileSync(json, JSON.stringify({ ...JSON.parse(readFileSync(json, "utf8")), url: "https://forge.example.org/group/proj/-/merge_requests/7" }))
    const html = buildPR(`---\ntemplate: pr\ndata: feat-two-files.pr.json\n---\n\nReading.\n`, { sourcePath: join(dir, "feat-two-files.md"), out: join(dir, "feat-two-files.html"), source: "feat-two-files.md", drawer: false })
    expect(html).toContain(`<a class="pill" href="https://forge.example.org/group/proj/-/merge_requests/7" target="_blank" rel="noopener"`)
    expect(html).toContain(`>forge.example.org ↗</a>`)
    expect(html).not.toContain(`nothing is published">local</span>`)
    // still a local board: nothing posts from it
    expect(html).not.toContain(`id="publishGo"`)
    // a re-gather, as Watch runs on every new head, keeps the url instead of writing the board back to "local"
    await gatherLocal("feat/two-files", "main", repo, dir, false, false, noForge)
    expect(JSON.parse(readFileSync(json, "utf8")).url).toBe("https://forge.example.org/group/proj/-/merge_requests/7")
  })

  test("only an https url becomes a link, and it is escaped; http, javascript: and a quote never reach an href raw", async () => {
    const dir = join(root, "board-bad-url")
    await gatherLocal("feat/two-files", "main", repo, dir, false, false, noForge)
    const json = join(dir, "feat-two-files.pr.json"), base = JSON.parse(readFileSync(json, "utf8"))
    const build = (url: string) => {
      writeFileSync(json, JSON.stringify({ ...base, url }))
      return buildPR(`---\ntemplate: pr\ndata: feat-two-files.pr.json\n---\n\nReading.\n`, { sourcePath: join(dir, "feat-two-files.md"), out: join(dir, "feat-two-files.html"), source: "feat-two-files.md", drawer: false })
    }
    for (const bad of ["http://forge.example.org/g/p/-/merge_requests/7", "javascript:alert(1)//https://x"]) {
      const html = build(bad)
      expect(html).toContain(`nothing is published">local</span>`)
      expect(html).not.toContain(`href="${bad}"`)
    }
    const quoted = build(`https://forge.example.org/g/p/-/merge_requests/7?x="><script>`)
    expect(quoted).toContain(`href="https://forge.example.org/g/p/-/merge_requests/7?x=&quot;&gt;&lt;script&gt;"`)
    expect(quoted).not.toContain(`?x="><script>`)
  })

  test("Watch's pulse on a local board is the branch's head, and moves when a commit lands", () => {
    const d = JSON.parse(readFileSync(join(repo, ".local", "forge", "feat-two-files", "feat-two-files.pr.json"), "utf8"))
    expect(localPulse(d, repo).head).toBe(headSha)
    writeFileSync(join(repo, "src", "b.ts"), "export const b = 3\n")
    git("commit", "-q", "-am", "change b")
    expect(localPulse(d, repo).head).toBe(git("rev-parse", "feat/two-files"))
    expect(localPulse(d, repo).head).not.toBe(headSha)
  })

  test("the overview names the branch, with no #number and no forge link; the answers header says branch too", async () => {
    const dir = join(root, "dom")
    await gatherLocal("feat/two-files", "main", repo, dir, false, false, noForge)
    const html = buildPR("---\ntemplate: pr\ndata: feat-two-files.pr.json\n---\n\nReading.\n", { sourcePath: join(dir, "feat-two-files.md"), out: join(dir, "feat-two-files.html"), source: "feat-two-files.md", drawer: false })
    // as board-dom.test.ts does: scripts inert in happy-dom, executed one by one in Bun's realm with the window as their scope
    const w = new Window({ url: "http://localhost/feat-two-files.html?ephemeral", width: 1400, height: 900 }) as any
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    w.document.write(html)
    const keep = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "Promise", "Symbol", "Map", "Set", "WeakMap", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "Uint8Array", "globalThis"])
    const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !keep.has(k) && k in t })
    for (const sc of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + sc.textContent + "\n}")(w, scope)
    const doc = w.document.querySelector("#view .doc")
    expect(doc.querySelector("h1").textContent).toBe("feat/two-files")
    expect(doc.textContent).not.toContain("undefined")
    expect(doc.textContent).toContain("is building feat/two-files on main")
    expect(doc.querySelector('a[target="_blank"]')).toBeNull()
    // no CI on a branch with no PR: no Checks panel, no CI pill, and no claim that CI is green
    expect(w.document.querySelector("#checks")).toBeNull()
    expect(Array.from(w.document.querySelectorAll(".pill")).map((p: any) => p.textContent.trim())).not.toContain("no CI")
    // what the reader sees: the page's text without the inline scripts that render it
    const shown = (() => { const b = w.document.body.cloneNode(true); b.querySelectorAll("script, style").forEach((x: any) => x.remove()); return b.textContent })()
    expect(shown).not.toContain("CI green")
    // the verdict is a word to the session, not a forge review
    expect(Array.from(w.document.querySelectorAll("[data-verdict]")).map((b: any) => b.textContent)).toEqual(["Ready for a PR", "Comment", "Needs work"])
    expect(shown).not.toContain("until you publish")
  })
})

describe("Watch on a local board", () => {
  test("a commit on the branch is seen once and rebuilds the board on the new head", async () => {
    // where a board lives: Watch finds the repository from the source's own folder
    const dir = join(repo, ".local", "watch", "feat-two-files")
    const { data } = await gatherLocal("feat/two-files", "main", repo, dir, false, false, noForge)
    const src = join(dir, "feat-two-files.md")
    writeFileSync(src, "---\ntemplate: pr\ndata: feat-two-files.pr.json\n---\n\nReading.\n")
    const watch = () => Bun.spawnSync(["bun", join(import.meta.dir, "Watch.ts"), src, "--once"], { stdout: "pipe", stderr: "pipe", cwd: dir })
    expect(watch().stdout.toString()).toBe("")
    writeFileSync(join(repo, "src", "c.ts"), "export const c = 3\n")
    git("add", "src/c.ts")
    git("commit", "-q", "-m", "add c")
    const now = git("rev-parse", "feat/two-files")
    const out = watch().stdout.toString()
    expect(out).toContain(`feat-two-files head ${data.headSha.slice(0, 8)} → ${now.slice(0, 8)}: board rebuilt`)
    expect(JSON.parse(readFileSync(join(dir, "feat-two-files.pr.json"), "utf8")).headSha).toBe(now)
    expect(readFileSync(join(dir, "feat-two-files.html"), "utf8")).toContain("src/c.ts")
    git("worktree", "remove", "--force", join(dir, "feat-two-files.code"))
  }, 60000)
})

describe("cleaning a local board", () => {
  test("clean <slug> removes the head worktree and highlights a local gather wrote, and keeps the board's data", async () => {
    const out = join(repo, ".local", "forge", "feat-two-files")
    await gatherLocal("feat/two-files", "main", repo, out, true, false, noForge)
    expect(existsSync(join(out, "feat-two-files.code"))).toBe(true)
    expect(git("worktree", "list")).toContain("feat-two-files.code")
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "Gather.ts"), "clean", "feat-two-files", "--repo", repo], { stdout: "pipe", stderr: "pipe" })
    expect(r.stdout.toString()).toContain("removed")
    expect(existsSync(join(out, "feat-two-files.code"))).toBe(false)
    expect(existsSync(join(out, "feat-two-files.hl"))).toBe(false)
    expect(git("worktree", "list")).not.toContain("feat-two-files.code")
    expect(existsSync(join(out, "feat-two-files.pr.json"))).toBe(true)
  })
})

describe("a local board's slug", () => {
  test("is a single path segment Live can serve: no dots, never empty, never a PR's or the queues' folder", () => {
    expect(slugOf("feat/two-files")).toBe("feat-two-files")
    expect(slugOf("release/v1.2")).toBe("release-v1-2")
    expect(slugOf("..")).toMatch(/^branch-[0-9a-f]+$/)
    expect(slugOf("日本")).toBe(`branch-${Buffer.from("日本").toString("hex").slice(0, 16)}`)
    expect(slugOf("pr12")).toBe("branch-pr12")
    expect(slugOf("queues")).toBe("branch-queues")
    expect(slugOf("pr12-fix")).toBe("pr12-fix")
  })
})

describe("Publish on a local board", () => {
  test("refuses before any forge call, naming the branch", () => {
    const dir = join(root, "board")
    const plan = join(dir, "plan.json")
    writeFileSync(plan, JSON.stringify({ verdict: "COMMENT", findings: [], review: [] }))
    writeFileSync(join(dir, "feat-two-files.md"), "---\ntemplate: pr\ndata: feat-two-files.pr.json\n---\n\nReading.\n")
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "Publish.ts"), join(dir, "feat-two-files.md"), "--plan", plan], { stdout: "pipe", stderr: "pipe" })
    expect(r.exitCode).toBe(2)
    expect(r.stderr.toString()).toContain("feat/two-files is a local branch with no forge PR")
  })
})
