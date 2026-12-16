// Links between stickies, from the source to the page.
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { BoardError, buildBoard, parseBoard, toMarkdown } from "./Board.ts"
import { foldStrings } from "./cork.ts"

const dir = mkdtempSync(join(tmpdir(), "cork-"))
writeFileSync(join(dir, "t.css"), ":root{--bg:#111;--accent:#e3bf68}")
const build = (src: string) => buildBoard(parseBoard(src), { out: join(dir, "b.html"), source: "b.md", themeFile: join(dir, "t.css"), noDiagrams: true, noSketch: true })

const SRC = `---
lang: fr
---
# Corkboard

## Le duo

\`\`\`board-stickies
- title: Notre propre harnais
  kind: idea
  body: un socle solide
- title: Hermes comme socle ?
  kind: idea
  links:
    - { to: Notre propre harnais, rel: précise }
- title: "Contre : notre Sel vit dans Claude Code"
  kind: risk
  links:
    - { to: Hermes comme socle ?, rel: contredit }
    - { to: Le verdict, rel: limite }
\`\`\`

## Ailleurs

\`\`\`board-stickies
- title: Le verdict
  kind: works
- title: Sans lien
  kind: fact
\`\`\`
`

describe("links between stickies", () => {
  test("links parse on the sticky that speaks", () => {
    const b = parseBoard(SRC)
    const s = b.zones[0]!.segments.find((x) => x.kind === "stickies") as any
    expect(s.items[2].links).toEqual([{ to: "Hermes comme socle ?", rel: "contredit" }, { to: "Le verdict", rel: "limite" }])
  })
  test("a link to no sticky's title fails the build, naming the sticky and the target", () => {
    const bad = SRC.replace("to: Notre propre harnais", "to: Notre harnais")
    expect(() => parseBoard(bad)).toThrow(BoardError)
    expect(() => parseBoard(bad)).toThrow(/sticky "Hermes comme socle \?".*"Notre harnais"/)
  })
  test("an unknown relation fails the build and lists the known ones", () => {
    expect(() => parseBoard(SRC.replace("rel: précise", "rel: aime"))).toThrow(/rel "aime" is not one of précise, appuie/)
    // the message names the sticky by its title and the link by its place, counted from 1 (pm#89)
    expect(() => parseBoard(SRC.replace("rel: limite", "rel: inspire"))).toThrow(/sticky "Contre : notre Sel vit dans Claude Code", link 2 of 2: rel "inspire"/)
    expect(() => parseBoard(SRC.replace("rel: précise", "rel: aime"))).toThrow(/sticky "Hermes comme socle \?", link 1 of 1: rel "aime"/)
  })
  test("each linked block gets its own corkboard; a link to another zone ends on an anchor, never a string across zones", () => {
    const w = new Window() as any
    w.document.write(build(SRC).replace(/<script[\s\S]*?<\/script>/g, ""))
    const d = w.document
    const corks = d.querySelectorAll(".corkwrap")
    expect(corks.length).toBe(2)
    const duo = d.querySelector('#z1 .corkwrap'), ailleurs = d.querySelector('#z2 .corkwrap')
    expect(duo.querySelectorAll(".cnote").length).toBe(3)
    expect(duo.querySelectorAll(".cstr").length).toBe(3)
    const out = duo.querySelector(".canchor")
    expect(out.textContent).toContain("Ailleurs")
    expect(out.textContent).toContain("Le verdict")
    // the anchor leads to the sticky's own key in the other zone
    expect(d.querySelector(`#z2 .sticky[data-k="${out.dataset.goto}"]`).textContent).toContain("Le verdict")
    // the other zone shows the same string arriving, from an anchor back to the first zone
    expect(ailleurs.querySelectorAll(".cstr").length).toBe(1)
    expect(ailleurs.querySelector(".canchor").textContent).toContain("Le duo")
    // the cards stay the default view; the corkboard waits hidden, with its switch, in French
    expect(duo.hasAttribute("hidden")).toBe(true)
    expect([...d.querySelectorAll("#z1 .viewbar .vb")].map((b: any) => b.textContent)).toEqual(["cartes", "liège"])
    // the switch comes before the block's cards, so a long block does not push it out of view
    const html = build(SRC), bar = html.indexOf('class="viewbar" data-block="b1"')
    expect(bar).toBeGreaterThan(-1)
    expect(bar).toBeLessThan(html.indexOf('class="stickies" data-block="b1"'))
    // labels speak the source's language
    expect([...duo.querySelectorAll(".cstr text")].map((t: any) => t.textContent).sort()).toEqual(["contredit", "limite", "précise"])
  })
  test("a board with no links carries no corkboard, no cork style and no cork script", () => {
    const html = build(SRC.replace(/\n  links:\n(    - .*\n)+/g, "\n"))
    expect(html).not.toContain("corkwrap")
    expect(html).not.toContain(".viewbar")
    expect(html).not.toContain("cork:")
  })
  test("the plain page lists each link under its sticky", () => {
    expect(toMarkdown(parseBoard(SRC))).toContain("- contredit → *Hermes comme socle ?*")
  })
})

