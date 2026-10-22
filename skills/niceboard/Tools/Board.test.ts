import { Window } from "happy-dom"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { BoardError, buildBoard, buildPlain, caption, frontmatterTable, handDrawn, isFlowchart, readableLayout, linkCodePaths, linkContext, mermaidBody, needsSketch, parseBoard, relinkSource, toMarkdown } from "./Board.ts"

const SRC = `---
type: brainstorm
---

# A *test* board

Intro line.

\`\`\`board-idea
headline: |
  One idea.
  Two lines.
detail: The detail.
\`\`\`

## Findings {wide}

The lede of findings.

\`\`\`board-stickies
- title: Risk one
  body: "a \`code\` body"
  so: "So: act."
  kind: risk
- title: Habit two
  kind: habit
\`\`\`

\`\`\`ts
## not a zone, inside a code fence
\`\`\`

## Flow

\`\`\`mermaid
flowchart TD
  A --> B
\`\`\`

## Calls {wide}

\`\`\`board-decisions
- q: Pick one?
  context: Which way the thing goes.
  options:
    - pick: "Yes"
      effect: The thing goes left.
    - pick: "No"
      effect: The thing stays.
  lean: 0
  lean_why: left is where the work already is.
\`\`\`
`

describe("parseBoard", () => {
  const b = parseBoard(SRC)

  test("title, intro and zones come from the headings", () => {
    expect(b.title).toBe("A *test* board")
    expect(b.zones.map((z) => [z.title, z.wide])).toEqual([["Findings", true], ["Flow", false], ["Calls", true]])
    expect(b.intro.some((s) => s.kind === "idea")).toBe(true)
  })

  test("the first paragraph of a zone is its lede", () => {
    expect(b.zones[0]!.lede).toBe("The lede of findings.")
  })

  test("a ## inside a code fence never opens a zone", () => {
    expect(b.zones.length).toBe(3)
    const md = b.zones[0]!.segments.find((s) => s.kind === "markdown")
    expect(md && md.kind === "markdown" && md.text).toContain("## not a zone")
  })

  test("board blocks parse into typed records", () => {
    const st = b.zones[0]!.segments.find((s) => s.kind === "stickies")
    expect(st?.kind === "stickies" && st.items.map((x) => x.kind)).toEqual(["risk", "habit"])
    const d = b.zones[2]!.segments[0]
    expect(d?.kind === "decisions" && d.items[0]).toEqual({
      q: "Pick one?", context: "Which way the thing goes.",
      options: [{ pick: "Yes", effect: "The thing goes left." }, { pick: "No", effect: "The thing stays." }],
      lean: 0, leanWhy: "left is where the work already is.",
    })
  })
})

