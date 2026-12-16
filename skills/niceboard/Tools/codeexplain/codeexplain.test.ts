import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildCodeExplain, CodeExplainError, isCodeExplainSource, parseCodeExplain } from "./CodeExplain.ts"
import { flatSteps, refOf } from "./parse.ts"

const FIX = join(import.meta.dir, "fixtures")
const SAMPLE = readFileSync(join(FIX, "sample.md"), "utf8")
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()

/** The fixture repository committed in a fresh directory, and a source beside it that names that commit. */
function repo(): { dir: string; sha: string; src: string; build: (text?: string) => string } {
  const dir = mkdtempSync(join(tmpdir(), "cx-"))
  cpSync(join(FIX, "repo"), dir, { recursive: true })
  git(dir, "init", "-q"); git(dir, "add", "."); git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "fixture")
  const sha = git(dir, "rev-parse", "HEAD")
  mkdirSync(join(dir, ".local"))
  const src = SAMPLE.replace("sha: SHA", `sha: ${sha}`)
  const build = (text = src) => { writeFileSync(join(dir, ".local", "cx.md"), text); return buildCodeExplain(text, { out: join(dir, ".local", "cx.html"), source: "cx.md", sourcePath: join(dir, ".local", "cx.md"), noDiagrams: true, lookup: { roots: [], knowledgeDir: join(dir, "no-archive") }, warn: () => {} }) }
  return { dir, sha, src, build }
}
const modelOf = (html: string) => JSON.parse(/window\.CX_MODEL=(\{.*?\});(?:window|<\/script>)/s.exec(html)![1]!.replaceAll("\\u003c", "<"))

describe("the model", () => {
  test("reads the structure with the architecture parser, and its own pages and traces", () => {
    const d = parseCodeExplain(SAMPLE.replace("sha: SHA", "sha: abc1234"))
    expect(isCodeExplainSource(SAMPLE)).toBe(true)
    expect(d.components.map((c) => c.id)).toEqual(["user", "app", "ui", "api", "handler", "store"])
    expect(d.relations).toHaveLength(3)
    expect(d.pages.map((p) => [p.id, p.covers, p.cites.map((c) => c.text)])).toEqual([["saving", ["api", "handler"], ["src/server.ts:4-5", "src/server.ts:6"]], ["storage", ["store"], ["src/store.ts:3-6"]]])
    expect(flatSteps(d.traces[0]!.steps).map((s) => s.n)).toEqual(["1", "2", "2.1", "2.2"])
    expect(d.concepts).toEqual(["request handling", "persistence"])
  })

  const refuses: [string, (s: string) => string, RegExp][] = [
    ["no sha", (s) => s.replace("sha: SHA\n", ""), /names the commit it explains/],
    ["a page covering a component the model lacks", (s) => s.replace("covers: [store]", "covers: [cache]"), /covers cache, which is not a component of the model/],
    ["a step naming a component the model lacks", (s) => s.replace("component: store", "component: cache"), /component cache is not a component of the model/],
    ["a box opening two pages", (s) => s.replace("covers: [store]", "covers: [store, handler]"), /handler is covered by more than one page/],
    ["a check asked after a step the trace lacks", (s) => s.replace('after: "2.1"', 'after: "3"'), /after 3 is not a step of this trace/],
    ["a step outside the repository", (s) => s.replace("at: ui/app.ts:1-4", "at: ../etc/passwd:1"), /at must be path:line or path:start-end, inside the repository/],
    ["a decision, which belongs on an architecture board", (s) => s + "\n```board-adrs\n- id: AD1\n  title: t\n  options: [{ pick: a }, { pick: b }]\n```\n", /decisions and interfaces belong on an architecture board/],
  ]
  for (const [what, edit, why] of refuses) test(`refuses ${what}`, () => {
    expect(() => parseCodeExplain(edit(SAMPLE).replace("sha: SHA", "sha: abc1234"))).toThrow(why)
  })
})