describe("strings drawn by hand go back into the source", () => {
  const EXPORT = [
    "### Strings I drew on the corkboard",
    '- on "Notre propre harnais": links: [{ to: "Contre : notre Sel vit dans Claude Code", rel: "contredit" }]',
    '- on "Hermes comme socle ?": links: [{ to: "Le verdict", rel: "conclut" }]',
    '- on "Le verdict": links: [{ to: "Sans lien", rel: "appuie" }]',
    '- on "Hermes comme socle ?": links: [{ to: "Notre propre harnais", rel: "précise" }]',
  ].join("\n")
  test("each string lands in the links of the sticky it was drawn from, and the board builds and draws it", () => {
    const r = foldStrings(SRC, EXPORT)
    // the last line is already in the source: skipped, not doubled
    expect(r).toMatchObject({ folded: 3, missing: [] })
    const b = parseBoard(r.src)
    const all = b.zones.flatMap((z) => z.segments).flatMap((s: any) => (s.kind === "stickies" ? s.items : []))
    const of = (t: string) => all.find((x: any) => x.title === t).links
    expect(of("Notre propre harnais")).toEqual([{ to: "Contre : notre Sel vit dans Claude Code", rel: "contredit" }])
    expect(of("Hermes comme socle ?")).toEqual([{ to: "Notre propre harnais", rel: "précise" }, { to: "Le verdict", rel: "conclut" }])
    expect(of("Le verdict")).toEqual([{ to: "Sans lien", rel: "appuie" }])
    const w = new Window() as any
    w.document.write(build(r.src).replace(/<script[\s\S]*?<\/script>/g, ""))
    expect(w.document.querySelectorAll('#z2 .corkwrap .cstr[data-rel="appuie"]').length).toBe(1)
  })
  test("a title the source does not hold is reported, never guessed", () => {
    expect(foldStrings(SRC, '- on "Personne": links: [{ to: "Le verdict", rel: "appuie" }]')).toMatchObject({ folded: 0, missing: ["Personne"] })
  })
})

