// The search's colours hold their contrast on every project theme: the user, 2026-11-20 22:05 asked for a themed, contrast-checked drawer.
// A match keeps the theme's ink and tints the accent into the panel, so the text contrast is the ink's over a tint, never an ink picked
// against the accent (the page's own background as ink fell to 2.8:1 on the demo dark theme before this was written down).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { hex, mix, palettes, ratio } from "./contrast.ts"

const CSS = readFileSync(join(import.meta.dir, "chatsearch.css"), "utf8")
const rule = (sel: string) => new RegExp(sel.replace(/[.#]/g, "\\$&") + "\\{([^}]*)\\}").exec(CSS)?.[1] ?? ""
const tint = (r: string) => Number(/color-mix\(in srgb,var\(--accent,#[0-9a-f]+\) (\d+)%,var\(--panel/.exec(r)?.[1])
const AA = 4.5

describe("the search's colours on every theme", () => {
  const P = palettes(["panel", "ink", "accent"])
  test("the themes are read: at least one palette per theme file", () => {
    expect(new Set(P.map((p) => p.theme)).size).toBeGreaterThanOrEqual(8)
  })
  test("a match, and the current one, are ink text over an accent tint of the panel, at AA on every palette and on the fallback tokens", () => {
    for (const sel of ["#liveMsgs mark.nbs-hit", "#liveMsgs mark.nbs-cur"]) {
      const r = rule(sel), pct = tint(r)
      expect(pct).toBeGreaterThan(0)
      expect(r).toContain("color:var(--ink,")
      const fallback = { panel: hex("#1b1b1b")!, ink: hex("#eee")!, accent: hex("#c9a227")! }
      expect(ratio(fallback.ink, mix(fallback.accent, pct, fallback.panel))).toBeGreaterThanOrEqual(AA)
      for (const p of P) {
        const bg = mix(p.tokens.accent!, pct, p.tokens.panel!)
        expect({ at: `${p.theme}#${p.block} ${sel}`, ratio: Math.round(ratio(p.tokens.ink!, bg) * 100) / 100 >= AA }).toEqual({ at: `${p.theme}#${p.block} ${sel}`, ratio: true })
      }
    }
  })
  test("the current match is distinguishable from the others without colour: an outline", () => {
    expect(rule("#liveMsgs mark.nbs-cur")).toContain("outline:2px solid")
    expect(tint(rule("#liveMsgs mark.nbs-cur"))).toBeGreaterThan(tint(rule("#liveMsgs mark.nbs-hit")))
  })
  test("the count and the field read at AA: the count in the ink, the field's ink on the page background", () => {
    expect(rule("#liveFindN")).toContain("color:var(--ink")
    const Q = palettes(["bg", "ink"])
    for (const p of Q) expect({ at: `${p.theme}#${p.block}`, ok: ratio(p.tokens.ink!, p.tokens.bg!) >= AA }).toEqual({ at: `${p.theme}#${p.block}`, ok: true })
  })
})
