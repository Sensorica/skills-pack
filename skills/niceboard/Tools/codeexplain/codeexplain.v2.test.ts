import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildCodeExplain, parseCodeExplain } from "./CodeExplain.ts"
import { archiveNotes, conceptIndex, conceptKey, explainSources, notesFor } from "./concepts.ts"

const FIX = join(import.meta.dir, "fixtures")
const SAMPLE = readFileSync(join(FIX, "sample.md"), "utf8")
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
const commit = (dir: string, msg: string) => { git(dir, "add", "."); git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", msg) }

/** The v1 sample with what v2 reads: a step's and a trace's concepts, a trace guide, a page's purpose, a nested page, a book chapter. */
const V2 = SAMPLE
  .replace("  question: Follow one note from the form to the store.\n", "  question: Follow one note from the form to the store.\n  guide: The steps follow the request, then split the handler into its refusal and its hand-off (`src/server.ts:4-6`).\n  concepts: [request handling]\n")
  .replace("          note: The text goes to the store.\n", "          note: The text goes to the store.\n          concepts: [persistence, Write path]\n")
  .replace("  title: Saving a note\n", "  title: Saving a note\n  purpose: How a posted note becomes a stored one.\n  book: book/src/saving.md\n")
  .replace("  title: The store\n", "  title: The store\n  parent: saving\n")

type Repo = { dir: string; sha: string; src: string; warnings: string[]; build: (text?: string, extra?: Record<string, unknown>) => string }

/** The fixture repository with a book chapter, committed; a source naming that commit; a lookup that sees only `roots`. */
function repo(roots: string[] = [], knowledgeDir?: string): Repo {
  const dir = mkdtempSync(join(tmpdir(), "cx2-"))
  cpSync(join(FIX, "repo"), dir, { recursive: true })
  mkdirSync(join(dir, "book", "src"), { recursive: true })
  writeFileSync(join(dir, "book", "src", "saving.md"), "# Saving\n\nThe chapter on saving a note.\n")
  git(dir, "init", "-q"); commit(dir, "fixture")
  const sha = git(dir, "rev-parse", "HEAD")
  mkdirSync(join(dir, ".local", "explain"), { recursive: true })
  const src = V2.replace("sha: SHA", `sha: ${sha}`)
  const warnings: string[] = []
  const path = join(dir, ".local", "explain", "notes-explain.md")
  const build = (text = src, extra: Record<string, unknown> = {}) => {
    writeFileSync(path, text)
    return buildCodeExplain(text, { out: path.replace(/\.md$/, ".board.html"), source: "notes-explain.md", sourcePath: path, noDiagrams: true, lookup: { roots, knowledgeDir: knowledgeDir ?? join(dir, "no-archive") }, warn: (m) => warnings.push(m), ...extra })
  }
  return { dir, sha, src, warnings, build }
}
const modelOf = (html: string) => JSON.parse(/window\.CX_MODEL=(\{.*?\});(?:window|<\/script>)/s.exec(html)![1]!.replaceAll("\\u003c", "<"))

describe("the v2 model", () => {
  const d = parseCodeExplain(V2.replace("sha: SHA", "sha: abc1234"))

  test("reads a page's purpose and parent, a trace's guide and concepts, a step's concepts", () => {
    expect(d.pages.map((p) => [p.id, p.purpose ?? null, p.parent ?? null, p.book ?? null])).toEqual([["saving", "How a posted note becomes a stored one.", null, "book/src/saving.md"], ["storage", null, "saving", null]])
    expect(d.traces[0]!.guide).toContain("split the handler")
    expect(d.traces[0]!.concepts).toEqual(["request handling"])
    expect(d.traces[0]!.steps[1]!.steps[1]!.concepts).toEqual(["persistence", "Write path"])
  })

  test("refuses a parent that is not a page, and parents that loop", () => {
    expect(() => parseCodeExplain(V2.replace("sha: SHA", "sha: abc1234").replace("parent: saving", "parent: nowhere"))).toThrow(/parent nowhere is not a page of the board/)
    const loop = V2.replace("sha: SHA", "sha: abc1234").replace("  purpose: How a posted note", "  parent: storage\n  purpose: How a posted note")
    expect(() => parseCodeExplain(loop)).toThrow(/its parents loop back/)
  })

  test("the concept index names every part and citation of each concept, in the order they first appear", () => {
    const ix = conceptIndex(d, "abc1234", "notes", "notes-explain.md")
    expect(ix.concepts.map((c) => c.key)).toEqual(["request-handling", "persistence", "write-path"])
    const persistence = ix.concepts.find((c) => c.key === "persistence")!
    expect(persistence.board).toBe(true)
    expect(persistence.pages).toEqual([{ id: "storage", title: "The store" }])
    expect(persistence.steps).toEqual([{ trace: "send", n: "2.2", at: "src/server.ts:6" }])
    // a component is about its page's concepts and the concepts of the steps that lead back to it
    expect(persistence.components.map((c) => c.id)).toEqual(["store"])
    expect(persistence.citations).toEqual(["src/server.ts:6", "src/store.ts:1-6", "src/store.ts:3-6"])
    const handling = ix.concepts.find((c) => c.key === "request-handling")!
    expect(handling.traces).toEqual([{ id: "send", title: "What happens when a note is sent" }])
    expect(handling.components.map((c) => c.id)).toEqual(["api", "handler"])
  })

  test("two names are one concept when case, accents and separators aside they read the same", () => {
    expect(conceptKey("Write path")).toBe(conceptKey("write_path"))
    expect(conceptKey("Écoute")).toBe("ecoute")
  })
})

describe("the build", () => {
  test("writes the concept index beside the source, the same bytes on every build", () => {
    const r = repo()
    const out = join(r.dir, ".local", "explain", "notes-explain.concepts.json")
    r.build(undefined, { indexOut: out })
    const first = readFileSync(out, "utf8")
    r.build(undefined, { indexOut: out })
    expect(readFileSync(out, "utf8")).toBe(first)
    const ix = JSON.parse(first)
    expect(ix.sha).toBe(r.sha)
    expect(ix.concepts.map((c: { key: string }) => c.key)).toEqual(["request-handling", "persistence", "write-path"])
    expect(ix.note).toMatch(/never edit it/)
  })

  test("a page shows its purpose, its parent and the pages under it, and the rail nests them", () => {
    const html = repo().build()
    expect(html).toContain('<p class="purpose">How a posted note becomes a stored one.</p>')
    expect(html).toMatch(/<article class="wiki nested" id="p-storage"[^>]*style="--depth:1">/)
    expect(html).toContain('under <a href="#p-saving" data-page="saving">Saving a note</a>')
    expect(html).toContain('Pages under it: <a href="#p-storage" data-page="storage">The store</a>')
    expect(html).toContain('<a href="#p-storage" class="sub" style="--depth:1">')
  })

  test("a book chapter in the repository at the sha is a link; one the commit lacks warns and links nothing", () => {
    const r = repo()
    const html = r.build()
    expect(html).toMatch(/<a class="book" href="[^"]+" target="_blank" rel="noopener" title="the CodeDocs chapter on this subsystem: book\/src\/saving.md">/)
    expect(r.warnings).toEqual([])
    const gone = r.build(r.src.replace("book: book/src/saving.md", "book: book/src/gone.md"))
    expect(r.warnings).toEqual([`board-pages saving: book book/src/gone.md is not in ${r.sha.slice(0, 10)}, so the page names no chapter`])
    expect(gone).not.toContain('class="book"')
    const web = r.build(r.src.replace("book: book/src/saving.md", "book: https://example.org/book/saving.html"))
    expect(web).toContain('<a class="book" href="https://example.org/book/saving.html"')
  })

  test("the page says how far its sha is from the branch head, and which cited files changed since", () => {
    const r = repo()
    expect(r.build()).toContain("the head of <code>")
    writeFileSync(join(r.dir, "src", "store.ts"), readFileSync(join(r.dir, "src", "store.ts"), "utf8") + "// later\n")
    commit(r.dir, "later")
    const html = r.build()
    expect(html).toMatch(/1 commit behind <code>[^<]+<\/code> \(<code>[0-9a-f]{10}<\/code>\) when built; 1 of the cited files changed since: <code>src\/store.ts<\/code>/)
    expect(html).toContain('class="pill sha stale"')
  })

  test("a sha on a side branch is never called the head, and what only that side changed is not changed since", () => {
    const r = repo()
    git(r.dir, "branch", "-M", "main")
    git(r.dir, "checkout", "-qb", "side")
    writeFileSync(join(r.dir, "src", "store.ts"), readFileSync(join(r.dir, "src", "store.ts"), "utf8") + "// side\n")
    commit(r.dir, "side")
    const side = git(r.dir, "rev-parse", "HEAD")
    const html = r.build(r.src.replace(`sha: ${r.sha}`, `sha: ${side}`))
    expect(html).not.toContain("the head of <code>")
    expect(html).toMatch(/0 commits behind <code>main<\/code> \(<code>[0-9a-f]{10}<\/code>\) when built; none of the cited files changed since/)
    expect(html).not.toContain('class="pill sha stale"')
  })

  test("one file, one component: the smallest explanation is a board too", () => {
    const r = repo()
    const one = `---
template: codeexplain
sha: ${r.sha}
concepts: [persistence]
---

# What the store does

\`\`\`board-components
- id: store
  name: Store
  level: system
  kind: store
  code: ["src/store.ts:1-6"]
\`\`\`

\`\`\`board-pages
- id: store
  title: The store
  covers: [store]
  body: |
    An array in memory (\`src/store.ts:3-6\`).
\`\`\`

\`\`\`board-traces
- id: save
  title: Saving one note
  steps:
    - at: src/store.ts:3-6
      note: The note is appended.
\`\`\`
`
    const html = r.build(one)
    expect(html).toContain('data-spec="store"')
    expect(Object.keys(modelOf(html).files)).toEqual(["src/store.ts"])
    expect(r.warnings).toEqual([])
  })
})

describe("where else a concept lives", () => {
  /** Another repository on the machine with its own explain board, and an archive with two notes. */
  function machine() {
    const roots = mkdtempSync(join(tmpdir(), "cx2-roots-"))
    const other = join(roots, "other-repo", ".local", "explain")
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, "db-explain.md"), `---\ntemplate: codeexplain\nsha: abc1234\nconcepts: [Persistence]\n---\n\n# How the database stores rows\n\n\`\`\`board-components\n- id: db\n  name: Database\n  level: system\n  kind: store\n\`\`\`\n\n\`\`\`board-pages\n- id: rows\n  title: Rows on disk\n  covers: [db]\n  concepts: [write path]\n  body: |\n    Rows.\n\`\`\`\n`)
    writeFileSync(join(other, "db-explain.board.html"), "<!doctype html><title>db</title>")
    // a draft that does not parse yet is skipped, never a failure of this board's build
    writeFileSync(join(other, "draft-explain.md"), "---\ntemplate: codeexplain\nsha: nope\n---\n# draft\n")
    const kb = join(roots, "KNOWLEDGE")
    mkdirSync(join(kb, "Ideas"), { recursive: true }); mkdirSync(join(kb, "_harvest-queue"), { recursive: true })
    writeFileSync(join(kb, "Ideas", "storage-layers.md"), "---\ntitle: Storage layers\naliases: [persistence]\n---\n# Storage layers\n")
    writeFileSync(join(kb, "Ideas", "request-handling.md"), "---\ntitle: How requests are handled\n---\n# x\n")
    writeFileSync(join(kb, "_harvest-queue", "persistence.md"), "---\ntitle: persistence\n---\n")
    return { roots, kb, other }
  }

  test("the explain sources are the .local/explain folders the Catalogue walks, and the archive matches by title, slug or alias", () => {
    const m = machine()
    expect(explainSources({ roots: [m.roots] }).map((p) => p.slice(m.roots.length))).toEqual(["/other-repo/.local/explain/db-explain.md", "/other-repo/.local/explain/draft-explain.md"])
    const notes = archiveNotes(m.kb)
    expect(notesFor("persistence", notes).map((n) => n.slug)).toEqual(["storage-layers"])
    expect(notesFor("request-handling", notes).map((n) => n.slug)).toEqual(["request-handling"])
    expect(notesFor("write-path", notes)).toEqual([])
  })

  test("each concept's section lists the other boards that name it and its archive note, as links; its own board is left out", () => {
    const m = machine()
    const r = repo([m.roots, join(tmpdir(), "nowhere-cx2")], m.kb)
    // this board's own source sits under a root too: it is never its own "elsewhere"
    const html = r.build(undefined)
    const section = (key: string) => new RegExp(`<section class="cpt" id="k-${key}"[\\s\\S]*?</section>`).exec(html)![0]
    expect(section("persistence")).toMatch(/<a href="[^"]*db-explain\.board\.html" target="_blank" rel="noopener">How the database stores rows<\/a> <span class="dim">other-repo<\/span>/)
    expect(section("persistence")).toMatch(/<a href="[^"]+" target="_blank" rel="noopener">Storage layers<\/a> <span class="dim">Ideas · storage-layers<\/span>/)
    expect(section("write-path")).toContain("Rows on disk")
    expect(section("write-path")).toContain("No note in the Knowledge Archive reads as this concept")
    expect(section("request-handling")).toContain("No other explain board on this machine names it.")
    expect(html).not.toContain("notes-explain.board.html\" target")
  })

  test("a public board looks nothing up", () => {
    const m = machine()
    const html = repo([m.roots], m.kb).build(undefined, { public: true })
    expect(html).toContain("Not looked up on a public board.")
    expect(html).not.toContain("db-explain")
  })
})