// The page's own scripts, run against the built page in a DOM: what the reader drew goes out in the line foldStrings
// reads back, so the round trip from a drawn string to a source string is held here and not only by hand.
describe("a string drawn on the page, out with the answers and back into the source", () => {
  const html = build(SRC)
  const scripts = [...html.matchAll(/<script type="module">\n([\s\S]*?)<\/script>/g)].map((m) => m[1]!)
  const runtime = scripts[0]!, corkJs = scripts.find((s) => s.includes("NB_CORK"))!
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator", "setTimeout", "clearTimeout"]
  function open(hand: { a: string; b: string; rel: string }[]) {
    const w = new Window({ url: "http://localhost/b.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    w.BRAINSTORM_KEY = "brainstorm:b.html"
    w.localStorage.setItem("brainstorm:b.html:cork", JSON.stringify({ hand: { b1: hand } }))
    for (const js of [runtime, corkJs]) new Function(...GLOBALS, js)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }
  // s1, s2 and s3 are the first three stickies of the fixture; the string s2 → s1 is already in the source
  const drawn = { a: "n:s1", b: "n:s3", rel: "conclut" }, already = { a: "n:s2", b: "n:s1", rel: "précise" }

  test("the drawn string is drawn dashed and leaves in the line the source takes back; one the source has is neither", () => {
    const w = open([drawn, already])
    expect(w.document.querySelectorAll('.corkwrap[data-block="b1"] .cstr.hand').length).toBe(1)
    const answers: string = w.brainstormAnswers()
    expect(answers).toContain("### Strings I drew on the corkboard")
    const lines = answers.split("\n").filter((l) => l.startsWith("- on "))
    expect(lines).toEqual(['- on "Notre propre harnais": links: [{ to: "Contre : notre Sel vit dans Claude Code", rel: "conclut" }]'])
    const r = foldStrings(SRC, answers)
    expect(r).toMatchObject({ folded: 1, missing: [], rejected: [] })
    const back = parseBoard(r.src).zones[0]!.segments.flatMap((s: any) => (s.kind === "stickies" ? s.items : []))
    expect(back.find((x: any) => x.title === "Notre propre harnais").links).toEqual([{ to: "Contre : notre Sel vit dans Claude Code", rel: "conclut" }])
  })
})

describe("folding never breaks a board that builds", () => {
  const W = (body: string) => "# T\n\n## Z\n\n```board-stickies\n" + body + "- title: B\n  kind: fact\n```\n"
  const ex = (f: string, t: string, r = "appuie") => `- on ${JSON.stringify(f)}: links: [{ to: ${JSON.stringify(t)}, rel: ${JSON.stringify(r)} }]`
  const linksOf = (src: string, t: string) => parseBoard(src).zones[0]!.segments.flatMap((s: any) => (s.kind === "stickies" ? s.items : [])).find((x: any) => x.title === t)
  test("a body in paragraphs keeps every paragraph, and the string lands after it", () => {
    for (const tail of ["  so: then\n\n", "  links:\n    - { to: B, rel: précise }\n"]) {
      const r = foldStrings(W("- title: A\n  kind: idea\n  body: |\n    First.\n\n    Second.\n" + tail), ex("A", "B"))
      const a = linksOf(r.src, "A")
      expect(a.body).toBe("First.\n\nSecond.")
      expect(a.links.at(-1)).toEqual({ to: "B", rel: "appuie" })
    }
  })
  test("a flow list over several lines takes the string before its bracket", () => {
    for (const list of ["  links: [\n    { to: B, rel: précise }\n    ]\n", "  links: [\n    { to: B, rel: précise },\n    ]\n", "  links: [{ to: B, rel: précise },\n    { to: B, rel: limite }]\n", "  links: []\n"]) {
      const r = foldStrings(W("- title: A\n  kind: idea\n" + list), ex("A", "B"))
      expect(r.folded).toBe(1)
      expect(linksOf(r.src, "A").links.at(-1)).toEqual({ to: "B", rel: "appuie" })
    }
  })
  test("an unknown relation, a sticky tied to itself and an unknown target are reported and leave the source as it was", () => {
    const src = W("- title: A\n  kind: idea\n")
    expect(foldStrings(src, ex("A", "B", "aime"))).toMatchObject({ src, folded: 0, rejected: [ex("A", "B", "aime")] })
    expect(foldStrings(src, ex("A", "A"))).toMatchObject({ src, folded: 0, rejected: [ex("A", "A")] })
    expect(foldStrings(src, ex("A", "Zed"))).toMatchObject({ src, folded: 0, missing: ["Zed"] })
  })
  test("titles are read as YAML reads them, and a hostile target stays one quoted string", () => {
    const quoted = foldStrings(W("- title: 'It''s A'\n  kind: idea\n- title: \"They said \\\"go\\\"\"\n  kind: idea\n"), ex("It's A", "B") + "\n" + ex('They said "go"', "B"))
    expect(quoted.folded).toBe(2)
    expect(linksOf(quoted.src, 'They said "go"').links).toEqual([{ to: "B", rel: "appuie" }])
    const hostile = foldStrings(W("- title: A\n  kind: idea\n"), ex("A", 'B" }]\n  body: pwned'))
    expect(hostile).toMatchObject({ folded: 0, missing: ['B" }]\n  body: pwned'] })
    expect(linksOf(hostile.src, "A").body).toBeUndefined()
  })
})

describe("a corkboard note opens its full sticky in the shared viewer (pm#151, the user 2026-11-16 20:44)", () => {
  const SRC2 = SRC.replace("  body: un socle solide", "  body: |\n    un socle solide\n\n    et un **second** paragraphe\n  so: donc on le garde")
  const html = build(SRC2)
  const mods = [...html.matchAll(/<script type="module">\n([\s\S]*?)<\/script>/g)].map((m) => m[1]!)
  const runtime = mods[0]!, corkJs = mods.find((s) => s.includes("NB_CORK"))!
  const viewer = [...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].map((m) => m[1]!).find((s) => s.includes("dvOpen"))!
  const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator", "setTimeout", "clearTimeout", "CustomEvent"]
  function page() {
    const w = new Window({ url: "http://localhost/b.html" }) as any
    w.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    w.BRAINSTORM_KEY = "brainstorm:b.html"
    for (const js of [runtime, corkJs, viewer]) new Function(...GLOBALS, js)(...GLOBALS.map((k) => (k === "window" ? w : w[k])))
    return w
  }
  const note = (w: any, key: string) => w.document.querySelector(`.cnote[data-key="n:${key}"]`)
  const press = (w: any, el: any, key: string) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
  const dv = (w: any) => w.document.getElementById("dv")

  test("a click opens the viewer on the sticky's whole content: title, body paragraphs, so", () => {
    const w = page()
    expect(dv(w).classList.contains("on")).toBe(false)
    note(w, "s1").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(dv(w).classList.contains("on")).toBe(true)
    const t = dv(w).querySelector(".dv-cam").textContent
    expect(t).toContain("Notre propre harnais")
    expect(t).toContain("un socle solide")
    expect(t).toContain("second")
    expect(t).toContain("donc on le garde")
    expect(dv(w).querySelector(".dv-cam .sticky.k-idea")).not.toBeNull()
  })

  test("Enter opens it too, and lists the strings in and out with their relation and the other sticky", () => {
    const w = page()
    press(w, note(w, "s2"), "Enter")
    expect(dv(w).classList.contains("on")).toBe(true)
    const strings = [...dv(w).querySelectorAll(".dv-cam .nbstr li")].map((li: any) => li.textContent.replace(/\s+/g, " ").trim())
    expect(strings.some((s) => s.includes("précise") && s.includes("Notre propre harnais"))).toBe(true)
    // s2 is tied from s3 as well ("contredit"): that one comes in
    expect(strings.some((s) => s.includes("contredit") && s.includes("Contre : notre Sel vit dans Claude Code"))).toBe(true)
    expect(dv(w).querySelector(".dv-cam .nbstr .in")).not.toBeNull()
    expect(dv(w).querySelector(".dv-cam .nbstr .out")).not.toBeNull()
  })

  test("Esc closes it and the focus goes back to the note", () => {
    const w = page(), n = note(w, "s1")
    n.focus(); press(w, n, "Enter")
    expect(dv(w).classList.contains("on")).toBe(true)
    press(w, w.document.body, "Escape")
    expect(dv(w).classList.contains("on")).toBe(false)
    expect(w.document.activeElement).toBe(n)
  })

  test("a click outside the sticky, on the dim stage, closes it; a click on the sticky itself does not", () => {
    const w = page()
    note(w, "s1").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    dv(w).querySelector(".nbnote .sticky").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(dv(w).classList.contains("on")).toBe(true)
    dv(w).querySelector(".dv-stage").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(dv(w).classList.contains("on")).toBe(false)
  })

  test("a drag that moved the note opens nothing", () => {
    const w = page(), n = note(w, "s1"), cork = n.closest(".cork")
    const ptr = (type: string, x: number, y: number) => cork.dispatchEvent(Object.assign(new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), { pointerId: 1 }))
    n.dispatchEvent(Object.assign(new w.MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, button: 0 }), { pointerId: 1 }))
    ptr("pointermove", 80, 90)
    ptr("pointerup", 80, 90)
    n.dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(dv(w).classList.contains("on")).toBe(false)
  })

  test("an anchor still leads to its sticky's card; it does not open the viewer", () => {
    const w = page()
    const a = w.document.querySelector(".canchor")
    a.dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(dv(w).classList.contains("on")).toBe(false)
  })

  test("the viewer opens a note only from the corkboard: the diagram's own click is unchanged by the outside-click rule", () => {
    const src = readFileSync(join(import.meta.dir, "render/DiagramViewer.ts"), "utf8")
    expect(src.includes("data-zoom-outside")).toBe(true)
  })
})
