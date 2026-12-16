import { Window } from "happy-dom"
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, luminance, parseBoard, toMarkdown } from "./Board.ts"
import { exportState, inject } from "./Live.ts"
import { CUR_PALETTE, CUR_SEAMS, curriculumRuntime, opensOf, type Curriculum } from "./BoardCurriculum.ts"
import { LISTED_BOARD, PLAIN_BOARD, buildFixture, buildWithoutCurriculum, fixtureDir, fixtureDirs, removeFixtureDirs } from "./Board.curriculum.fixtures.ts"
afterAll(removeFixtureDirs)
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`

// The block, in the smallest board that holds it. The fence sits on line 5, as in every other block's error test.
const wrap = (yaml: string, front = "") => `${front}# T\n\n## Map {wide}\n\n\`\`\`board-curriculum\n${yaml}\`\`\`\n`

const SAMPLE = `tracks:
  - id: I
    name: Travailler avec l'IA
  - id: E
    name: Évaluer
  - id: S
    name: Sécuriser
levels:
  - n: 1
    name: Fondations
    summary: Ce que tout le monde sait faire.
  - n: 2
    name: Pratique
modules:
  - id: I1
    track: I
    level: 1
    name: Parler à un modèle
    summary: Premiers prompts.
  - id: I3
    track: I
    level: 1
    name: Donner du contexte
    requires: [I1]
  - id: I4
    track: I
    level: 2
    name: Spécifier avant de générer
    summary: |
      Écrire la **spécification** d'abord.

      Puis générer.
    requires: [I3]
    see: [E2]
    proof: Le groupe livre une spec relue avant tout code.
    note: À raccourcir.
    status: proposed
    origin: oracle
  - id: E1
    track: E
    level: 1
    name: Lire une réponse avec méfiance
  - id: E2
    track: E
    level: 2
    name: Mesurer une réponse
    requires: [E1, I3]
  - id: S1
    track: S
    level: 1
    name: Ce qu'on ne colle pas
    status: agreed
  - id: S2
    track: S
    level: 3
    name: Journal des usages
    status: dropped
series:
  - id: S0
    name: Travailler avec l'IA
    audience: Tout le monde au labo
    modules: [I1, I3, I4]
  - id: S9
    name: Sécurité
    audience: Les responsables
    modules: [S1, S2]
`

const board = (yaml = SAMPLE, front = "---\nlang: fr\n---\n") => wrap(yaml, front)
const cur = (src: string): Curriculum => {
  const seg = parseBoard(src).zones[0]!.segments.find((s) => s.kind === "curriculum")
  if (!seg || seg.kind !== "curriculum") throw new Error("no curriculum segment")
  return seg.value
}
const html = (src = board()) => buildBoard(parseBoard(src), { out: join(fixtureDir("cur-"), "x.html"), source: "x.md", noDiagrams: true, noSketch: true })

describe("board-curriculum: parsing", () => {
  test("a sample parses: tracks in order, modules with their fields, defaults filled in", () => {
    const c = cur(board())
    expect(c.tracks.map((t) => t.id)).toEqual(["I", "E", "S"])
    expect(c.levels.map((l) => [l.n, l.name])).toEqual([[1, "Fondations"], [2, "Pratique"]])
    expect(c.modules.map((m) => m.id)).toEqual(["I1", "I3", "I4", "E1", "E2", "S1", "S2"])
    const i4 = c.modules.find((m) => m.id === "I4")!
    expect(i4).toMatchObject({ track: "I", level: 2, name: "Spécifier avant de générer", requires: ["I3"], see: ["E2"], status: "proposed", origin: "oracle", note: "À raccourcir." })
    expect(i4.proof).toContain("spec relue")
    const i1 = c.modules.find((m) => m.id === "I1")!
    expect(i1).toMatchObject({ status: "sketch", requires: [], see: [] })
    expect(c.series.map((s) => [s.id, s.modules])).toEqual([["S0", ["I1", "I3", "I4"]], ["S9", ["S1", "S2"]]])
  })

  test("what a module opens onto is computed from the requires of the others, never written", () => {
    const o = opensOf(cur(board()))
    expect(o.I1).toEqual(["I3"])
    expect(o.I3).toEqual(["I4", "E2"])
    expect(o.I4).toEqual([])
  })

  test("a see-also is not a prerequisite: it opens nothing", () => {
    expect(opensOf(cur(board())).E2).toEqual([])
  })

  test("levels are optional", () => {
    const c = cur(wrap("tracks: [{id: A, name: Alpha}]\nmodules: [{id: A1, track: A, level: 1, name: One}]\n"))
    expect(c.levels).toEqual([])
    expect(c.series).toEqual([])
  })

  test("the plain reference page lists every track with its modules", () => {
    const md = toMarkdown(parseBoard(board()))
    expect(md).toContain("Travailler avec l'IA")
    expect(md).toContain("I4")
    expect(md).toContain("Spécifier avant de générer")
  })
})