async function runPage(html: string) {
  const { Window } = await import("happy-dom")
  const w = new Window({ url: "http://localhost/cx.html?ephemeral" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  const G = ["window", "document", "location", "localStorage", "history", "getComputedStyle", "addEventListener", "navigator", "CSS"]
  for (const code of [...html.matchAll(/<script>\n?([\s\S]*?)<\/script>/g)].map((x) => x[1]!)) new Function(...G, code)(w, w.document, w.location, w.localStorage, w.history, w.getComputedStyle.bind(w), w.addEventListener.bind(w), w.navigator, { escape: (x: string) => x })
  return w
}

describe("the concept panel and the trace guide, in the page", () => {
  const html = repo().build()

  test("a concept on a page opens beside it with its parts on this board", async () => {
    const w = await runPage(html)
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
    w.document.querySelector('#p-storage [data-concept="persistence"]').click()
    const panel = w.document.getElementById("panel")
    expect(panel.hidden).toBe(false)
    expect(panel.querySelector("section.cpt h3").textContent).toContain("persistence")
    expect(panel.textContent).toContain("component Store")
    expect(panel.textContent).toContain("step 2.2 of What happens when a note is sent")
  })

  test("a step carries its concepts, the trace its guide, and a step named in a concept opens the CodeMap on it", async () => {
    const w = await runPage(html)
    w.document.querySelector('[data-view="codemap"]').click()
    expect(w.document.querySelector("#steps .tguide summary").textContent).toBe("Why these steps")
    expect(w.document.querySelector("#steps .tguide").textContent).toContain("split the handler")
    expect([...w.document.querySelectorAll('#steps li.st [data-concept]')].map((b: any) => b.dataset.concept)).toEqual(["persistence", "write-path"])
    w.document.querySelector('[data-view="explore"]').click()
    w.document.querySelector('#k-persistence [data-step-n="2.2"]').click()
    expect(w.document.getElementById("codemap").hidden).toBe(false)
    expect(w.document.querySelector("#steps li.st.on .sn").textContent).toBe("2.2")
  })

  test("a trace named in a concept opens the CodeMap where the view switch puts it, never back at the top of the page", async () => {
    // main's view switch brings #codemap into view and centres the step's lines; a link into the CodeMap that then
    // scrolled the page to the top would put the CodeMap back under the introduction (the case main fixed for view links)
    const w = await runPage(html)
    const g = globalThis as any, saved = g.scrollTo, calls: unknown[][] = []
    g.scrollTo = (...a: unknown[]) => { calls.push(a) }
    try {
      const cm = w.document.getElementById("codemap")
      let shown = 0
      cm.scrollIntoView = () => { shown++ }
      w.document.querySelector('#k-persistence [data-step-n="2.2"]').click()
      expect(cm.hidden).toBe(false)
      expect(shown).toBeGreaterThan(0)
      expect(calls).toEqual([])
    } finally { g.scrollTo = saved }
  })

  test("Ask the agent about a step names its lines and its trace", async () => {
    const w = await runPage(html)
    w.document.querySelector('[data-view="codemap"]').click()
    const li = w.document.querySelectorAll("#steps li.st")[3]
    w.NB.contextmenu.open(li, {})
    const ctx = w.NB.contextmenu.ctx()
    w.NB.contextmenu.close(false)
    expect(ctx.ref).toBe("src/server.ts:6")
    expect(ctx.label).toBe("step 2.2 of the trace What happens when a note is sent")
  })
})

test("the CLI writes the concept index beside the source", () => {
  const r = repo()
  const src = join(r.dir, ".local", "explain", "cli-explain.md")
  writeFileSync(src, r.src)
  // NICEBOARD_ROOTS and PAI_DIR on empty folders: neither the machine's explain boards, its registry nor its archive is read
  execFileSync("bun", [join(import.meta.dir, "../Board.ts"), src, "--no-diagrams"], { encoding: "utf8", env: { ...process.env, NICEBOARD_ROOTS: join(tmpdir(), "nowhere-cx2"), PAI_DIR: mkdtempSync(join(tmpdir(), "cx2-home-")) } })
  expect(existsSync(join(r.dir, ".local", "explain", "cli-explain.concepts.json"))).toBe(true)
  expect(existsSync(join(r.dir, ".local", "explain", "cli-explain.board.html"))).toBe(true)
})