test("an address in a code span is not a citation; a file with an extension or under a folder is", () => {
  expect(refOf("localhost:8080")).toBeNull()
  expect(refOf("127.0.0.1:80")).toBeNull()
  expect(refOf("Board.ts:12")?.path).toBe("Board.ts")
  expect(refOf("src/Makefile:3")?.path).toBe("src/Makefile")
})

describe("the build reads the code at the sha", () => {
  const r = repo()
  const html = r.build()
  const m = modelOf(html)

  test("the three C4 levels are the architecture template's maps, walked in place", () => {
    for (const lvl of ["context", "containers-app", "components-api"]) expect(html).toContain(`data-lvl="${lvl}"`)
    expect(html).toContain('<section class="map" id="map-context" data-map')
    // the runtime is imported, not copied: the map wiring lives in architecture/maps.js only
    expect(readFileSync(join(import.meta.dir, "codeexplain.js"), "utf8")).not.toContain("function wireMap")
    expect(html).toContain("root.NB.c4 = api")
  })

  test("every citation on a page links into the CodeMap, and the files it names are on the board at the sha", () => {
    const cites = [...html.matchAll(/data-cite="([^"]+)"/g)].map((x) => x[1])
    expect(cites).toEqual(expect.arrayContaining(["src/server.ts:4-5", "src/server.ts:6", "src/store.ts:3-6", "ui/app.ts:1-4"]))
    expect(Object.keys(m.files).sort()).toEqual(["src/server.ts", "src/store.ts", "ui/app.ts"])
    expect(m.files["src/server.ts"].plain[3]).toBe("  const text = req.body.trim()")
    expect(m.sha).toBe(r.sha)
    expect(html).toContain(`sha: ${r.sha}`)
  })

  test("a trace's steps resolve to their lines, nested and numbered, each with the box it leads back to", () => {
    expect(m.traces[0].steps.map((s: any) => [s.n, s.depth, s.path, s.from, s.to, s.component])).toEqual([
      ["1", 0, "ui/app.ts", 1, 4, "ui"],
      ["2", 0, "src/server.ts", 3, 8, "api"],
      ["2.1", 1, "src/server.ts", 4, 5, "api"],
      ["2.2", 1, "src/server.ts", 6, 6, "store"],
    ])
  })

  test("each page carries its concepts, and the board its own, for the technical graph", () => {
    expect(html).toContain('data-page-id="saving" data-concepts="request handling"')
    expect(html).toContain('<meta name="concepts" content="request handling,persistence">')
  })

  test("the code shown is the commit's, whatever the working tree holds now", () => {
    writeFileSync(join(r.dir, "src", "server.ts"), "// rewritten after the commit\n")
    expect(modelOf(r.build()).files["src/server.ts"].plain[3]).toBe("  const text = req.body.trim()")
  })

  const dangling: [string, (s: string) => string, RegExp][] = [
    ["a citation of a file the commit lacks", (s) => s.replace("(`src/server.ts:6`)", "(`src/missing.ts:6`)"), /board-pages saving: src\/missing.ts:6 names src\/missing.ts, which is not in/],
    ["a step past the end of its file", (s) => s.replace("at: ui/app.ts:1-4", "at: ui/app.ts:1-40"), /board-traces send step 1: ui\/app.ts:1-40 goes past the end of ui\/app.ts, which has 4 lines/],
    ["a component's code in a file the commit lacks", (s) => s.replace('code: ["src/store.ts:1-6"]', 'code: ["src/db.ts:1"]'), /board-components store: src\/db.ts:1 names src\/db.ts/],
    ["a sha that is not a commit of the repository", (s) => s.replace(/sha: [0-9a-f]+/, "sha: deadbeefdeadbeef"), /sha deadbeefdeadbeef is not a commit/],
    ["a citation in the intro of a file the commit lacks", (s) => s.replace("in three hops.", "in three hops (`src/gone.ts:2`)."), /the intro: src\/gone.ts:2 names src\/gone.ts, which is not in/],
    ["a citation in a section's prose past the end of its file", (s) => s.replace("## Structure\n", "## Structure\n\nThe store is small (`src/store.ts:1-99`).\n"), /section Structure: src\/store.ts:1-99 goes past the end of src\/store.ts/],
    ["a component's code that is not a citation", (s) => s.replace('code: ["src/store.ts:1-6"]', 'code: ["src/store.ts:5-3"]'), /board-components store: code src\/store.ts:5-3 is not a citation/],
  ]
  for (const [what, edit, why] of dangling) test(`stops on ${what}`, () => {
    expect(() => r.build(edit(r.src))).toThrow(why)
    expect(() => r.build(edit(r.src))).toThrow(CodeExplainError)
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

test("a mermaid figure shows one copy, the one for the theme in front", () => {
  const css = readFileSync(join(import.meta.dir, "codeexplain.css"), "utf8")
  expect(css).toContain(".mermaid-dark{display:none}")
  expect(css).toContain("html.dark .mermaid-dark{display:block}")
  expect(css).toContain("html.dark .mermaid-light{display:none}")
  expect(css).toMatch(/figure\.mermaid :is\(\.edgeLabel[^}]*background-color:var\(--panel\)[^}]*color:var\(--ink\)/)
})

describe("the three surfaces lead into each other", () => {
  const html = repo().build()

  test("a component opens beside the page with its page under it", async () => {
    const w = await runPage(html)
    expect(w.document.getElementById("errsMsg").textContent).toBe("")
    w.document.querySelector('#components [data-open="store"]').click()
    const panel = w.document.getElementById("panel")
    expect(panel.hidden).toBe(false)
    expect(panel.querySelector("h3").textContent).toContain("Store")
    expect(panel.querySelector(".pwiki h3").textContent).toBe("The store")
  })

  test("a citation opens the CodeMap on the step that covers it, its lines lit", async () => {
    const w = await runPage(html)
    w.document.querySelector('#p-saving [data-cite="src/server.ts:4-5"]').click()
    expect(w.document.getElementById("codemap").hidden).toBe(false)
    expect(w.document.getElementById("explore").hidden).toBe(true)
    expect([...w.document.querySelectorAll("#view tr.hit")].map((tr: any) => tr.id)).toEqual(["L4", "L5"])
    expect(w.document.querySelector("#steps li.st.on .sn").textContent).toBe("2.1")
    expect([...w.document.querySelectorAll("#view .sc")].map((x: any) => x.dataset.step)).toEqual(["2.1", "2.2", "2"])
  })

  test("a step's box button walks back to the map", async () => {
    const w = await runPage(html)
    w.document.querySelector('[data-view="codemap"]').click()
    w.document.querySelector('#steps [data-box="store"]').click()
    expect(w.document.getElementById("explore").hidden).toBe(false)
  })

  test("a check is predicted once, then revealed, and a miss leaves first with the answers", async () => {
    const w = await runPage(html)
    w.document.querySelector('[data-view="codemap"]').click()
    const ck = () => w.document.querySelector('#steps [data-check="send/k1"]')
    ck().querySelector('[data-pick="0"]').click()
    expect(ck().classList.contains("wrong")).toBe(true)
    expect(ck().querySelector(".ckr").textContent).toContain("the answer is empty")
    ck().querySelector('[data-pick="1"]').click()
    expect(ck().querySelector("button.miss").dataset.pick).toBe("0")
    expect(w.brainstormAnswers()).toContain('## Checks I missed\n\n- **What happens when a note is sent**: What does the server answer for an empty note? I predicted "an error"; it is "empty".')
  })

  test("any line can be asked about: explain this leaves with its file and lines", async () => {
    const w = await runPage(html)
    w.document.querySelector('[data-view="codemap"]').click()
    w.document.querySelector('#view td.no[data-line="2"]').dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, button: 0 }))
    w.document.querySelector('#view td.no[data-line="2"]').dispatchEvent(new w.MouseEvent("mouseup", { bubbles: true, button: 0 }))
    w.document.querySelector('#view td.no[data-line="2"]').click()
    const box = w.document.querySelector("#view .thr-mount textarea")
    expect(box).toBeTruthy()
    box.value = "Why is the body trimmed?"
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    w.document.querySelector('#view [data-act="explain"]').click()
    expect(w.brainstormAnswers()).toContain("Explain these lines")
    expect(w.brainstormAnswers()).toContain("Why is the body trimmed?")
  })
})