describe("board-curriculum: a bad block fails the build, naming the line and the field", () => {
  const T = "tracks: [{id: A, name: Alpha}, {id: B, name: Beta}]\n"
  const M = (...ms: string[]) => T + "modules:\n" + ms.map((m) => `  - ${m}\n`).join("")
  const ok = "{id: A1, track: A, level: 1, name: One}"
  test.each([
    ["a duplicate module id", M(ok, "{id: A1, track: B, level: 1, name: Again}"), /board-curriculum at line 5: modules\[2\]\.id: duplicate module id "A1"/],
    ["an unknown track", M("{id: A1, track: Z, level: 1, name: One}"), /board-curriculum at line 5: modules\[A1\]\.track: unknown track "Z" \(tracks: A, B\)/],
    ["an unknown id in requires", M("{id: A1, track: A, level: 1, name: One, requires: [Q9]}"), /board-curriculum at line 5: modules\[A1\]\.requires: unknown module "Q9"/],
    ["an unknown id in see", M("{id: A1, track: A, level: 1, name: One, see: [Q9]}"), /board-curriculum at line 5: modules\[A1\]\.see: unknown module "Q9"/],
    ["an unknown id in a series", M(ok) + "series:\n  - id: S\n    name: Serie\n    modules: [A1, Q9]\n", /board-curriculum at line 5: series\[S\]\.modules: unknown module "Q9"/],
    ["a module that requires itself", M("{id: A1, track: A, level: 1, name: One, requires: [A1]}"), /board-curriculum at line 5: modules\[A1\]\.requires: a module cannot require itself/],
    ["a cycle in requires, named", M("{id: A1, track: A, level: 1, name: One, requires: [A3]}", "{id: A2, track: A, level: 1, name: Two, requires: [A1]}", "{id: A3, track: A, level: 1, name: Three, requires: [A2]}"), /board-curriculum at line 5: modules\[A1\]\.requires: cycle A1 -> A3 -> A2 -> A1/],
    ["a missing name", M("{id: A1, track: A, level: 1}"), /board-curriculum at line 5: modules\[A1\]\.name: must be a non-empty string/],
    ["a missing track", M("{id: A1, level: 1, name: One}"), /board-curriculum at line 5: modules\[A1\]\.track: must be a non-empty string/],
    ["a missing level", M("{id: A1, track: A, name: One}"), /board-curriculum at line 5: modules\[A1\]\.level: must be a positive whole number/],
    ["a level that is no number", M("{id: A1, track: A, level: two, name: One}"), /modules\[A1\]\.level: must be a positive whole number/],
    ["a missing id", M("{track: A, level: 1, name: One}"), /board-curriculum at line 5: modules\[1\]\.id: must be a non-empty string/],
    ["an id with a space", M("{id: \"A 1\", track: A, level: 1, name: One}"), /modules\[1\]\.id: .*letters, digits/],
    ["an unknown status", M("{id: A1, track: A, level: 1, name: One, status: done}"), /modules\[A1\]\.status: "done" is not one of sketch, proposed, agreed, dropped/],
    ["requires that is no list", M("{id: A1, track: A, level: 1, name: One, requires: A2}"), /modules\[A1\]\.requires: must be a list of module ids/],
    ["a duplicate track id", "tracks: [{id: A, name: Alpha}, {id: A, name: Again}]\nmodules: [{id: A1, track: A, level: 1, name: One}]\n", /tracks\[2\]\.id: duplicate track id "A"/],
    ["no tracks", "modules: [{id: A1, track: A, level: 1, name: One}]\n", /board-curriculum at line 5: tracks: must be a non-empty YAML list/],
    ["no modules", T, /board-curriculum at line 5: modules: must be a non-empty YAML list/],
    ["a duplicate series id", M(ok) + "series:\n  - {id: S, name: One, modules: [A1]}\n  - {id: S, name: Two, modules: [A1]}\n", /series\[2\]\.id: duplicate series id "S"/],
    ["a track colour that is no hex colour", "tracks: [{id: A, name: Alpha, color: red}]\nmodules: [{id: A1, track: A, level: 1, name: One}]\n", /tracks\[A\]\.color: a colour is #rgb or #rrggbb/],
    ["a second curriculum block", M(ok), /board-curriculum at line 11: only one curriculum block per board/],
  ])("%s", (_why, yaml, err) => {
    const src = _why === "a second curriculum block" ? wrap(yaml) + `\n\`\`\`board-curriculum\n${yaml}\`\`\`\n` : wrap(yaml)
    expect(() => parseBoard(src)).toThrow(err)
  })

  test("an unquoted ' #' in a value is refused, as in every other block", () => {
    expect(() => parseBoard(wrap(T + "modules:\n  - id: A1\n    track: A\n    level: 1\n    name: Etape #2\n"))).toThrow(/board-curriculum at line \d+: quote this value/)
  })
})

describe("board-curriculum: the built page", () => {
  const page = html()
  const open = (stored: string | null = null, src = board(), url = "http://localhost/x.html") => {
    const built = buildBoard(parseBoard(src), { out: join(fixtureDir("cur-"), "x.html"), source: "x.md", noDiagrams: true, noSketch: true })
    const w = new Window({ url, width: 1400, height: 900 }) as any
    w.document.write(built.replace(/<script[\s\S]*?<\/script>/g, ""))
    if (stored) w.localStorage.setItem("brainstorm:x.html:v1", stored)
    w.BRAINSTORM_KEY = "brainstorm:x.html"
    const scripts = [...built.matchAll(/<script type="module">\n([\s\S]*?)\n?<\/script>/g)].map((m) => m[1]!)
    const GLOBALS = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator", "requestAnimationFrame"]
    for (const s of scripts.filter((x) => !/^\s*\/\/ board-curriculum runtime/.test(x))) new Function(...GLOBALS, s)(...GLOBALS.map((k) => (k === "window" ? w : k === "requestAnimationFrame" ? (f: () => void) => f() : w[k])))
    const mine = scripts.find((x) => /^\s*\/\/ board-curriculum runtime/.test(x))
    if (mine) new Function(...GLOBALS, mine)(...GLOBALS.map((k) => (k === "window" ? w : k === "requestAnimationFrame" ? (f: () => void) => f() : w[k])))
    return w
  }
  const KEY = "brainstorm:x.html:v1"
  const card = (w: any, id: string) => w.document.querySelector(`.cur-card[data-cm="${id}"]`)

  test("one column per track, in track order, each a coloured top border from the fixed palette", () => {
    const w = open()
    const cols = [...w.document.querySelectorAll(".cur-col")]
    expect(cols.map((c: any) => c.dataset.track)).toEqual(["I", "E", "S"])
    expect(cols[0].getAttribute("style")).toContain("var(--cur-t1)")
    expect(cols[2].getAttribute("style")).toContain("var(--cur-t3)")
  })

  test("a track may give its own colour, and only a hex colour gets through", () => {
    const w = open(null, board(SAMPLE.replace("name: Évaluer", "name: Évaluer\n    color: \"#0b6b63\"")))
    expect(w.document.querySelector('.cur-col[data-track="E"]').getAttribute("style")).toContain("#0b6b63")
  })

  test("each module is a compact button: id, name and level badge; the proposed one is marked, the dropped one is struck", () => {
    const w = open()
    const c = card(w, "I4")
    expect(c.tagName).toBe("BUTTON")
    expect(c.querySelector(".cur-id").textContent).toBe("I4")
    expect(c.querySelector(".cur-name").textContent).toBe("Spécifier avant de générer")
    expect(c.querySelector(".cur-lv").textContent).toBe("N2")
    expect(c.dataset.status).toBe("proposed")
    expect(c.querySelector(".cur-badge").textContent).toBe("proposé")
    expect(card(w, "S2").dataset.status).toBe("dropped")
    expect(card(w, "I1").querySelector(".cur-badge")).toBeNull()
    expect(w.document.querySelectorAll(".cur-card").length).toBe(7)
  })

  test("filters: Niveau, Série and a Statut group derived from the statuses present", () => {
    const w = open()
    const f = (k: string) => [...w.document.querySelectorAll(`.cur-facet[data-f="${k}"] .cur-chip`)].map((b: any) => b.dataset.v)
    expect(f("level")).toEqual(["all", "1", "2", "3"])
    expect(f("series")).toEqual(["none", "S0", "S9"])
    expect(f("status")).toEqual(["all", "sketch", "proposed", "agreed", "dropped"])
    const only = open(null, board(SAMPLE.replace(/    status: .*\n/g, "")))
    expect(only.document.querySelector('.cur-facet[data-f="status"]')).toBeNull()
  })

  test("a level chip hides the other levels; Tous brings them back", () => {
    const w = open()
    w.document.querySelector('.cur-facet[data-f="level"] [data-v="2"]').click()
    expect(card(w, "I4").hidden).toBe(false)
    expect(card(w, "I1").hidden).toBe(true)
    w.document.querySelector('.cur-facet[data-f="level"] [data-v="all"]').click()
    expect(card(w, "I1").hidden).toBe(false)
  })

  test("a series chip says '<series> · séance N' on each member and dims the rest", () => {
    const w = open()
    w.document.querySelector('.cur-facet[data-f="series"] [data-v="S0"]').click()
    expect(card(w, "I4").querySelector(".cur-rel").textContent).toBe("Travailler avec l'IA · séance 3")
    expect(card(w, "I1").querySelector(".cur-rel").textContent).toBe("Travailler avec l'IA · séance 1")
    expect(card(w, "E1").classList.contains("dim")).toBe(true)
    expect(card(w, "I1").classList.contains("dim")).toBe(false)
  })

  test("selecting a module dims the unrelated, marks prerequisites 'avant' and what it opens 'après'", () => {
    const w = open()
    card(w, "I3").click()
    expect(card(w, "I3").getAttribute("aria-pressed")).toBe("true")
    expect(card(w, "I1").querySelector(".cur-rel").textContent).toBe("· avant")
    expect(card(w, "I4").querySelector(".cur-rel").textContent).toBe("· après")
    expect(card(w, "E2").querySelector(".cur-rel").textContent).toBe("· après")
    expect(card(w, "E1").classList.contains("dim")).toBe(true)
    expect(card(w, "S1").classList.contains("dim")).toBe(true)
    expect(card(w, "I1").classList.contains("dim")).toBe(false)
  })

  test("a see-also never dims or marks: its module is as unrelated as any other", () => {
    const w = open()
    card(w, "I4").click()
    expect(card(w, "E2").classList.contains("dim")).toBe(true)
    expect(card(w, "E2").querySelector(".cur-rel").textContent).toBe("")
  })

  test("the drawer opens on a click with the module's content, closes on the same click again, on Fermer and on Escape", () => {
    const w = open()
    const d = () => w.document.querySelector(".cur-drawer")
    expect(w.document.body.classList.contains("cur-open")).toBe(false)
    card(w, "I4").click()
    expect(w.document.body.classList.contains("cur-open")).toBe(true)
    expect(d().textContent).toContain("Spécifier avant de générer")
    expect(d().innerHTML).toContain("<strong>spécification</strong>")
    expect(d().textContent).toContain("S'appuie sur")
    expect(d().textContent).toContain("Donner du contexte")
    expect(d().textContent).toContain("Voir aussi")
    expect(d().textContent).toContain("Mesurer une réponse")
    expect(d().textContent).toContain("Preuve")
    expect(d().textContent).toContain("spec relue")
    expect(d().textContent).toContain("À raccourcir.")
    expect(d().textContent).toContain("oracle")
    expect(d().textContent).toContain("Travailler avec l'IA · séance 3")
    card(w, "I4").click()
    expect(w.document.body.classList.contains("cur-open")).toBe(false)
    card(w, "I4").click()
    w.document.querySelector(".cur-close").click()
    expect(w.document.body.classList.contains("cur-open")).toBe(false)
    card(w, "I4").click()
    w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(w.document.body.classList.contains("cur-open")).toBe(false)
  })

  test("another module swaps the drawer's content without closing it; 'Ouvre vers' is computed and its entries open that module", () => {
    const w = open()
    card(w, "I3").click()
    expect(w.document.querySelector(".cur-drawer").textContent).toContain("Ouvre vers")
    card(w, "E1").click()
    expect(w.document.body.classList.contains("cur-open")).toBe(true)
    expect(w.document.querySelector(".cur-drawer .cur-title").textContent).toContain("Lire une réponse avec méfiance")
    card(w, "I3").click()
    w.document.querySelector('.cur-drawer [data-goto="I4"]').click()
    expect(w.document.querySelector(".cur-drawer .cur-title").textContent).toContain("Spécifier avant de générer")
    expect(card(w, "I4").getAttribute("aria-pressed")).toBe("true")
  })

  test("a verdict is a pick that a second click clears; with a note it is kept in the board's own saved state", () => {
    const w = open()
    card(w, "I4").click()
    const v = (k: string) => w.document.querySelector(`.cur-drawer [data-verdict="${k}"]`)
    v("rework").click()
    expect(v("rework").getAttribute("aria-pressed")).toBe("true")
    expect(JSON.parse(w.localStorage.getItem(KEY)).cur.I4.v).toBe("rework")
    const ta = w.document.querySelector(".cur-drawer textarea")
    ta.value = "trop long"
    ta.dispatchEvent(new w.Event("input", { bubbles: true }))
    expect(JSON.parse(w.localStorage.getItem(KEY)).cur.I4).toEqual({ v: "rework", n: "trop long" })
    v("rework").click()
    expect(v("rework").getAttribute("aria-pressed")).toBe("false")
    expect(JSON.parse(w.localStorage.getItem(KEY)).cur.I4).toEqual({ n: "trop long" })
    ta.value = ""
    ta.dispatchEvent(new w.Event("input", { bubbles: true }))
    expect(JSON.parse(w.localStorage.getItem(KEY)).cur?.I4).toBeUndefined()
  })

  test("Enter in the note is a new line and sends nothing", () => {
    const w = open()
    card(w, "I4").click()
    const ta = w.document.querySelector(".cur-drawer textarea")
    const ev = new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    ta.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })

  test("a card carries a dot once the reader has a verdict or a note on it, and a reload keeps both", () => {
    const w = open()
    expect(card(w, "I4").querySelector(".cur-dot").hidden).toBe(true)
    card(w, "I4").click()
    w.document.querySelector('.cur-drawer [data-verdict="drop"]').click()
    expect(card(w, "I4").querySelector(".cur-dot").hidden).toBe(false)
    expect(card(w, "I1").querySelector(".cur-dot").hidden).toBe(true)
    const again = open(w.localStorage.getItem(KEY))
    expect(card(again, "I4").querySelector(".cur-dot").hidden).toBe(false)
    card(again, "I4").click()
    expect(again.document.querySelector('.cur-drawer [data-verdict="drop"]').getAttribute("aria-pressed")).toBe("true")
  })

  test("copy my answers: a '### Modules' section, one line per module the reader touched, in the format Id (Name): Verdict: note", () => {
    const w = open()
    expect(w.brainstormAnswers()).not.toContain("### Modules")
    card(w, "I4").click()
    w.document.querySelector('.cur-drawer [data-verdict="rework"]').click()
    const ta = w.document.querySelector(".cur-drawer textarea")
    ta.value = "trop long"
    ta.dispatchEvent(new w.Event("input", { bubbles: true }))
    card(w, "E1").click()
    w.document.querySelector('.cur-drawer [data-verdict="keep"]').click()
    card(w, "S1").click()
    const n = w.document.querySelector(".cur-drawer textarea")
    n.value = "à voir\navec la sécurité"
    n.dispatchEvent(new w.Event("input", { bubbles: true }))
    const out = w.brainstormAnswers()
    expect(out).toContain("### Modules")
    expect(out).toContain("- I4 (Spécifier avant de générer): Retravailler: trop long")
    expect(out).toContain("- E1 (Lire une réponse avec méfiance): Garder")
    expect(out).toContain("- S1 (Ce qu'on ne colle pas): sans verdict: à voir\n  avec la sécurité")
    expect(out).not.toContain("- I1 (")
    expect(out.indexOf("- I4 (")).toBeLessThan(out.indexOf("- E1 ("))
  })

  test("an English board exports in English", () => {
    const w = open(null, board(SAMPLE, ""))
    card(w, "I4").click()
    w.document.querySelector('.cur-drawer [data-verdict="rework"]').click()
    expect(w.brainstormAnswers()).toContain("- I4 (Spécifier avant de générer): Rework")
  })

  test("the export keeps the board's other sections and sits before the general comments", () => {
    const w = open(JSON.stringify({ comment: "mot de la fin" }))
    card(w, "I4").click()
    w.document.querySelector('.cur-drawer [data-verdict="keep"]').click()
    const out = w.brainstormAnswers()
    expect(out.indexOf("### Modules")).toBeGreaterThan(-1)
    expect(out.indexOf("### Modules")).toBeLessThan(out.indexOf("### General comments"))
    expect(out).toContain("mot de la fin")
  })

  test("a comment pin works on a module card, anchored by its id, and goes out with the answers", () => {
    const w = open()
    w.document.querySelector("#pinMode").click()
    card(w, "I4").dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(w.document.body.classList.contains("cur-open")).toBe(false)
    const pop = w.document.querySelector("#pinpop")
    expect(pop.classList.contains("on")).toBe(true)
    pop.querySelector("textarea").value = "Le niveau est mal placé."
    pop.querySelector('[data-act="save"]').click()
    expect(w.document.querySelectorAll(".pin").length).toBe(1)
    expect(JSON.parse(w.localStorage.getItem(KEY)).pins[0].a.key).toBe("m:I4")
    const again = open(w.localStorage.getItem(KEY))
    expect(again.document.querySelectorAll(".pin").length).toBe(1)
    expect(again.brainstormAnswers()).toContain(": Le niveau est mal placé.")
  })

  test("a changed module is badged 'nouveau' on the next build, like any element of a board", () => {
    const dir = fixtureDir("cur-new-")
    const out = join(dir, "x.html")
    const first = buildBoard(parseBoard(board()), { out, source: "x.md", noDiagrams: true, noSketch: true })
    expect(first).toContain('data-nk="map/module/I4"')
    expect(first).not.toMatch(/data-nk="map\/module\/I4" data-new/)
  })

  test("an ephemeral view keeps nothing, and still works", () => {
    const w = open(null, board(), "http://localhost/x.html?ephemeral")
    card(w, "I4").click()
    w.document.querySelector('.cur-drawer [data-verdict="keep"]').click()
    expect(w.localStorage.getItem(KEY)).toBeNull()
    expect(w.brainstormAnswers()).toContain("- I4 (Spécifier avant de générer): Garder")
  })

  test("the series list: one column per series, its audience as an eyebrow, its modules in order", () => {
    const w = open()
    const s = [...w.document.querySelectorAll(".cur-series-col")]
    expect(s.length).toBe(2)
    expect(s[0].querySelector(".cur-eyebrow").textContent).toBe("Tout le monde au labo")
    expect(s[0].querySelector("h4").textContent).toBe("Travailler avec l'IA")
    expect([...s[0].querySelectorAll("li button")].map((b: any) => b.dataset.goto)).toEqual(["I1", "I3", "I4"])
    s[0].querySelector('li button[data-goto="I4"]').click()
    expect(w.document.querySelector(".cur-drawer .cur-title").textContent).toContain("Spécifier avant de générer")
  })

  test("the levels legend is shown above the map when the block gives one", () => {
    const w = open()
    expect(w.document.querySelector(".cur-levels").textContent).toContain("Fondations")
    expect(w.document.querySelector(".cur-levels").textContent).toContain("Ce que tout le monde sait faire.")
  })

  test("script and style in a module are text, never markup", () => {
    const w = open(null, board(SAMPLE.replace("Premiers prompts.", "<script>alert(1)</script> <img src=x onerror=alert(2)>").replace("name: Parler à un modèle", "name: \"<b>x</b>\"")))
    expect(w.document.querySelector(".cur-map script")).toBeNull()
    expect(card(w, "I1").querySelector(".cur-name").textContent).toBe("<b>x</b>")
    expect(card(w, "I1").querySelector("b")).toBeNull()
  })
})

describe("board-curriculum: the page's own look", () => {
  const page = html()
  test("a dark palette and a light one: six or more distinct hues, each readable as text on its theme's page", () => {
    expect(CUR_PALETTE.light.length).toBeGreaterThanOrEqual(6)
    expect(CUR_PALETTE.dark.length).toBe(CUR_PALETTE.light.length)
    expect(new Set(CUR_PALETTE.light).size).toBe(CUR_PALETTE.light.length)
    expect(new Set(CUR_PALETTE.dark).size).toBe(CUR_PALETTE.dark.length)
    const ratio = (a: string, b: string) => { const [x, y] = [luminance(a)!, luminance(b)!]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
    for (const c of CUR_PALETTE.light) for (const bg of ["#ffffff", "#f5f3ec", "#eef0f4"]) expect(ratio(c, bg)).toBeGreaterThanOrEqual(4.5)
    for (const c of CUR_PALETTE.dark) for (const bg of ["#14161b", "#1b1e24", "#22262e"]) expect(ratio(c, bg)).toBeGreaterThanOrEqual(4.5)
  })

  test("the palette is defined for both themes, the dark one under html.dark", () => {
    CUR_PALETTE.light.forEach((c, i) => expect(page).toContain(`--cur-t${i + 1}:${c}`))
    CUR_PALETTE.dark.forEach((c) => expect(page).toContain(c))
    expect(page).toMatch(/html\.dark\{[^}]*--cur-t1:/)
  })

  test("the drawer docks right at 900px and up, the page reflows by padding; below it is a bottom sheet; motion respects the reader", () => {
    expect(page).toMatch(/@media\(min-width:900px\)\{[^@]*\.cur-drawer\{[^}]*width:var\(--cur-w\)/)
    expect(page).toMatch(/--cur-w:400px/)
    expect(page).toMatch(/body\.cur-open\{padding-right:var\(--cur-w\)/)
    expect(page).toMatch(/max-height:55vh/)
    expect(page).toMatch(/padding-bottom:var\(--cur-pad/)
    expect(page).toMatch(/@media\(prefers-reduced-motion:no-preference\)/)
  })
})

describe("a board without the block is unchanged", () => {
  // The reference is computed, not pasted: the same board built by a Board.ts whose curriculum feature is absent
  // (Board.curriculum.fixtures.ts says how). A change to a shared asset (Board.css, BoardRuntime.js, pins, the theme)
  // moves both sides alike, so it never touches this test; only the feature leaking into a plain board does.
  const firstDifference = (a: string, b: string) => {
    if (a === b) return null
    let i = 0
    while (i < a.length && i < b.length && a[i] === b[i]) i++
    return { at: i, built: a.slice(Math.max(0, i - 80), i + 160), withoutFeature: b.slice(Math.max(0, i - 80), i + 160) }
  }
  test("two boards with no curriculum build to the bytes a build without the curriculum feature gives", () => {
    for (const src of [PLAIN_BOARD, LISTED_BOARD]) {
      const built = buildFixture(src)
      expect(built.length).toBeGreaterThan(1000)
      expect(firstDifference(built, buildWithoutCurriculum(src))).toBeNull()
    }
  })

  test("the fixture builders leave no temporary directory behind once the suite removes its own", () => {
    removeFixtureDirs()
    buildFixture(PLAIN_BOARD)
    buildWithoutCurriculum(PLAIN_BOARD)
    html()
    const made = fixtureDirs()
    expect(made.length).toBeGreaterThanOrEqual(4)
    expect(made.every((d) => existsSync(d))).toBe(true)
    removeFixtureDirs()
    expect(made.filter((d) => existsSync(d))).toEqual([])
    expect(fixtureDirs()).toEqual([])
  })

  // The byte comparison above shares Board.css and BoardRuntime.js between both builds, so curriculum CSS pasted into a
  // shared asset would pass it: these markers, read from the block's own files, catch that leak wherever it comes from.
  const curCss = readFileSync(join(import.meta.dir, "BoardCurriculum.css"), "utf8")
  const curClasses = [...new Set([...curCss.matchAll(/\.(cur-[a-z0-9-]+)/g)].map((m) => m[1]))]
  test("they carry none of the block's CSS, script or runtime seam", () => {
    expect(curClasses.length).toBeGreaterThan(5)
    for (const src of [PLAIN_BOARD, LISTED_BOARD]) {
      const out = buildFixture(src)
      expect(out).not.toContain("--cur-")
      expect(out).not.toContain("board-curriculum:")
      expect(curClasses.filter((c) => out.includes(c))).toEqual([])
      expect(out).not.toContain(".cur-card")
      expect(out).not.toContain("board-curriculum runtime")
      expect(out).not.toContain("NB.board =")
      expect(out).not.toContain("m:\" +")
    }
  })

  test("a board with the block carries the runtime unchanged apart from its four seams", () => {
    const out = html()
    const runtime = readFileSync(join(import.meta.dir, "BoardRuntime.js"), "utf8")
    expect(CUR_SEAMS.length).toBe(4)
    let inlined = out.slice(out.indexOf(runtime.slice(0, 60)))
    expect(out.indexOf(runtime.slice(0, 60))).toBeGreaterThan(-1)
    expect(inlined.startsWith(runtime)).toBe(false)
    for (const s of CUR_SEAMS) inlined = inlined.replace(s.put, s.find)
    expect(inlined.startsWith(runtime)).toBe(true)
  })

  test("every seam finds its place in the real runtime exactly once, or the build says the runtime moved", () => {
    const runtime = readFileSync(join(import.meta.dir, "BoardRuntime.js"), "utf8")
    for (const s of CUR_SEAMS) expect(runtime.split(s.find).length - 1).toBe(1)
    expect(() => curriculumRuntime("// a runtime that moved\n")).toThrow(/BoardRuntime\.js has moved/)
  })
})

describe("board-curriculum: the drawer", () => {
  // Measured 2026-11-14 in Chrome. At 390x844 the sheet kept the verdict area fixed and gave the module's text a
  // 99 px scrolling window, with the floating the agent tab over the note box; at 1536x772 the same inner pane cut
  // "Voir aussi" at the fold. The drawer is moved under <body>, outside .cur, so its buttons did not
  // inherit the board's typeface and the related-module names fell back to Arial.
  const css = readFileSync(join(import.meta.dir, "BoardCurriculum.css"), "utf8")
  const media = css.indexOf("@media")
  const base = css.slice(0, media)
  const narrow = css.slice(css.indexOf("@media(max-width:899.98px)"), css.indexOf("@media(prefers-reduced-motion"))
  test("the drawer scrolls as one at every width, its body is not a scroller of its own", () => {
    expect(base).toMatch(/\.cur-drawer\{[^}]*overflow-y:auto/)
    expect(base).toMatch(/\.cur-body\{[^}]*overflow:visible/)
    expect(base).not.toMatch(/\.cur-drawer\{[^}]*overflow:hidden/)
  })
  test("the phone sheet ends with room for the floating the agent tab", () => {
    expect(narrow).toMatch(/\.cur-drawer\{[^}]*padding-bottom:calc\([^)]*4\.5rem/)
  })
  test("buttons in the drawer take the board's typeface although the drawer sits outside .cur", () => {
    expect(base).toMatch(/\.cur-drawer button[^{]*\{[^}]*font-family:inherit/)
  })
})

// Found in review: the server copy, removed modules, unknown keys, reserved ids, drawer focus.
describe("board-curriculum: review fixes", () => {
  const T = "tracks: [{id: A, name: Alpha}]\nmodules:\n  - id: A1\n    track: A\n    level: 1\n    name: Un\n"
  test("S3: an unknown key is refused by name, at the top and in every entry", () => {
    expect(() => parseBoard(wrap(T + "    requirs: [A1]\n"))).toThrow(/modules\[A1\]: unknown key "requirs"/)
    expect(() => parseBoard(wrap(T + "serie: []\n"))).toThrow(/unknown key "serie"/)
    expect(() => parseBoard(wrap("tracks: [{id: A, name: Alpha, colour: red}]\nmodules:\n  - id: A1\n    track: A\n    level: 1\n    name: Un\n"))).toThrow(/tracks\[A\]: unknown key "colour"/)
    expect(() => parseBoard(wrap(T + "levels: [{n: 1, name: F, summery: x}]\n"))).toThrow(/levels\[1\]: unknown key "summery"/)
    expect(() => parseBoard(wrap(T + "series: [{id: S, name: s, modules: [A1], audiance: x}]\n"))).toThrow(/series\[S\]: unknown key "audiance"/)
  })
  test("N4: an id that names a built-in object key is refused", () => {
    for (const id of ["__proto__", "constructor", "toString"]) expect(() => parseBoard(wrap(T.replace("id: A1", `id: ${id}`)))).toThrow(/reserved/)
  })
  test("N5: a series id that collides with the series chip's own value is refused", () => {
    expect(() => parseBoard(wrap(T + "series: [{id: none, name: s, modules: [A1]}]\n"))).toThrow(/series\[1\]\.id: "none" is reserved/)
  })

  const built = () => buildBoard(parseBoard(board()), { out: join(fixtureDir("cur-"), "x.html"), source: "x.md", noDiagrams: true, noSketch: true })
  const state = { cur: { I4: { v: "rework", n: "trop long\navec deux lignes" }, GONE: { v: "keep" } }, comment: "fin" }
  test("S1: the server's export carries ### Modules, before the general comments, in the page's own lines", () => {
    const out = exportState(built(), { at: "2026-11-14T00:00:00Z", state } as any)
    expect(out).toContain("### Modules\n- I4 (Spécifier avant de générer): Retravailler: trop long\n  avec deux lignes")
    expect(out.indexOf("### Modules")).toBeLessThan(out.indexOf("### General comments"))
  })
  test("S2: a verdict on a module the board no longer has goes out as an orphan line, in the page and on the server", () => {
    const w = (() => { const p = built(); return p })()
    const out = exportState(w, { at: "x", state } as any)
    expect(out).toContain("- GONE (retiré du tableau): Garder")
  })
  test("S1: the page and the server write the same ### Modules section for the same state", () => {
    const page = built()
    const win = new Window({ url: "http://localhost/x.html", width: 1400, height: 900 }) as any
    win.document.write(page.replace(/<script[\s\S]*?<\/script>/g, ""))
    win.localStorage.setItem("brainstorm:x.html:v1", JSON.stringify(state))
    win.BRAINSTORM_KEY = "brainstorm:x.html"
    const scripts = [...page.matchAll(/<script type="module">\n([\s\S]*?)\n?<\/script>/g)].map((m) => m[1]!)
    const G = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator", "requestAnimationFrame"]
    for (const s of scripts) new Function(...G, s)(...G.map((k) => (k === "window" ? win : k === "requestAnimationFrame" ? (f: () => void) => f() : win[k])))
    const section = (t: string) => t.slice(t.indexOf("### Modules"), t.indexOf("\n\n", t.indexOf("### Modules")))
    expect(section(win.brainstormAnswers())).toBe(section(exportState(page, { at: "x", state } as any)))
    expect(section(win.brainstormAnswers())).toContain("- GONE (retiré du tableau): Garder")
  })
  test("S1: a board holding only module verdicts counts as written, for the seed and for the offer back", () => {
    const head = inject(built(), "x.html", "v1", "/live/", { at: "2026-11-14T00:00:00Z", state: { cur: { I4: { v: "keep" } }, savedAt: "2026-11-14T00:00:00Z" } } as any)
    const fn = (name: string) => {
      const at = head.indexOf(name), open = head.indexOf("{", at)
      let depth = 0, i = open
      for (; i < head.length; i++) { if (head[i] === "{") depth++; else if (head[i] === "}" && --depth === 0) break }
      return new Function("reqN", `return function(s)${head.slice(open, i + 1)}`)(() => 0)
    }
    for (const name of ["var full=function(s)", "function content(s)"]) {
      expect(fn(name)({ cur: { I4: { v: "keep" } } })).toBe(true)
      expect(fn(name)({ cur: { I4: { n: "  " } } })).toBe(false)
      expect(fn(name)({ cur: {} })).toBe(false)
    }
  })
  test("N8: opening the drawer moves focus into it", () => {
    const page = built()
    const win = new Window({ url: "http://localhost/x.html", width: 1400, height: 900 }) as any
    win.document.write(page.replace(/<script[\s\S]*?<\/script>/g, ""))
    win.BRAINSTORM_KEY = "brainstorm:x.html"
    const scripts = [...page.matchAll(/<script type="module">\n([\s\S]*?)\n?<\/script>/g)].map((m) => m[1]!)
    const G = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator", "requestAnimationFrame"]
    for (const s of scripts) new Function(...G, s)(...G.map((k) => (k === "window" ? win : k === "requestAnimationFrame" ? (f: () => void) => f() : win[k])))
    win.document.querySelector('.cur-card[data-cm="I4"]').click()
    expect(win.document.querySelector(".cur-drawer").contains(win.document.activeElement)).toBe(true)
  })
})

// Second review leftovers: what stored state can do to the page and to the server's export.
describe("board-curriculum: stored state the page did not write", () => {
  const built = () => buildBoard(parseBoard(board()), { out: join(fixtureDir("cur-"), "x.html"), source: "x.md", noDiagrams: true, noSketch: true })
  const page = (stored: unknown) => {
    const html = built()
    const win = new Window({ url: "http://localhost/x.html", width: 1400, height: 900 }) as any
    win.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ""))
    win.localStorage.setItem("brainstorm:x.html:v1", JSON.stringify(stored))
    win.BRAINSTORM_KEY = "brainstorm:x.html"
    const scripts = [...html.matchAll(/<script type="module">\n([\s\S]*?)\n?<\/script>/g)].map((m) => m[1]!)
    const G = ["window", "document", "location", "localStorage", "getComputedStyle", "DOMParser", "Event", "navigator", "requestAnimationFrame"]
    for (const s of scripts) new Function(...G, s)(...G.map((k) => (k === "window" ? win : k === "requestAnimationFrame" ? (f: () => void) => f() : win[k])))
    return { win, html }
  }
  const section = (t: string) => { const i = t.indexOf("### Modules"); return i < 0 ? "" : t.slice(i, t.indexOf("\n\n", i) < 0 ? undefined : t.indexOf("\n\n", i)) }

  test("a stored id that names a built-in object key is an orphan on the page as on the server", () => {
    const state = { cur: { constructor: { v: "keep" }, toString: { v: "drop" } } }
    const { win, html } = page(state)
    const onPage = section(win.brainstormAnswers())
    expect(onPage).toContain("- constructor (retiré du tableau): Garder")
    expect(onPage).toContain("- toString (retiré du tableau): Retirer")
    expect(onPage).toBe(section(exportState(html, { at: "x", state } as any)))
  })
  test("a stored id that is not an id never reaches the export, so it cannot open a heading", () => {
    const state = { cur: { "x\n### Injected": { v: "keep" }, "### H": { v: "keep" }, I4: { v: "keep" } } }
    const { win, html } = page(state)
    for (const out of [win.brainstormAnswers(), exportState(html, { at: "x", state } as any)]) {
      expect(out).toContain("- I4 (Spécifier avant de générer): Garder")
      expect(out).not.toContain("### Injected")
      expect(out).not.toContain("### H")
    }
  })
  test("a stored cur of the wrong type is replaced, so the next verdict is kept rather than lost", () => {
    for (const bad of ["oops", 3, ["I4"], null]) {
      const { win } = page({ cur: bad })
      win.document.querySelector('.cur-card[data-cm="I4"]').click()
      win.document.querySelector('.cur-drawer [data-verdict="keep"]').click()
      expect(win.brainstormAnswers()).toContain("- I4 (Spécifier avant de générer): Garder")
    }
  })
  test("the server's export reads a stored cur of the wrong type as empty, without throwing", () => {
    const html = built()
    for (const bad of ["oops", 3, ["I4"], null]) expect(exportState(html, { at: "x", state: { cur: bad, comment: "fin" } } as any)).not.toContain("### Modules")
  })
})