describe("malformed blocks fail the build, naming the block and its line", () => {
  const bad = (block: string) => `# T\n\n## Z\n\n\`\`\`board-${block}\n`
  test.each([
    ["stickies", "- title: x\n  kind: nope\n", /board-stickies at line 5: item 1: kind "nope"/],
    ["decisions", "- q: x\n  context: c\n  options: [{pick: a, effect: e}]\n", /board-decisions at line 5: item 1: a decision needs at least two options/],
    ["decisions", "- q: x\n  context: c\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n  lean: 4\n  lean_why: w\n", /lean 4 is not an option index/],
    ["decisions", "- q: x\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n", /item 1\.context" must be a non-empty string/],
    ["decisions", "- q: x\n  context: c\n  image: \"javascript:alert(1)\"\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n", /item 1\.image: an image is https or a relative path/],
    ["decisions", "- q: x\n  context: c\n  image: \"http://x.test/a.jpg\"\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n", /item 1\.image: an image is https or a relative path/],
    ["decisions", "- q: x\n  context: c\n  image: \"/\\\\cdn.test/a.jpg\"\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n", /item 1\.image: an image is https or a relative path/],
    ["decisions", "- q: x\n  context: c\n  image: \"//cdn.test/a.jpg\"\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n", /item 1\.image: an image is https or a relative path/],
    ["decisions", "- q: x\n  context: c\n  link: \"file:///etc/passwd\"\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n", /item 1\.link: a card link is http\(s\)/],
    ["decisions", "- q: x\n  why: old\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n", /"why" is now "context"/],
    ["decisions", "- q: x\n  context: c\n  options: [a, b]\n", /an option is a mapping with "pick" and "effect"/],
    ["decisions", "- q: x\n  context: c\n  options: [{pick: a}, {pick: b, effect: f}]\n", /options\[0\]\.effect" must be a non-empty string/],
    ["decisions", "- q: x\n  context: c\n  options: [{pick: a, effect: e}, {pick: b, effect: f}]\n  lean: 1\n", /a lean needs "lean_why"/],
    ["tally", "- n: 1\n  label: x\n  pct: 140\n", /pct must be 0 to 100/],
    ["compare", "left: {title: a, items: [x]}\n", /"right" must be a mapping/],
    ["sketch", "seed:\n  - text: x\n    link: \"javascript:alert(1)\"\n", /link scheme must be/],
    ["stickies", "- title: [unclosed\n", /invalid YAML/],
    ["reply", "lang: English\n", /board-reply at line 5: "to" must be a non-empty string/],
    ["reply", "to: Ceri\ntext: Hi Ceri, thanks\n", /a reply box takes no seeded text/],
    ["stickies", "- title: Discord DMs, PR #22\n", /board-stickies at line 6: quote this value: YAML reads " #" as a comment and cuts "Discord DMs, PR #22"/],
    ["tally", "- n: 0\n  label: comments on #9\n", /board-tally at line 7: quote this value/],
    ["nonsense", "a: 1\n", /unknown block/],
  ])("board-%s", (block, yaml, err) => {
    expect(() => parseBoard(bad(block) + yaml + "```\n")).toThrow(err)
  })
  test("a bare numeric sketch height becomes pixels, a length is kept", () => {
    const h = (y: string) => (parseBoard("# T\n\n## Z\n\n```board-sketch\n" + y + "```\n").zones[0].segments[0] as any).value.height
    expect(h("height: 420\n")).toBe("420px")
    expect(h('height: "34rem"\n')).toBe("34rem")
  })
  test("an unclosed fence names its line", () => {
    expect(() => parseBoard("# T\n\n## Z\n\n```board-tally\n- n: 1\n")).toThrow(/board-tally at line 5: fence is never closed/)
  })
  test("a source without a title is refused", () => {
    expect(() => parseBoard("## Z\n\ntext\n")).toThrow(BoardError)
  })
})

describe("diagrams", () => {
  test("flowcharts are detected through frontmatter and comments", () => {
    expect(isFlowchart("flowchart TD\n A-->B")).toBe(true)
    expect(isFlowchart("---\nconfig:\n  theme: dark\n---\n%% note\ngraph LR\n A-->B")).toBe(true)
    expect(isFlowchart("erDiagram\n A ||--o{ B : has")).toBe(false)
    expect(isFlowchart("sequenceDiagram\n A->>B: hi")).toBe(false)
  })
  test("a figure's caption comes from %% caption, else from its diagram type", () => {
    expect(caption("%% caption: The overview\nerDiagram\n A ||--o{ B : has")).toBe("The overview")
    expect(caption("---\nconfig:\n  look: x\n---\nsequenceDiagram\n A->>B: hi")).toBe("sequence diagram")
    expect(caption("stateDiagram-v2\n [*] --> A")).toBe("state diagram")
  })
  test("the copied source drops the board's frontmatter config and keeps the diagram", () => {
    expect(mermaidBody("---\nconfig:\n  layout: elk\n---\n%% caption: X\nerDiagram\n A ||--o{ B : has")).toBe("%% caption: X\nerDiagram\n A ||--o{ B : has")
    expect(mermaidBody("flowchart TD\n A-->B")).toBe("flowchart TD\n A-->B")
  })
  test("hand-drawn look is added once and never overrides an explicit look", () => {
    expect(handDrawn("flowchart TD")).toBe("---\nconfig:\n  look: handDrawn\n---\nflowchart TD")
    expect(handDrawn("---\nconfig:\n  theme: dark\n---\nflowchart TD")).toContain("  look: handDrawn\n  theme: dark")
    expect(handDrawn("---\nconfig:\n  look: classic\n---\nflowchart TD")).not.toContain("handDrawn")
  })
})

describe("output", () => {
  const b = parseBoard(SRC)
  const dir = mkdtempSync(join(tmpdir(), "board-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#000}")

  test("the Excalidraw bundle is needed only for a sketch wall or a flowchart", () => {
    expect(needsSketch(b)).toBe(true)
    expect(needsSketch(parseBoard("# T\n\n## Z\n\n```mermaid\nerDiagram\n A ||--o{ B : has\n```\n"))).toBe(false)
  })

  test("a public board names its theme by file name, never by the builder's absolute path", () => {
    const opts = { out: join(dir, "p.html"), source: "p.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true }
    const src = parseBoard("# T\n\n## Z\n\nJust text.\n")
    expect(buildBoard(src, opts)).toContain(dir)
    for (const html of [buildBoard(src, { ...opts, public: true }), buildPlain(src, { ...opts, public: true })]) {
      expect(html).not.toContain(dir)
      expect(html).toContain("t.css")
    }
  })

  test("a board without sketch or flowchart carries no Excalidraw bytes", () => {
    const html = buildBoard(parseBoard("# T\n\n## Z\n\nJust text.\n"), { out: join(dir, "a.html"), source: "a.md", themeFile: join(dir, "t.css"), noDiagrams: true })
    expect(html).not.toContain("BrainstormSketch=")
    expect(html).not.toContain("__BRAINSTORM_FONTS")
  })

  test("every figure carries its Mermaid source to copy, without the board's config", () => {
    const src = "# T\n\n## Z\n\n```mermaid\n---\nconfig:\n  layout: elk\n---\n%% caption: M\nerDiagram\n A ||--o{ B : has\n```\n"
    const html = buildBoard(parseBoard(src), { out: join(dir, "c.html"), source: "c.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    const m = /class="btn copysrc" data-src="([^"]+)"/.exec(html)
    expect(Buffer.from(m![1]!, "base64").toString()).toBe("%% caption: M\nerDiagram\n A ||--o{ B : has")
    const fig = /<figure class="figwrap">([\s\S]*?)<div class="fig"[^>]*data-zoom>/.exec(html)
    expect(fig![1]).toContain("copysrc")
  })

  test("a non-ASCII source survives the copy button's encode and the runtime's decode", () => {
    const body = "%% caption: Fil de réponses ⧉ 🧵\nflowchart TD\n A[Benoît]-->B[«cité»]"
    const html = buildBoard(parseBoard("# T\n\n## Z\n\n```mermaid\n" + body + "\n```\n"), { out: join(dir, "u.html"), source: "u.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    const decode = "decodeURIComponent(escape(atob(b.dataset.src)))"
    expect(readFileSync(join(import.meta.dir, "BoardRuntime.js"), "utf8")).toContain(decode)
    const src = /class="btn copysrc" data-src="([^"]+)"/.exec(html)![1]!
    expect(decodeURIComponent(escape(atob(src)))).toBe(body)
  })

  test("the board page loads nothing from the network", () => {
    const html = buildBoard(b, { out: join(dir, "b.html"), source: "b.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(html.match(/(src|href)="https?:\/\//g)).toBeNull()
    expect(html.match(/url\(["']?https?:/g)).toBeNull()
    expect(html).toContain('class="dec"')
    expect(html).toContain('data-k="s2"')
  })

  test("cards carry their context, each option's effect and the lean's reason", () => {
    const html = buildBoard(b, { out: join(dir, "c.html"), source: "c.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(html).toContain('<p class="ctx">Which way the thing goes.</p>')
    expect(html).toContain('<span class="fx">The thing goes left.</span>')
    expect(html).toContain("my lean, because left is where the work already is.")
  })

  test("every stickies block takes the reader's own stickies, and the board closes on a comments box", () => {
    const html = buildBoard(b, { out: join(dir, "k.html"), source: "k.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(html).toMatch(/<div class="stickies" data-block="b1">[\s\S]*?<button type="button" class="sticky add"/)
    expect(html).toContain('<textarea id="comment"')
    expect(html.indexOf('id="zc"')).toBeGreaterThan(html.lastIndexOf('class="zone'))
  })

  test("diagrams open in the renderer's shared viewer, not a copy of it", async () => {
    const { VIEWER_SCRIPT } = await import("./render/DiagramViewer.ts")
    const html = buildBoard(b, { out: join(dir, "v.html"), source: "v.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(html).toContain('data-zoom>')
    expect(html.split(VIEWER_SCRIPT).length).toBe(2)
    expect(html).not.toContain("dblclick")
  })

  test("every inline script of a built board parses", () => {
    const html = buildBoard(b, { out: join(dir, "s.html"), source: "s.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!)
    expect(scripts.length).toBeGreaterThanOrEqual(2)
    const t = new Bun.Transpiler({ loader: "js" })
    for (const s of scripts) expect(() => t.transformSync(s)).not.toThrow()
  })

  test("colours come from the theme resolved for the output path", () => {
    writeFileSync(join(dir, "red.css"), ":root{--bg:#ff0000}")
    writeFileSync(join(dir, "blue.css"), ":root{--bg:#0000ff}")
    const red = buildBoard(b, { out: join(dir, "r.html"), source: "r.md", themeFile: join(dir, "red.css"), noDiagrams: true, noSketch: true })
    const blue = buildBoard(b, { out: join(dir, "u.html"), source: "u.md", themeFile: join(dir, "blue.css"), noDiagrams: true, noSketch: true })
    expect(red).toContain("--bg:#ff0000")
    expect(blue).toContain("--bg:#0000ff")
  })

  test("a repo's .local/state/theme.css is picked up from the output path alone", () => {
    const repo = mkdtempSync(join(tmpdir(), "repo-"))
    Bun.spawnSync(["git", "init", "-q", repo])
    mkdirSync(join(repo, ".local", "state"), { recursive: true })
    writeFileSync(join(repo, ".local", "state", "theme.css"), ":root{--bg:#123456}")
    const html = buildBoard(b, { out: join(repo, ".local", "x.html"), source: "x.md", noDiagrams: true, noSketch: true })
    expect(html).toContain("--bg:#123456")
  })

  test("the plain page spells every board block as markdown", () => {
    const md = toMarkdown(b)
    expect(md).toContain("**Risk one** (risk)")
    expect(md).toContain("- **Yes** (my lean): The thing goes left.")
    expect(md).toContain("*Why the lean:* left is where the work already is.")
    expect(md).toContain("```mermaid")
    // noDiagrams like every other build here: rendering the mermaid block ran mmdc (a headless
    // browser), about 2 s idle and past bun's 5 s timeout under load, for nothing this test asserts.
    const html = buildPlain(b, { out: join(dir, "p.html"), source: "p.md", themeFile: join(dir, "t.css"), noDiagrams: true })
    expect(html).toContain("<h2")
    expect(html).not.toContain("board-stickies")
  })
})

// The shipped runtime, run against the built page in a DOM: the layer where a reader-added sticky
// lives and dies. Scripts are stripped from the markup and the runtime is called with the window's
// globals, so nothing else on the page runs and no JavaScript evaluation setting is needed.
describe("a reader's own stickies, in the built page", () => {
  const dir = mkdtempSync(join(tmpdir(), "board-rt-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const html = buildBoard(parseBoard(SRC), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const KEY = "brainstorm:x.html:v1"
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]

  function open(stored: string | null) {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (stored) w.localStorage.setItem(KEY, stored)
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    const mine = () => [...w.document.querySelectorAll('.stickies[data-block="b1"] .sticky.mine')] as any[]
    const added = () => (JSON.parse(w.localStorage.getItem(KEY)).added.b1 as { html: string }[]).map((i) => i.html)
    return { w, mine, added }
  }
  const two = JSON.stringify({ added: { b1: [{ id: "b1-a", html: "keep me" }, { id: "b1-b", html: "drop me" }] } })

  test("each added sticky carries a × outside its editable text", () => {
    const { mine } = open(two)
    expect(mine().length).toBe(2)
    for (const n of mine()) {
      expect(n.querySelector(":scope > .txt[contenteditable=true]")).not.toBeNull()
      expect(n.querySelector(":scope > button.rm").textContent).toBe("×")
      expect(n.querySelector(".txt button")).toBeNull()
    }
  })

  test("× removes the sticky from the page, from storage and from the export, and it stays gone", () => {
    const { w, mine, added } = open(two)
    const rm = mine()[1].querySelector(".rm")
    expect(rm).not.toBeNull()
    rm.click()
    expect(mine().map((n) => n.querySelector(".txt").textContent)).toEqual(["keep me"])
    expect(added()).toEqual(["keep me"])
    const answers = w.brainstormAnswers()
    expect(answers).toContain("- keep me")
    expect(answers).not.toContain("drop me")
    const reloaded = open(w.localStorage.getItem(KEY))
    expect(reloaded.mine().length).toBe(1)
  })

  test("what a reader types is saved without the ×", () => {
    const { w, mine, added } = open(null)
    w.document.querySelector('.stickies[data-block="b1"] .sticky.add').click()
    const t = mine()[0].querySelector(".txt")
    expect(t).not.toBeNull()
    t.innerHTML = "my own"
    t.dispatchEvent(new w.Event("input"))
    expect(added()).toEqual(["my own"])
  })

  test("a sticky from the board source is read-only: no editable surface, typing changes nothing and exports nothing", () => {
    const { w } = open(null)
    const authored = [...w.document.querySelectorAll(".sticky[data-k]")] as any[]
    expect(authored.length).toBeGreaterThan(1)
    for (const n of authored) {
      expect(n.hasAttribute("contenteditable")).toBe(false)
      expect(n.querySelector("[contenteditable]")).toBeNull()
    }
    const before = authored[0].innerHTML
    authored[0].appendChild(w.document.createTextNode(" typed anyway"))
    authored[0].dispatchEvent(new w.Event("input"))
    expect(JSON.parse(w.localStorage.getItem(KEY) || "{}").notes || {}).toEqual({})
    expect(w.brainstormAnswers()).not.toContain("typed anyway")
    expect(w.brainstormAnswers()).not.toContain("### Stickies I edited")
    expect(before).not.toContain("typed anyway")
  })

  test("an edit of an authored sticky stored by an older page is ignored: the board's text shows, no export section, no tray, no error", () => {
    const base = open(null)
    const first = base.w.document.querySelector('.sticky[data-k="s1"]') as any
    const shipped = first.innerHTML
    const stored = JSON.stringify({ notes: { s1: "<b class=\"t\">Risk one</b> STALE WORDS", gonekey: "<b>Old</b> orphan words" }, added: { b1: [{ id: "b1-a", html: "keep me" }] } })
    const { w, mine } = open(stored)
    const n = w.document.querySelector('.sticky[data-k="s1"]') as any
    expect(n.innerHTML).toBe(shipped)
    expect(n.textContent).not.toContain("STALE WORDS")
    const out = w.brainstormAnswers()
    expect(out).not.toContain("### Stickies I edited")
    expect(out).not.toContain("STALE WORDS")
    expect(out).not.toContain("orphan words")
    expect(w.document.getElementById("pinTray")).toBeNull()
    expect(mine().length).toBe(1)
    expect(out).toContain("### Stickies I added")
    expect(out).toContain("- keep me")
  })
})

describe("stickies grouped by kind, with markdown bodies", () => {
  const src = "# T\n\n## Z\n\n```board-stickies\n- title: R\n  kind: risk\n- title: W\n  kind: works\n- title: I\n  kind: idea\n- title: W2\n  kind: works\n  body: |\n    A **bold** line.\n\n    - one\n    - two\n```\n"
  const dir = mkdtempSync(join(tmpdir(), "board-kind-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const html = buildBoard(parseBoard(src), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

  test("one colour sits together, in kind order, and each sticky keeps the key of its place in the source", () => {
    const order = [...html.matchAll(/data-k="(s\d+)" data-kind="(\w+)"/g)].map((m) => `${m[2]}:${m[1]}`)
    expect(order).toEqual(["works:s2", "works:s4", "idea:s3", "risk:s1"])
  })

  test("a multi-line body renders as markdown paragraphs and lists", () => {
    expect(html).toContain("<strong>bold</strong>")
    expect(html).toMatch(/<ul>\s*<li>one<\/li>\s*<li>two<\/li>\s*<\/ul>/)
  })

  test("a zone of four or more stickies is roomy, so its notes spread into columns", () => {
    expect(html).toContain('<section class="zone roomy" id="z1" data-zk=')
  })
})

describe("local links on a board", () => {
  const root = mkdtempSync(join(tmpdir(), "board-links-"))
  mkdirSync(join(root, ".git"))
  mkdirSync(join(root, "docs"))
  mkdirSync(join(root, ".local", "brainstorms"), { recursive: true })
  writeFileSync(join(root, "docs", "plan.md"), "---\ntitle: The plan\ntags: [a, b]\n---\n\n# Plan\n\nBody.\n")
  writeFileSync(join(root, "docs", "done.md"), "# Done\n")
  writeFileSync(join(root, "docs", "done.html"), "<p>already rendered</p>")
  writeFileSync(join(root, "docs", "style.css"), "a{}")
  const source = join(root, ".local", "brainstorms", "b.md")
  const out = join(root, ".local", "brainstorms", "b.html")
  const ctx = linkContext(source, out)

  test("a file: URL to a markdown file becomes a relative link to its rendered page, built when missing", () => {
    const md = relinkSource(`See [the plan](file://${join(root, "docs", "plan.md")}).`, ctx)
    expect(md).toMatch(/\]\(b\.files\/plan-[0-9a-f]{8}\.html\)/)
    const page = readFileSync(join(root, ".local", "brainstorms", md.match(/\((b\.files\/[^)]+)\)/)![1]!), "utf8")
    expect(page).toContain("<caption>frontmatter</caption>")
    expect(page).toContain("<th>tags</th><td>a, b</td>")
  })

  test("a relative markdown link prefers the .html already beside it", () => {
    expect(relinkSource("[done](../../docs/done.md)", ctx)).toBe("[done](../../docs/done.html)")
  })

  test("links inside a code fence are left alone, links inside a board block are resolved", () => {
    const src = "```ts\n[x](../../docs/done.md)\n```\n```board-stickies\n- title: t\n  body: \"[x](../../docs/done.md)\"\n```\n"
    const outText = relinkSource(src, ctx)
    expect(outText).toContain("```ts\n[x](../../docs/done.md)\n```")
    expect(outText).toContain('body: "[x](../../docs/done.html)"')
  })

  test("a code span naming an existing file becomes a link; one naming nothing stays code", () => {
    const html = linkCodePaths("<p><code>docs/style.css</code> and <code>docs/nope.css</code> and <code>Board.ts</code></p>", ctx)
    expect(html).toContain('<a class="flink" target="_blank" rel="noopener" href="../../docs/style.css"><code>docs/style.css</code></a>')
    expect(html).toContain("<code>docs/nope.css</code> and <code>Board.ts</code>")
  })

  test("frontmatter renders as a table, and a page without one gets none", () => {
    expect(frontmatterTable("---\na: 1\n---\nx")).toContain("<th>a</th><td>1</td>")
    expect(frontmatterTable("# no frontmatter")).toBe("")
  })
})

describe("comments pinned on the board, in the built page", () => {
  const dir = mkdtempSync(join(tmpdir(), "board-pin-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const html = buildBoard(parseBoard(SRC), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const KEY = "brainstorm:x.html:v1"
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  function open(stored: string | null) {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (stored) w.localStorage.setItem(KEY, stored)
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }

  test("comment on… shows its key on the button, Esc while picking, and keeps it after", () => {
    const w = open(null)
    const b = w.document.querySelector("#pinMode")
    expect(b.querySelector("kbd").textContent).toBe("c")
    b.click()
    expect(b.querySelector(".l").textContent).toBe("pick a part…")
    expect(b.querySelector("kbd").textContent).toBe("Esc")
    b.click()
    expect(b.querySelector(".l").textContent).toBe("comment on…")
    expect(b.querySelector("kbd").textContent).toBe("c")
  })

  test("pick a sticky, write, save: a pin appears, survives a reload, and goes out with the answers", () => {
    const w = open(null)
    w.document.querySelector("#pinMode").click()
    expect(w.document.body.classList.contains("picking")).toBe(true)
    const sticky = w.document.querySelector('.sticky[data-k="s1"]')
    sticky.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const pop = w.document.querySelector("#pinpop")
    expect(pop.classList.contains("on")).toBe(true)
    pop.querySelector("textarea").value = "This risk is overstated."
    pop.querySelector('[data-act="save"]').click()
    expect(w.document.querySelectorAll(".pin").length).toBe(1)
    const saved = JSON.parse(w.localStorage.getItem(KEY))
    expect(saved.pins[0].a).toEqual({ z: "z1", zk: "findings", key: "k:s1" })
    const again = open(w.localStorage.getItem(KEY))
    expect(again.document.querySelectorAll(".pin").length).toBe(1)
    const answers = again.brainstormAnswers()
    expect(answers).toContain("### Comments I pinned on the board")
    expect(answers).toContain("On **Findings**, “Risk one")
    expect(answers).toContain(": This risk is overstated.")
  })

  test("a reader's sticky keeps its markdown: rendered on the board, raw in the export", () => {
    const w = open(JSON.stringify({ added: { b1: [{ id: "b1-a", md: "**bold** idea\n- one" }] } }))
    const txt = w.document.querySelector(".sticky.mine .txt")
    expect(txt.innerHTML).toContain("<strong>bold</strong>")
    expect(txt.innerHTML).toContain("<li>one</li>")
    expect(w.brainstormAnswers()).toContain("- **bold** idea\n  - one (in Findings)")
  })

  test("the bar says the board is kept in this browser", () => {
    const w = open(null)
    expect(w.document.querySelector("#saved").textContent).toBe("kept in this browser")
  })
})

describe("review fixes", () => {
  const root = mkdtempSync(join(tmpdir(), "board-fix-"))
  mkdirSync(join(root, ".git"))
  writeFileSync(join(root, "note.md"), "# Note\n")
  const ctx = linkContext(join(root, "b.md"), join(root, "b.html"))

  test("a fence with an info string stays a fence, and links after it still resolve", () => {
    const out = relinkSource('```ts title="x"\n[a](note.md)\n```\nafter [n](note.md)\n', ctx)
    expect(out).toContain('```ts title="x"\n[a](note.md)\n```')
    expect(out).toMatch(/after \[n\]\(b\.files\/note-[0-9a-f]{8}\.html\)/)
  })

  test("a stray % leaves the link as written instead of failing the build", () => {
    expect(relinkSource("[p](50%off.md)", ctx)).toBe("[p](50%off.md)")
  })

  test("a page rendered into .files/ names its source relatively, never by its absolute path", () => {
    relinkSource("[n](note.md)", ctx)
    const f = readdirSync(join(root, "b.files"))[0]!
    const html = readFileSync(join(root, "b.files", f), "utf8")
    expect(html).not.toContain(root)
    expect(html).toContain(`<p class="src">note.md</p>`)
  })

  const dir = mkdtempSync(join(tmpdir(), "board-drift-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const src = "# T\n\n## Z\n\nThe lede.\n\n```board-stickies\n- title: A\n```\n\nA paragraph to pin.\n"
  const html = buildBoard(parseBoard(src), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  function open(stored: string | null) {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (stored) w.localStorage.setItem("brainstorm:x.html:v1", stored)
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }

  test("a pin on a paragraph stays on it when the reader adds a sticky to the zone", () => {
    const w = open(null)
    w.document.querySelector("#pinMode").click()
    const p = [...w.document.querySelectorAll("#z1 .md p")].find((n: any) => n.textContent.includes("A paragraph to pin")) as any
    p.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    w.document.querySelector("#pinpop textarea").value = "on the paragraph"
    w.document.querySelector('#pinpop [data-act="save"]').click()
    const stored = JSON.parse(w.localStorage.getItem("brainstorm:x.html:v1"))
    stored.added = { b1: [{ id: "b1-x", md: "mine" }] }
    const again = open(JSON.stringify(stored))
    expect(again.brainstormAnswers()).toContain("“A paragraph to pin.”: on the paragraph")
  })
})

describe("markdown written inline in a sticky", () => {
  const dir = mkdtempSync(join(tmpdir(), "board-inline-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const html = buildBoard(parseBoard(SRC), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  const w = new Window({ url: "http://localhost/x.html" }) as any
  w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
  w.BRAINSTORM_KEY = "brainstorm:x.html"
  new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))

  test("a run turns bold, italic or code the moment its closing mark is typed", () => {
    expect(w.brainstormInlineRule("say **sdasd**")).toEqual({ tag: "strong", len: 9, inner: "sdasd" })
    expect(w.brainstormInlineRule("say *it*")).toEqual({ tag: "em", len: 4, inner: "it" })
    expect(w.brainstormInlineRule("run `x`")).toEqual({ tag: "code", len: 3, inner: "x" })
  })

  test("half a bold mark is not italic, and a lone star or a spaced pair stays text", () => {
    expect(w.brainstormInlineRule("**sdasd*")).toBeNull()
    expect(w.brainstormInlineRule("2 * 3")).toBeNull()
    expect(w.brainstormInlineRule("a * b *")).toBeNull()
  })

  test("a dash and a space at the start of a line make a bullet, 1. and a space a numbered item", () => {
    expect(w.brainstormBlockRule("- ")).toBe("UL")
    expect(w.brainstormBlockRule("* ")).toBe("UL")
    expect(w.brainstormBlockRule("1. ")).toBe("OL")
    expect(w.brainstormBlockRule("-\u00A0")).toBe("UL")
    expect(w.brainstormBlockRule("a - ")).toBeNull()
  })

  test("the formatted sticky goes back to plain markdown for the export", () => {
    const d = w.document.createElement("div")
    d.innerHTML = "A <strong>bold</strong>\u200B and <em>it</em> with <code>x</code><ul><li>one</li><li>two</li></ul>"
    expect(w.brainstormHtmlToMarkdown(d)).toBe("A **bold** and *it* with `x`\n- one\n- two")
    const k = w.document.createElement("div")
    k.innerHTML = '<b class="t">Title</b>The body.<span class="so">So: act.</span>'
    expect(w.brainstormHtmlToMarkdown(k)).toBe("**Title**\nThe body.\nSo: act.")
  })
})

describe("column balance", () => {
  const card = (q: string) => `- q: ${q}\n  context: c\n  options:\n    - pick: a\n      effect: ea\n    - pick: b\n      effect: eb\n`
  const dir = mkdtempSync(join(tmpdir(), "board-balance-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const build = (n: number) => buildBoard(parseBoard(`# T\n\n## Calls\n\n\`\`\`board-decisions\n${Array.from({ length: n }, (_, i) => card(`Q${i}`)).join("")}\`\`\`\n`), { out: join(dir, `b${n}.html`), source: "b.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

  test("a zone of three or more decision cards takes a row of its own, so its cards spread across it", () => {
    expect(build(3)).toContain('<section class="zone wide" id="z1" data-zk=')
  })

  test("two cards stay in a shared row", () => {
    expect(build(2)).toContain('<section class="zone" id="z1" data-zk=')
  })

  test("the runtime balancer promotes a zone that outgrows its row, and narrow screens get one zone per row", () => {
    const css = readFileSync(join(import.meta.dir, "Board.css"), "utf8")
    const js = readFileSync(join(import.meta.dir, "BoardRuntime.js"), "utf8")
    expect(js).toContain('classList.add("solo")')
    expect(css).toContain(".board>.zone.solo{flex:1 1 100%}")
    expect(css).toMatch(/@media\(max-width:48rem\)\{[\s\S]*\.board>\.zone,\.board>\.zone\.roomy\{flex:1 1 100%\}/)
  })
})

describe("readable diagrams", () => {
  test("flowcharts, state and ER diagrams get the ELK layout, so edge labels never stack", () => {
    for (const t of ["flowchart TD", "graph LR", "stateDiagram-v2", "erDiagram"])
      expect(readableLayout(handDrawn(`%% caption: x\n${t}\n  A --> B`))).toContain("config:\n  layout: elk\n  look: handDrawn")
  })

  test("a source that chose its layout keeps it, and types ELK does not lay out are left alone", () => {
    expect(readableLayout(handDrawn("---\nconfig:\n  layout: dagre\n---\nflowchart TD"))).not.toContain("elk")
    expect(readableLayout(handDrawn("sequenceDiagram\n  A->>B: hi"))).not.toContain("elk")
  })

  test("the runtime never shrinks a diagram below three quarters of its natural size", () => {
    const js = readFileSync(join(import.meta.dir, "BoardRuntime.js"), "utf8")
    expect(js).toContain("MIN_SCALE = 0.75")
  })
})

describe("inline markdown: the cases the review reproduced", () => {
  const dir = mkdtempSync(join(tmpdir(), "board-inline2-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const html = buildBoard(parseBoard(SRC), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  function open() {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }
  // put the caret at `off` in `node`, write `text` there, and fire the input event typing would fire
  function typeAt(w: any, el: any, node: any, off: number, text: string) {
    node.insertData(off, text)
    const sel = w.getSelection(), r = w.document.createRange()
    r.setStart(node, off + text.length); r.collapse(true); sel.removeAllRanges(); sel.addRange(r)
    const e = new w.Event("input", { bubbles: true }) as any
    Object.defineProperty(e, "inputType", { value: "insertText" })
    el.dispatchEvent(e)
  }

  test("a board sticky typed back to its own text is not exported as edited", () => {
    const w = open()
    const n = w.document.querySelector('.sticky[data-k="s2"]')
    n.appendChild(w.document.createTextNode("\u200B"))
    n.dispatchEvent(new w.Event("input"))
    expect(w.brainstormAnswers()).not.toContain("### Stickies I edited")
  })

  test("a dash typed on a fresh list item loses its marker instead of nesting a list", () => {
    const w = open()
    const d = w.document.createElement("div"); d.contentEditable = "true"; w.document.body.appendChild(d)
    d.innerHTML = "<ul><li>a</li><li>x</li></ul>"
    w.brainstormLive(d, () => {})
    const t = d.querySelectorAll("li")[1].firstChild
    typeAt(w, d, t, 0, "- ")
    expect(d.innerHTML).toBe("<ul><li>a</li><li>x</li></ul>")
  })

  test("a dash before a bare first line takes that line only, not the lines below it", () => {
    const w = open()
    const d = w.document.createElement("div"); d.contentEditable = "true"; w.document.body.appendChild(d)
    d.innerHTML = "abc<div>def</div>"
    w.brainstormLive(d, () => {})
    typeAt(w, d, d.firstChild, 0, "- ")
    expect(d.innerHTML).toBe("<ul><li>abc</li></ul><div>def</div>")
  })

  test("bold typed inside a sticky title exports as one bold title", () => {
    const w = open()
    const k = w.document.createElement("div")
    k.innerHTML = '<b class="t">Habit two <strong>x</strong>\u200B</b>'
    expect(w.brainstormHtmlToMarkdown(k)).toBe("**Habit two x**")
  })
})

describe("a decision card can carry a picture and a title link", () => {
  const src = "# T\n\n## Z\n\n```board-decisions\n- q: Hades\n  context: c\n  image: cover.img/1145360.jpg\n  link: https://store.steampowered.com/app/1145360/\n  options: [{pick: Buy, effect: e}, {pick: Skip, effect: f}]\n```\n"
  test("parsed onto the record, and absent keys stay absent", () => {
    const d = parseBoard(src).zones[0]!.segments[0]
    expect(d?.kind === "decisions" && d.items[0]!.image).toBe("cover.img/1145360.jpg")
    expect(d?.kind === "decisions" && d.items[0]!.link).toBe("https://store.steampowered.com/app/1145360/")
  })
  test("rendered as an image above the title, the title linked", () => {
    const dir = mkdtempSync(join(tmpdir(), "board-img-"))
    writeFileSync(join(dir, "t.css"), ":root{}")
    const html = buildBoard(parseBoard(src), { out: join(dir, "i.html"), source: "i.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(html).toContain('<img class="dec-img" src="cover.img/1145360.jpg"')
    expect(html).toContain('<a href="https://store.steampowered.com/app/1145360/" target="_blank" rel="noopener">Hades</a>')
  })
})

describe("a board that may travel names no path on this machine", () => {
  test("the inlined sketch bundle carries no home path, whichever folder built it", () => {
    const dir = mkdtempSync(join(tmpdir(), "board-public-"))
    writeFileSync(join(dir, "t.css"), ":root{}")
    const html = buildBoard(parseBoard("# T\n\n## Z\n\n```board-sketch\nheight: 20rem\n```\n"), { out: join(dir, "p.html"), source: "p.md", themeFile: join(dir, "t.css"), noDiagrams: true })
    expect(html).toContain("BrainstormSketch=")
    expect(html.includes(homedir())).toBe(false)
  }, 120_000)
})

describe("every page of a board carries the project's favicon, resolved from where it lands", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'
  const SRC_LINKED = "# T\n\n## Z\n\nSee [the note](note.md).\n"
  const icon = (html: string) => html.match(/<link rel="icon" href="(data:[^;]+);base64,([^"]*)">/)
  const repo = (base: string) => {
    mkdirSync(join(base, ".git"), { recursive: true })
    mkdirSync(join(base, ".local", "b"), { recursive: true })
    writeFileSync(join(base, ".local", "b", "note.md"), "# Note\n")
    return base
  }
  const pages = (root: string, iconFile?: string) => {
    const source = join(root, ".local", "b", "b.md")
    const out = join(root, ".local", "b", "b.html")
    const links = linkContext(source, out, undefined, iconFile)
    const b = parseBoard(relinkSource(SRC_LINKED, links))
    const opts = { out, source: "b.md", noDiagrams: true, noSketch: true, links, iconFile }
    const sidecar = readdirSync(join(root, ".local", "b", "b.files")).map((f) => readFileSync(join(root, ".local", "b", "b.files", f), "utf8"))
    return { board: buildBoard(b, opts), plain: buildPlain(b, opts), sidecar: sidecar[0]! }
  }

  test("a repo's declared .local/state/icon.png lands in the board, the plain page and every sidecar page", () => {
    const root = repo(mkdtempSync(join(tmpdir(), "icon-repo-")))
    mkdirSync(join(root, ".local", "state"), { recursive: true })
    writeFileSync(join(root, ".local", "state", "icon.png"), PNG)
    for (const html of Object.values(pages(root))) {
      expect(icon(html)?.[1]).toBe("data:image/png")
      expect(html).not.toContain(root)
    }
  })

  test("a workspace's icon above the repo wins over the repo's own favicon; without it the favicon is used", () => {
    const ws = mkdtempSync(join(tmpdir(), "icon-ws-"))
    mkdirSync(join(ws, ".local", "state"), { recursive: true })
    writeFileSync(join(ws, ".local", "state", "icon.png"), PNG)
    const inner = repo(join(ws, "client"))
    mkdirSync(join(inner, "static"), { recursive: true })
    writeFileSync(join(inner, "static", "favicon.svg"), SVG)
    expect(icon(pages(inner).board)?.[1]).toBe("data:image/png")
    const alone = repo(mkdtempSync(join(tmpdir(), "icon-fav-")))
    mkdirSync(join(alone, "static"), { recursive: true })
    writeFileSync(join(alone, "static", "favicon.svg"), SVG)
    const { board } = pages(alone)
    expect(icon(board)?.[1]).toBe("data:image/svg+xml")
    expect(Buffer.from(icon(board)![2]!, "base64").toString()).toBe(SVG)
  })

  test("--icon overrides whatever the repo declares, on every page and from the command line", () => {
    const root = repo(mkdtempSync(join(tmpdir(), "icon-flag-")))
    mkdirSync(join(root, ".local", "state"), { recursive: true })
    writeFileSync(join(root, ".local", "state", "icon.png"), PNG)
    writeFileSync(join(root, "mark.svg"), SVG)
    for (const html of Object.values(pages(root, join(root, "mark.svg")))) {
      expect(icon(html)?.[1]).toBe("data:image/svg+xml")
      expect(Buffer.from(icon(html)![2]!, "base64").toString()).toBe(SVG)
    }
    const src = join(root, ".local", "b", "cli.md")
    writeFileSync(src, "# T\n\n## Z\n\nText.\n")
    const run = Bun.spawnSync(["bun", join(import.meta.dir, "Board.ts"), src, "--icon", join(root, "mark.svg"), "--no-diagrams", "--no-sketch"])
    expect(run.exitCode).toBe(0)
    expect(icon(readFileSync(src.replace(/\.md$/, ".board.html"), "utf8"))?.[1]).toBe("data:image/svg+xml")
  })

  test("with nothing declared and no favicon, no page carries an icon and the head says so", () => {
    const root = repo(mkdtempSync(join(tmpdir(), "icon-none-")))
    for (const html of Object.values(pages(root))) {
      expect(html).not.toContain('rel="icon"')
      expect(html).toContain("<!-- icon: none -->")
    }
  })

  test.skipIf(!Bun.which("magick") && !Bun.which("convert"))("a large raster is shrunk to 64 px when ImageMagick is on PATH", () => {
    const root = repo(mkdtempSync(join(tmpdir(), "icon-big-")))
    mkdirSync(join(root, ".local", "state"), { recursive: true })
    const big = join(root, ".local", "state", "icon.png")
    Bun.spawnSync([(Bun.which("magick") ?? Bun.which("convert"))!, "-size", "180x180", "xc:teal", big])
    const png = Buffer.from(icon(pages(root).board)![2]!, "base64")
    expect(png.readUInt32BE(16)).toBe(64)
    expect(png.readUInt32BE(20)).toBe(64)
  })
})

describe("live drawer switch and pin anchors, in the built page", () => {
  const dir = mkdtempSync(join(tmpdir(), "board-drawer-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const build = (src: string, extra: object = {}) => buildBoard(parseBoard(src), { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true, ...extra })

  test("the drawer is on unless the frontmatter says `drawer: off` or the build says drawer: false", () => {
    expect(build(SRC)).not.toContain("BRAINSTORM_DRAWER")
    expect(build(SRC.replace("type: brainstorm", "type: brainstorm\ndrawer: off"))).toContain("window.BRAINSTORM_DRAWER=false;")
    expect(build(SRC.replace("type: brainstorm", "type: brainstorm\ndrawer: on"))).not.toContain("BRAINSTORM_DRAWER")
    expect(build(SRC, { drawer: false })).toContain("window.BRAINSTORM_DRAWER=false;")
  })

  const html = build(SRC)
  const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
  const KEY = "brainstorm:x.html:v1"
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
  function open(stored: string | null, page = html) {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(page.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (stored) w.localStorage.setItem(KEY, stored)
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }
  // a figure with two parts, set into a zone the way mermaid's svg is
  function figure(w: any, texts: string[]) {
    const host = w.document.createElement("div")
    host.className = "fig"
    host.dataset.fig = "9"
    host.innerHTML = `<svg>${texts.map((t) => `<text class="actor"><tspan>${t}</tspan></text>`).join("")}</svg>`
    const svg = host.querySelector("svg")
    host.querySelectorAll("text.actor").forEach((n: any) => Object.defineProperty(n, "ownerSVGElement", { value: svg }))
    return host
  }

  test("a place-in-zone pin stored before diagram parts were pickable keeps its place when a figure sits above it", () => {
    const w = open(JSON.stringify({ pins: [{ id: "p9", a: { z: "z1", i: 1 }, where: "Findings", label: "", text: "hello" }] }))
    // index 0 is the zone heading, 1 the lede
    w.document.querySelector("#z1 h2").after(figure(w, ["Alice", "Bob"]))
    const out = w.brainstormAnswers()
    expect(out).toContain("On **Findings**, “The lede of findings.”")
  })

  test("two diagram parts with the same words are told apart by their order, and each pin finds its own", () => {
    const w = open(null)
    const fig = figure(w, ["Alice", "Bob", "Alice"])
    w.document.querySelector("#z1 h2").after(fig)
    const actors = [...fig.querySelectorAll("text.actor")] as any[]
    w.document.querySelector("#pinMode").click()
    for (const [i, a] of actors.entries()) {
      if (i === 1) continue
      a.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
      const pop = w.document.querySelector("#pinpop")
      pop.querySelector("textarea").value = `on ${i}`
      pop.querySelector('[data-act="save"]').click()
      w.document.querySelector("#pinMode").click()
    }
    const keys = JSON.parse(w.localStorage.getItem(KEY)).pins.map((p: any) => p.a.key)
    expect(keys).toEqual(["n:9:Alice#0", "n:9:Alice#1"])
    const second = [...w.document.querySelectorAll(".pin")][1]
    second.click()
    expect(actors[2].classList.contains("pin-target")).toBe(true)
    expect(actors[0].classList.contains("pin-target")).toBe(false)
  })

  // the full-page viewer holds a copy of the figure's svg, the way DiagramViewer's show() sets it up
  function openViewer(w: any, fig: any) {
    const dv = w.document.getElementById("dv"), src = fig.querySelector("svg")
    const copy = src.cloneNode(true)
    copy.querySelectorAll("text.actor").forEach((n: any) => Object.defineProperty(n, "ownerSVGElement", { value: copy }))
    dv.querySelector(".dv-cam").appendChild(copy)
    dv.classList.add("on"); dv.dvFigure = fig; dv.dvSource = src
    dv.dispatchEvent(new w.CustomEvent("dv:open", { detail: { figure: fig } }))
    return { dv, parts: [...copy.querySelectorAll("text.actor")] as any[] }
  }

  test("in the full-page viewer, comment on… picks a part of the copy and pins it on its twin in the board's figure", () => {
    const w = open(null)
    const fig = figure(w, ["Alice", "Bob"])
    w.document.querySelector("#z1 h2").after(fig)
    const { dv, parts } = openViewer(w, fig)
    const btn = dv.querySelector(".dv-comment")
    expect(btn).not.toBeNull()
    expect(btn.querySelector("kbd").textContent).toBe("c")
    btn.click()
    expect(w.document.body.classList.contains("picking")).toBe(true)
    // both buttons switch label and key together, and neither loses its key
    for (const b of [btn, w.document.querySelector("#pinMode")]) {
      expect(b.querySelector(".l").textContent).toBe("pick a part…")
      expect(b.querySelector("kbd").textContent).toBe("Esc")
    }
    parts[1].dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const pop = w.document.querySelector("#pinpop")
    expect(pop.classList.contains("on")).toBe(true)
    pop.querySelector("textarea").value = "Bob is the wrong actor."
    pop.querySelector('[data-act="save"]').click()
    expect(JSON.parse(w.localStorage.getItem(KEY)).pins.map((p: any) => p.a.key)).toEqual(["n:9:Bob#0"])
    expect(dv.querySelectorAll(".dv-pins .pin").length).toBe(1)
    dv.dispatchEvent(new w.CustomEvent("dv:close"))
    expect(dv.querySelectorAll(".dv-pins .pin").length).toBe(0)
    expect(w.document.body.classList.contains("picking")).toBe(false)
  })

  test("an ephemeral view is marked at a glance: frame class, badge, tab title, and it stores nothing", () => {
    const w = new Window({ url: "http://localhost/x.html?ephemeral" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    const title = w.document.title
    new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    expect(w.document.documentElement.classList.contains("ephemeral")).toBe(true)
    expect(w.document.querySelector(".eph-badge")?.textContent).toBe("EPHEMERAL · nothing kept")
    expect(w.document.title).toBe("[ephemeral] " + title)
    w.document.querySelector("#pinMode").click()
    w.document.querySelector(".sticky:not(.add)").dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    w.document.querySelector("#pinpop textarea").value = "not kept"
    w.document.querySelector('#pinpop [data-act="save"]').click()
    expect(w.localStorage.getItem(KEY)).toBeNull()
  })

  test("in the viewer, a drag that panned is never a pick", () => {
    const w = open(null)
    const fig = figure(w, ["Alice", "Bob"])
    w.document.querySelector("#z1 h2").after(fig)
    const { dv, parts } = openViewer(w, fig)
    dv.querySelector(".dv-comment").click()
    dv.dvMoved = true
    parts[0].dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(w.document.querySelector("#pinpop").classList.contains("on")).toBe(false)
    expect(w.document.body.classList.contains("picking")).toBe(true)
  })

  const tray = (w: any) => w.document.getElementById("pinTray")
  const trayText = (w: any) => (tray(w) ? tray(w).textContent + [...tray(w).querySelectorAll("textarea")].map((t: any) => t.value).join(" | ") : "")

  test("a pin whose zone a rebuild removed is never hidden: it is in the tray with its words and zone, and it is exported", () => {
    // zone z1 still exists, but it is another zone: the pin must not land on whatever now holds its index
    const w = open(JSON.stringify({ pins: [{ id: "p7", a: { z: "z1", zk: "gone-zone", i: 0 }, where: "Gone zone", label: "old words", text: "keep me" }] }))
    expect(tray(w) === null).toBe(false)
    expect(trayText(w)).toContain("Gone zone")
    expect(trayText(w)).toContain("old words")
    expect(trayText(w)).toContain("keep me")
    expect(w.brainstormAnswers()).toContain("keep me")
    expect(w.brainstormAnswers()).toContain("(no longer on the board)")
    // editable and deletable, and the stored state follows
    const ta = tray(w).querySelector("textarea")
    ta.value = "edited"
    ta.dispatchEvent(new w.Event("input", { bubbles: true }))
    expect(JSON.parse(w.localStorage.getItem(KEY)).pins[0].text).toBe("edited")
    tray(w).querySelector(".tray-del").click()
    expect(JSON.parse(w.localStorage.getItem(KEY)).pins).toEqual([])
    expect(tray(w) === null).toBe(true)
  })

  test("take into account hands the tray to the live layer and clears what went out unchanged once received", () => {
    const w = open(JSON.stringify({ pins: [{ id: "p7", a: { z: "z1", zk: "gone-zone", i: 0 }, where: "Gone zone", label: "old words", text: "keep me" }] }))
    let sent = "", done: any = null
    w.liveHandOver = (txt: string, cb: any) => { sent = txt; done = cb; cb(null, "sent") }
    tray(w).querySelector(".tray-take").click()
    expect(sent).toContain("take into account, then clean up")
    expect(sent).toContain("[p7] On Gone zone")
    expect(sent).toContain("keep me")
    expect(JSON.parse(w.localStorage.getItem(KEY)).pins.length).toBe(1)
    done(null, "received")
    expect(JSON.parse(w.localStorage.getItem(KEY)).pins).toEqual([])
    expect(tray(w) === null).toBe(true)
  })

  test("a tab that fell behind another one never saves over the newer state, and says so", () => {
    const w = open(JSON.stringify({ savedAt: "2026-10-15T08:00:00.000Z", pins: [] }))
    // another tab saves after this one loaded
    w.localStorage.setItem(KEY, JSON.stringify({ savedAt: "2026-10-15T08:05:00.000Z", pins: [], dec: { "1": { pick: "newer" } } }))
    w.document.querySelector("#pinMode").click()
    const sticky = w.document.querySelector(".sticky:not(.add)")
    sticky.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    const pop = w.document.querySelector("#pinpop")
    pop.querySelector("textarea").value = "from the stale tab"
    pop.querySelector('[data-act="save"]').click()
    const stored = JSON.parse(w.localStorage.getItem(KEY))
    expect(stored.dec["1"].pick).toBe("newer")
    expect(stored.pins).toEqual([])
    expect(w.document.getElementById("staleBar")?.textContent).toContain("changed in another tab")
  })

  test("a pin keeps its place when its zone is renamed: by its sticky, and by its words", () => {
    const renamed = build(SRC.replace("## Findings {wide}", "## Results {wide}"))
    const w = open(JSON.stringify({ pins: [
      { id: "p1", a: { z: "z1", zk: "findings", key: "k:s1" }, where: "Findings", label: "Risk one", text: "on a sticky" },
      { id: "p2", a: { z: "z1", zk: "findings", i: 1 }, where: "Findings", label: "The lede of findings.", text: "on the lede" },
    ] }), renamed)
    expect(tray(w) === null).toBe(true)
    const out = w.brainstormAnswers()
    expect(out).toContain("On **Results**, “Risk one")
    expect(out).toContain("On **Results**, “The lede of findings.”")
    expect(out).not.toContain("no longer on the board")
  })

  test("a card note and pick kept for a card that changed are in the tray and in the export, and can be edited and deleted", () => {
    const w = open(JSON.stringify({ orphans: [{ q: "Old question?", pick: "Option X", note: "my long note", why: "question" }, { q: "Pick one?", pick: "Old text", why: "option" }] }))
    expect(trayText(w)).toContain("Old question?")
    expect(trayText(w)).toContain("Option X")
    expect(trayText(w)).toContain("my long note")
    expect(trayText(w)).toContain("Old text")
    const out = w.brainstormAnswers()
    expect(out).toContain("### Cards whose question or answer changed")
    expect(out).toContain("**Old question?** I had picked: Option X")
    expect(out).toContain("Note: my long note")
    tray(w).querySelectorAll(".tray-del")[0].click()
    expect(JSON.parse(w.localStorage.getItem(KEY)).orphans.map((o: any) => o.q)).toEqual(["Pick one?"])
  })
})

describe("facts pages: the fact sticky and the reply box", () => {
  const FACTS = `# Reply to *Ceri*

## Facts {wide}

\`\`\`board-stickies
- title: Silence is yours
  body: 18 days, zero comments
  kind: fact
- title: A risk
  kind: risk
\`\`\`

## Your reply

\`\`\`board-reply
to: "Ceri on #9"
lang: English, GitHub Markdown
hint: Your words; the pass fixes typos only.
\`\`\`
`
  const dir = mkdtempSync(join(tmpdir(), "board-facts-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const b = parseBoard(FACTS)
  const html = buildBoard(b, { out: join(dir, "f.html"), source: "f.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

  test("a fact sticky has its own class and legend, and sorts first", () => {
    expect(html).toContain('class="sticky k-fact"')
    expect(html).toContain("fact, with its source")
    expect(html.indexOf("k-fact")).toBeLessThan(html.indexOf('class="sticky k-risk"'))
  })

  test("the reply box renders empty in the side drawer, with its addressee, language and word count", () => {
    expect(b.zones[1]!.segments[0]).toEqual({ kind: "reply", value: { to: "Ceri on #9", lang: "English, GitHub Markdown", hint: "Your words; the pass fixes typos only." } })
    const zone = html.match(/<section class="zone" id="z2"[^>]*>[\s\S]*?<\/section>/)![0]
    expect(zone).toContain('<div class="reply-stub" data-r="1"><b>Your reply to Ceri on #9</b>')
    expect(zone).not.toContain("<textarea")
    const drawer = html.match(/<aside class="drawer" id="replyDrawer"[\s\S]*?<\/aside>/)![0]
    expect(drawer).toMatch(/<div class="reply" data-r="1">[\s\S]*<textarea class="reply-box"[^>]*><\/textarea>/)
    expect(html).toContain('id="drawerToggle"')
    expect(html).toContain("Your reply to Ceri on #9")
    expect(html).toContain('<span class="reply-lang">English, GitHub Markdown</span>')
    expect(html).toMatch(/<textarea class="reply-box"[^>]*><\/textarea>/)
    expect(html).not.toContain('<p class="why-lean"')
  })

  test("the plain page names the reply box without inventing its text", () => {
    expect(toMarkdown(b)).toContain("**Your reply to Ceri on #9** (English, GitHub Markdown). Your words; the pass fixes typos only.")
  })

  test("the reply is saved, survives a reload, and leads the export verbatim", () => {
    const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
    const KEY = "brainstorm:f.html:v1"
    const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
    const open = (stored: string | null) => {
      const w = new Window({ url: "http://localhost/f.html" }) as any
      w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
      if (stored) w.localStorage.setItem(KEY, stored)
      w.BRAINSTORM_KEY = "brainstorm:f.html"
      new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
      return w
    }
    const w = open(null)
    expect(w.brainstormAnswers()).not.toContain("My reply")
    const ta = w.document.querySelector(".reply-box")
    ta.value = "Hi Ceri,\n\nThank you.  Two spaces stay.\n"
    ta.dispatchEvent(new w.Event("input"))
    expect(w.document.querySelector(".reply-count").textContent).toBe("7 words")
    const again = open(w.localStorage.getItem(KEY))
    expect(again.document.querySelector(".reply-box").value).toBe("Hi Ceri,\n\nThank you.  Two spaces stay.\n")
    const out = again.brainstormAnswers()
    expect(out).toContain("### My reply to Ceri on #9\n\nHi Ceri,\n\nThank you.  Two spaces stay.\n")
    expect(out.indexOf("### My reply")).toBeLessThan(out.indexOf("Left open") === -1 ? Infinity : out.indexOf("Left open"))
  })

  test("the drawer opens on a first visit, toggles from the bar, the stub, ✕ and r, and remembers", () => {
    const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
    const KEY = "brainstorm:f.html:v1"
    const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
    const open = (stored: string | null) => {
      const w = new Window({ url: "http://localhost/f.html" }) as any
      w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
      if (stored) w.localStorage.setItem(KEY, stored)
      w.BRAINSTORM_KEY = "brainstorm:f.html"
      new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
      return w
    }
    const w = open(null)
    const isOpen = (x: any) => x.document.body.classList.contains("drawer-open")
    expect(isOpen(w)).toBe(true)
    w.document.querySelector("#drawerClose").click()
    expect(isOpen(w)).toBe(false)
    w.document.querySelector(".reply-open").click()
    expect(isOpen(w)).toBe(true)
    w.document.querySelector("#drawerToggle").click()
    expect(isOpen(w)).toBe(false)
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "r", bubbles: true }))
    expect(isOpen(w)).toBe(true)
    const ta = w.document.querySelector(".reply-box")
    ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "r", bubbles: true }))
    expect(isOpen(w)).toBe(true)
    ta.value = "one two three"
    ta.dispatchEvent(new w.Event("input"))
    expect(w.document.querySelector(".reply-stub .reply-count").textContent).toBe("3 words")
    w.document.querySelector("#drawerClose").click()
    expect(isOpen(open(w.localStorage.getItem(KEY)))).toBe(false)
  })

  test("the drawer resizes from its grip, keeps the width per board, and a double-click resets it", () => {
    const runtime = html.match(/<script type="module">\n([\s\S]*?)\n<\/script>/)![1]!
    const KEY = "brainstorm:f.html:v1"
    const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator"]
    const open = (stored: string | null) => {
      const w = new Window({ url: "http://localhost/f.html", width: 1600, height: 900 }) as any
      w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
      if (stored) w.localStorage.setItem(KEY, stored)
      w.BRAINSTORM_KEY = "brainstorm:f.html"
      new Function(...GLOBALS, runtime)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
      return w
    }
    const width = (x: any) => x.document.documentElement.style.getPropertyValue("--drawer-w")
    expect(html).toContain('<div class="drawer-grip" id="drawerGrip" role="separator"')
    const w = open(null)
    expect(width(w)).toBe("")
    const grip = w.document.querySelector("#drawerGrip")
    for (let i = 0; i < 40; i++) grip.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }))
    const wide = parseInt(width(w))
    expect(wide).toBe(1600 - 360)
    expect(isNaN(wide)).toBe(false)
    expect(width(open(w.localStorage.getItem(KEY)))).toBe(wide + "px")
    grip.dispatchEvent(new w.MouseEvent("click", { bubbles: true, detail: 2 }))
    expect(width(w)).toBe("")
    expect(width(open(w.localStorage.getItem(KEY)))).toBe("")
  })
})

describe("the # guard accepts what YAML reads whole", () => {
  test("a quoted value, a block scalar and a hash with no digit pass", () => {
    const src = "# T\n\n## Z\n\n```board-stickies\n- title: \"PR #22\"\n  body: |\n    line one, PR #22 ready\n    line two\n  so: 'issue #9'\n- title: C# and F#\n```\n\n```board-idea\nheadline: |\n  4 files, PR #22 ready\n```\n"
    const b = parseBoard(src)
    const st = b.zones[0]!.segments[0] as { kind: "stickies"; items: { title: string; body?: string; so?: string }[] }
    expect(st.items[0]!.title).toBe("PR #22")
    expect(st.items[0]!.body).toContain("PR #22 ready")
    expect(st.items[0]!.so).toBe("issue #9")
    expect(st.items[1]!.title).toBe("C# and F#")
  })
})

describe("fenced code in a zone", () => {
  test("is a framed block with a working Copy, and a board without one ships no copy script", () => {
    const dir = mkdtempSync(join(tmpdir(), "board-code-"))
    writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
    const opts = { out: join(dir, "c.html"), source: "c.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true }
    const withCode = buildBoard(parseBoard("# T\n\n## Z\n\n```markdown\nHello\n```\n"), opts)
    expect(withCode).toContain('<div class="code"><button class="copy" type="button">Copy</button><pre><code class="lang-markdown">')
    expect(withCode.match(/document\.querySelectorAll\("button\.copy"\)/g)?.length).toBe(1)
    expect(buildBoard(parseBoard("# T\n\n## Z\n\nplain\n"), opts)).not.toContain('querySelectorAll("button.copy")')
  })
})

describe("board-index: a list searched and narrowed by chips", () => {
  const SRC_INDEX = `# Index board

## The list {wide}

\`\`\`board-index
placeholder: find a page
facets: [kind, project]
cap: 2
items:
  - title: Écoute des sessions
    link: ../a/one.html
    meta: myrepo · brainstorms
    tags: {kind: niceboard, project: myrepo}
    text: the background session answers the board
  - title: Release plan
    link: https://example.org/plan
    meta: alpha · forge
    tags: {kind: page, project: alpha}
    text: nothing about it
  - title: Zome roadmap
    meta: beta
    tags: {kind: niceboard, project: beta}
    text: one zome, four consumers
\`\`\`
`
  const dir = mkdtempSync(join(tmpdir(), "board-idx-"))
  writeFileSync(join(dir, "t.css"), ":root{--bg:#fff}")
  const board = parseBoard(SRC_INDEX)
  const html = buildBoard(board, { out: join(dir, "x.html"), source: "x.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

  test("parses items, links, tags, facets and cap", () => {
    const seg = board.zones[0]!.segments[0] as any
    expect(seg.kind).toBe("index")
    expect(seg.value.items.length).toBe(3)
    expect(seg.value.facets).toEqual(["kind", "project"])
    expect(seg.value.cap).toBe(2)
    expect(seg.value.items[0].tags).toEqual({ kind: "niceboard", project: "myrepo" })
  })

  test("refuses a link that is neither http(s) nor relative, and a bad cap", () => {
    expect(() => parseBoard("# T\n\n## Z\n\n```board-index\nitems:\n  - title: x\n    link: javascript:alert(1)\n```\n")).toThrow(/a link is http\(s\) or a path relative/)
    for (const bad of ["java\\tscript:alert(1)", "\\u0001javascript:alert(1)", " javascript:x"]) {
      expect(() => parseBoard(`# T\n\n## Z\n\n\`\`\`board-index\nitems:\n  - title: x\n    link: "${bad}"\n\`\`\`\n`)).toThrow(/a link is http\(s\)/)
    }
    expect(() => parseBoard("# T\n\n## Z\n\n```board-index\ncap: 0\nitems:\n  - title: x\n```\n")).toThrow(/cap must be a positive/)
    expect(() => parseBoard("# T\n\n## Z\n\n```board-index\nitems: []\n```\n")).toThrow(/items must be a non-empty YAML list/)
  })

  test("the plain page lists every item with its link", () => {
    const md = toMarkdown(board)
    expect(md).toContain("- [Écoute des sessions](../a/one.html) · myrepo · brainstorms")
    expect(md).toContain("- Zome roadmap · beta")
  })

  test("its styles and script ride only on a board that has one", () => {
    expect(html).toContain(".bidx-q{")
    expect(html).toContain("board-index runtime")
    const plain = buildBoard(parseBoard("# T\n\n## Z\n\nText.\n"), { out: join(dir, "y.html"), source: "y.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })
    expect(plain).not.toContain("bidx")
  })

  function open() {
    const w = new Window({ url: "http://localhost/x.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    const js = readFileSync(join(import.meta.dir, "BoardIndex.js"), "utf8")
    const G = ["window", "document"]
    new Function(...G, js)(w, w.document)
    const q = w.document.querySelector(".bidx-q")
    const visible = () => [...w.document.querySelectorAll(".bidx-item")].filter((li: any) => !li.hidden).map((li: any) => li.querySelector("a,b").textContent)
    const type = (v: string) => { q.value = v; q.dispatchEvent(new w.Event("input")) }
    return { w, q, visible, type }
  }

  test("shows the first cap items and offers the rest", () => {
    const { w, visible } = open()
    expect(visible().length).toBe(2)
    const more = w.document.querySelector(".bidx-show")
    expect(more.hidden).toBe(false)
    more.click()
    expect(visible().length).toBe(3)
  })

  test("every word must match, accents and case ignored, content included, with a snippet", async () => {
    const { w, visible, type } = open()
    type("ECOUTE")
    await Bun.sleep(120)
    expect(visible()).toEqual(["Écoute des sessions"])
    type("background board")
    await Bun.sleep(120)
    expect(visible()).toEqual(["Écoute des sessions"])
    expect(w.document.querySelector(".bidx-item:not([hidden]) .bidx-snip mark").textContent).toBe("background")
    type("background alpha")
    await Bun.sleep(120)
    expect(visible()).toEqual([])
    expect(w.document.querySelector(".bidx-none").hidden).toBe(false)
  })

  test("chips filter OR inside a facet and AND across facets, and count what they would show", () => {
    const { w, visible } = open()
    const chip = (f: string, v: string) => w.document.querySelector(`.bidx-facet[data-f="${f}"] .bidx-chip[data-v="${v}"]`)
    chip("kind", "niceboard").click()
    expect(visible().sort()).toEqual(["Zome roadmap", "Écoute des sessions"].sort())
    expect(chip("project", "alpha").querySelector("i").textContent).toBe("0")
    chip("project", "myrepo").click()
    expect(visible()).toEqual(["Écoute des sessions"])
    chip("project", "beta").click()
    expect(visible().length).toBe(2)
    w.document.querySelector(".bidx-clear").click()
    expect(visible().length).toBe(2) // cap again
    expect(w.document.querySelector(".bidx-count").textContent).toContain("3 listed")
  })
})

describe("nested lists in sticky bodies", () => {
  test("a multi-line sticky body keeps its indentation as nested ul", async () => {
    const { stickyMarkdown } = await import("./Board.ts")
    const html = stickyMarkdown("- PR #11273\n    - Needs a reviewer\n")
    expect(html).toContain("<li>PR #11273\n<ul>\n<li>Needs a reviewer</li>")
  })
})