describe("a component's panel carries its thread", () => {
  const r = repo()
  const html = r.build()

  test("the panel shows a thread control; a thread written there leaves with the answers", async () => {
    const w = await runPage(html)
    w.document.querySelector('#components [data-open="store"]').click()
    const panel = w.document.getElementById("panel")
    const open = panel.querySelector('[data-thr-open="c:store"]')
    expect(open).toBeTruthy()
    open.click()
    const box = panel.querySelector(".thr-mount textarea")
    expect(box).toBeTruthy()
    box.value = "Why is the store a file?"
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    panel.querySelector('[data-act="discuss"]').click()
    const md = w.brainstormAnswers()
    expect(md).toContain("Discuss with me")
    expect(md).toContain("**Store**: Why is the store a file?")
    expect(w.brainstormItems().some((i: any) => i.key.includes("c:store"))).toBe(true)
  })

  test("an answer keyed to a component is on the board, and reaches the panel with the thread", async () => {
    const html2 = r.build(r.src + "\n```board-threads\n- on: c:store\n  to: e1\n  text: Because a file is enough for now.\n```\n")
    expect(html2).toContain("Because a file is enough for now.")
    const w = await runPage(html2)
    w.document.querySelector('#components [data-open="store"]').click()
    expect(w.document.getElementById("panel").querySelector('.thr-mount[data-anchor="c:store"]')).toBeTruthy()
  })

  test("a thread on a component the board lacks stops the build", () => {
    expect(() => r.build(r.src + "\n```board-threads\n- on: c:ghost\n  to: e1\n  text: x\n```\n")).toThrow()
  })

  test("an answer to the reader's question on a component shows under it in the panel, and the page section follows", async () => {
    // the answer names the question it answers (`to:`, a prefix of the reader's words), as on a line thread
    const html2 = r.build(r.src + "\n```board-threads\n- on: c:store\n  to: Why is the store a file?\n  text: Because a file is enough for now.\n```\n")
    const w = await runPage(html2)
    w.document.querySelector('#components [data-open="store"]').click()
    const panel = w.document.getElementById("panel")
    panel.querySelector('[data-thr-open="c:store"]').click()
    const box = panel.querySelector(".thr-mount textarea")
    box.value = "Why is the store a file?"
    box.dispatchEvent(new w.Event("input", { bubbles: true }))
    panel.querySelector('[data-act="discuss"]').click()
    const inPanel = panel.querySelector('.thr-mount[data-anchor="c:store"]')
    expect(inPanel.hidden).toBe(false)
    expect(inPanel.textContent).toContain("Because a file is enough for now.")
    // the component's section on the page holds the same thread: it opens and shows the same answer
    const inPage = [...w.document.querySelectorAll('.thr-mount[data-anchor="c:store"]')].find((m: any) => !panel.contains(m))
    expect(inPage).toBeTruthy()
    expect(inPage.hidden).toBe(false)
    expect(inPage.textContent).toContain("Because a file is enough for now.")
  })
})

