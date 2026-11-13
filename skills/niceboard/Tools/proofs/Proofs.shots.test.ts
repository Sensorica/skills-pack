// A screenshot is evidence a reader should see, not a link to follow: image evidence (png, jpg, jpeg, webp, gif; an
// http(s) link or a path relative to the gates file) shows as thumbnails on its gate card, captioned by its label,
// and opens in the shared zoom viewer the Dogfooding board uses.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Window } from "happy-dom"
import { buildProofs, type Gates } from "./Proofs.ts"

const dir = mkdtempSync(join(tmpdir(), "proofs-shots-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const SRC = "---\ntemplate: proofs\ngates: g.json\n---\n\n# Tonight\n"
const build = (g: Gates) => { writeFileSync(join(dir, "g.json"), JSON.stringify(g)); return buildProofs(SRC, { out: join(dir, "p.html"), source: "p.md", sourcePath: join(dir, "p.md"), drawer: false }) }
const G = (evidence: Gates["gates"][number]["evidence"]): Gates => ({ release: "tonight", measuredAt: "2026-11-09T21:40:00-05:00", gates: [{ id: "readme", title: "README", state: "pass", evidence }] })
const card = (h: string) => /<div class="gate" id="gate-readme"[\s\S]*?<\/textarea>\n<\/div>/.exec(h)![0]

describe("image evidence", () => {
  const html = build(G([
    { label: "PR acme/x#4", url: "https://github.com/acme/x/pull/4" },
    { label: "Overview at 1280", url: "evening-shots/overview.png" },
    { label: "Panel open", url: "https://example.org/shots/panel.webp?v=2", at: "2026-11-09T21:30:00-05:00", verdict: "pass" },
  ]))
  test("shows as a strip of thumbnails on its card, each opening in the zoom viewer, captioned by its label", () => {
    const c = card(html)
    const figs = [...c.matchAll(/<figure class="shot"><div class="fig" data-zoom data-zoom-html aria-label="zoom ([^"]+)"><img src="([^"]+)" alt="[^"]*" loading="lazy"><\/div><figcaption>([\s\S]*?)<\/figcaption><\/figure>/g)]
    expect(figs.map((m) => m[2])).toEqual(["evening-shots/overview.png", "https://example.org/shots/panel.webp?v=2"])
    expect(figs[0]![3]).toContain("Overview at 1280")
    expect(figs[1]![3]).toMatch(/Panel open[\s\S]*2026-11-09 21:30[\s\S]*pass/)
    expect(c).toMatch(/<div class="shots">/)
  })
  test("an image is not repeated as a link or in the trail; a link stays a link", () => {
    const c = card(html)
    expect(c).toContain('href="https://github.com/acme/x/pull/4"')
    expect(c).not.toMatch(/<a [^>]*href="evening-shots\/overview\.png"/)
    expect(c).not.toMatch(/<a [^>]*href="https:\/\/example\.org\/shots\/panel\.webp/)
  })
  test("the page carries the shared zoom viewer", () => {
    expect(html).toContain('id="dv"')
  })
  test("a relative path is accepted for an image only, and never climbs out with a scheme", () => {
    expect(() => build(G([{ label: "notes", url: "notes/readme.md" }]))).toThrow(/evidence must be an http\(s\) link, or a relative path to an image/)
    expect(() => build(G([{ label: "x", url: "javascript:alert(1)//.png" }]))).toThrow(/evidence must be an http\(s\) link, or a relative path to an image/)
  })
  test("a click on a thumbnail opens the viewer", () => {
    const w = new Window({ url: "http://localhost/p.html", width: 1300, height: 900 }) as any
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
    w.document.write(html)
    const BUILTINS = new Set(["Object", "Array", "JSON", "Math", "Date", "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Promise", "Symbol", "Map", "Set", "Function", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "Infinity", "NaN", "undefined", "Reflect", "Proxy", "Intl", "globalThis"])
    const scope = new Proxy(w, { has: (t, k) => typeof k === "string" && !BUILTINS.has(k) && k in t })
    for (const s of Array.from(w.document.querySelectorAll("script")) as any[]) new Function("window", "scope", "with (scope) {\n" + s.textContent + "\n}")(w, scope)
    w.document.querySelector("figure.shot .fig").dispatchEvent(new w.MouseEvent("click", { bubbles: true }))
    expect(w.document.getElementById("dv").classList.contains("on")).toBe(true)
    expect(w.document.querySelector("#dv img").getAttribute("src")).toBe("evening-shots/overview.png")
  })
})

describe("a relative image path is read from the gates file's folder", () => {
  const sub = mkdtempSync(join(tmpdir(), "proofs-sub-"))
  const SUBSRC = "---\ntemplate: proofs\ngates: gates/g.json\n---\n\n# Tonight\n"
  const buildSub = (g: Gates) => {
    require("node:fs").mkdirSync(join(sub, "gates"), { recursive: true })
    writeFileSync(join(sub, "gates", "g.json"), JSON.stringify(g))
    return buildProofs(SUBSRC, { out: join(sub, "p.html"), source: "p.md", sourcePath: join(sub, "p.md"), drawer: false })
  }
  test("with the gates file in a subfolder, the page points at the shot beside the gates file", () => {
    const h = buildSub(G([{ label: "Overview", url: "shots/x.png" }]))
    expect(h).toContain('<img src="gates/shots/x.png"')
  })
  test("a path that climbs out of the gates folder is refused", () => {
    expect(() => buildSub(G([{ label: "Out", url: "../x.png" }]))).toThrow(/escapes the gates file's folder/)
    expect(() => buildSub(G([{ label: "Out", url: "shots/../../x.png" }]))).toThrow(/escapes the gates file's folder/)
  })
})
