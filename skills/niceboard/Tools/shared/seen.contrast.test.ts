// The unseen markers hold their contrast on every project theme. The pill, the divider
// and the jump control keep the theme's ink: over the panel, or over a tint of the accent in the panel. The accent alone only draws
// lines (the stripe, the divider rules, the borders), which carry no text.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { hex, mix, palettes, ratio } from "./contrast.ts"

const CSS = readFileSync(join(import.meta.dir, "seen.css"), "utf8")
const rule = (sel: string) => new RegExp(sel.replace(/[.#[\]]/g, "\\$&") + "\\{([^}]*)\\}").exec(CSS)?.[1] ?? ""
const tint = (r: string) => Number(/color-mix\(in srgb,var\(--accent,#[0-9a-f]+\) (\d+)%,var\(--panel/.exec(r)?.[1])
const AA = 4.5
const P = palettes(["panel", "ink", "accent"])

describe("the unseen markers on every theme", () => {
  test("the pill and the jump control are ink over an accent tint of the panel, at AA on every palette and on the fallback tokens", () => {
    for (const sel of ["#liveMsgs .m .nw", "#liveJump"]) {
      const r = rule(sel), pct = tint(r)
      expect(pct).toBeGreaterThan(0)
      expect(r).toContain("color:var(--ink,")
      expect(ratio(hex("#eee")!, mix(hex("#c9a227")!, pct, hex("#1b1b1b")!))).toBeGreaterThanOrEqual(AA)
      for (const p of P) expect({ at: `${p.theme}#${p.block} ${sel}`, ok: ratio(p.tokens.ink!, mix(p.tokens.accent!, pct, p.tokens.panel!)) >= AA }).toEqual({ at: `${p.theme}#${p.block} ${sel}`, ok: true })
    }
  })
  test("the divider's words are the ink on the panel, at AA on every palette", () => {
    expect(rule("#liveMsgs .newdiv")).toContain("color:var(--ink,")
    for (const p of P) expect({ at: `${p.theme}#${p.block}`, ok: ratio(p.tokens.ink!, p.tokens.panel!) >= AA }).toEqual({ at: `${p.theme}#${p.block}`, ok: true })
  })
  test("a new message is told by more than colour: a stripe, a worded pill and a worded divider", () => {
    expect(rule("#liveMsgs .m.unseen")).toContain("box-shadow:inset 3px 0 0")
    expect(CSS).toContain(".nw{")
    expect(CSS).toContain(".newdiv{")
  })
})

describe("the mark-all-read control", () => {
  test("it is ink on the panel with an accent border, at AA on every palette, and its focus ring is drawn", () => {
    const r = rule("#liveReadAll")
    expect(r).toContain("color:var(--ink,")
    expect(r).toContain("background:none")
    expect(CSS).toContain("#liveReadAll:focus-visible")
    for (const p of P) expect({ at: `${p.theme}#${p.block}`, ok: ratio(p.tokens.ink!, p.tokens.panel!) >= AA }).toEqual({ at: `${p.theme}#${p.block}`, ok: true })
  })
})