describe("Board.ts compiles a CodeExplain source", () => {
  test("the CLI picks the template from the frontmatter", () => {
    const r = repo()
    const src = join(r.dir, ".local", "cli.md"), out = join(r.dir, ".local", "cli.html")
    writeFileSync(src, r.src)
    // a non-public build looks for the other explain boards (the Catalogue's roots, the registry) and the Knowledge
    // Archive (under PAI_DIR): empty folders here, so the test never walks the machine's real ones
    const env = { ...process.env, NICEBOARD_ROOTS: mkdtempSync(join(tmpdir(), "cx-roots-")), PAI_DIR: mkdtempSync(join(tmpdir(), "cx-home-")) }
    execFileSync("bun", [join(import.meta.dir, "../Board.ts"), src, "--out", out, "--no-diagrams"], { encoding: "utf8", env })
    expect(readFileSync(out, "utf8")).toContain("<!-- template: codeexplain")
  })
})

// Switching the board's theme recolours it and nothing else (#810): the CodeMap keeps its scroll and its drawn trace,
// so an open guide or a scrolled code pane survives the switch. The switch (shared/page.js themeSwitch, apply) writes
// data-theme on <html> and toggles html.dark; the test writes the same, since happy-dom cannot resolve the theme's
// backgrounds that decide whether the button is shown, and lets every observer of those attributes run.
describe("Back and Forward step through the tabs the reader opened", () => {
  const html = repo().build()
  const shown = (w: any) => (w.document.getElementById("codemap").hidden ? "explore" : "codemap")
  const pop = (w: any, state: unknown) => w.dispatchEvent(new w.PopStateEvent("popstate", { state }))
  async function open() {
    const w = await runPage(html)
    const pushed: unknown[] = []
    const push = w.history.pushState.bind(w.history)
    w.history.pushState = (s: unknown, t: string, u?: string) => { pushed.push(s); push(s, t, u) }
    return { w, pushed }
  }

  test("a tab click pushes one entry, and the load pushed none", async () => {
    const { w, pushed } = await open()
    expect(w.history.state).toEqual({ nbView: "explore" })
    w.document.querySelector('.views button[data-view="codemap"]').click()
    expect(pushed).toEqual([{ nbView: "codemap" }])
    expect(w.location.hash).toBe("")
  })

  test("popstate with nbView shows that tab and pushes nothing", async () => {
    const { w, pushed } = await open()
    w.document.querySelector('.views button[data-view="codemap"]').click()
    pop(w, { nbView: "explore" })
    expect(shown(w)).toBe("explore")
    pop(w, { nbView: "codemap" })
    expect(shown(w)).toBe("codemap")
    expect(pushed).toHaveLength(1)
  })

  test("popstate without nbView leaves the tab alone", async () => {
    const { w } = await open()
    w.document.querySelector('.views button[data-view="codemap"]').click()
    pop(w, null); pop(w, {})
    expect(shown(w)).toBe("codemap")
  })

  test("following a link inside the page to another tab is one step too", async () => {
    const { w, pushed } = await open()
    w.document.querySelector('#p-saving [data-cite="src/server.ts:4-5"]').click()
    expect(shown(w)).toBe("codemap")
    expect(pushed).toEqual([{ nbView: "codemap" }])
    pop(w, { nbView: "explore" })
    expect(shown(w)).toBe("explore")
  })
})

describe("a theme switch keeps the CodeMap where the reader left it", () => {
  test("the code pane's scroll and the drawn trace survive light, then dark", async () => {
    const w = await runPage(repo().build())
    const d = w.document
    d.querySelector('.views button[data-view="codemap"]').click()
    const view = d.getElementById("view"), steps = d.getElementById("steps")
    view.scrollTop = 120
    const drawn = steps.firstElementChild
    drawn.setAttribute("data-mark", "before-switch")
    const scrolled = view.scrollTop
    for (const want of ["light", "dark"]) {
      d.documentElement.setAttribute("data-theme", want)
      d.documentElement.classList.toggle("dark", want === "dark")
      await new Promise((r) => setTimeout(r, 20))
      expect(view.scrollTop).toBe(scrolled)
      expect(steps.firstElementChild).toBe(drawn)
      expect(drawn.getAttribute("data-mark")).toBe("before-switch")
      expect(d.getElementById("codemap").hidden).toBe(false)
    }
  })
})

describe("Mermaid figures in prose", () => {
  test("the page's CSS shows one of the two theme copies, never both", () => {
    const html = repo().build()
    const style = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n")
    expect(style).toMatch(/\.mermaid-dark\{display:none\}/)
    expect(style).toMatch(/html\.dark \.mermaid-dark\{display:block\}/)
    expect(style).toMatch(/html\.dark \.mermaid-light\{display:none\}/)
  })
})
