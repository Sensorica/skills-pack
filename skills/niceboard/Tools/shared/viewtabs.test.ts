// The view tabs in a board's top bar (Backlog / Graph / Questions and their kin) must read as tabs: a hit area a finger
// finds, an active state that is not colour alone, and AA contrast in light and dark on every theme. One style in shared/spec.css serves every template.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { DEFAULT_DARK, DEFAULT_LIGHT } from "../render/theme.ts"
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contrast, parseColor } = require("./pins.js") as { contrast: (a: number[], b: number[]) => number; parseColor: (c: string) => number[] }

const SPEC = readFileSync(join(import.meta.dir, "spec.css"), "utf8")
const THEMES = join(import.meta.dir, "../../themes")
const rule = (sel: RegExp) => {
  const m = [...SPEC.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((x) => sel.test(x[1]!.trim()))
  expect(m.length, String(sel)).toBeGreaterThan(0)
  return m.map((x) => x[2]!).join(";")
}
const decl = (css: string, prop: string) => new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(css)?.[1]?.trim()
const rem = (v: string | undefined) => (v && /^([\d.]+)rem$/.exec(v) ? +/^([\d.]+)rem$/.exec(v)![1]! : NaN)

/** the tokens of a theme file: the blocks that set --bg, light unless inside a dark media query or selected by data-theme="dark"; dark is laid over light */
function tokens(css: string): { light: Record<string, string>; dark: Record<string, string> | null } {
  css = css.replace(/url\(data:[^)]*\)/g, "url()").replace(/\/\*[\s\S]*?\*\//g, "")
  const light: Record<string, string> = {}, dark: Record<string, string> = {}
  const vars = (body: string, into: Record<string, string>) => { for (const v of body.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/g)) into[v[1]!] = v[2]! }
  const walk = (src: string, inDark: boolean) => {
    let i = 0
    while (i < src.length) {
      const open = src.indexOf("{", i)
      if (open < 0) break
      let depth = 1, j = open + 1
      while (j < src.length && depth) { if (src[j] === "{") depth++; else if (src[j] === "}") depth--; j++ }
      const sel = src.slice(i, open).trim(), body = src.slice(open + 1, j - 1)
      if (sel.startsWith("@media")) walk(body, /prefers-color-scheme:\s*dark/.test(sel))
      else if (!sel.startsWith("@") && /--bg\s*:/.test(body)) vars(body, inDark || /data-theme="dark"/.test(sel) ? dark : light)
      i = j
    }
  }
  walk(css, false)
  return { light, dark: Object.keys(dark).length ? { ...light, ...dark } : null }
}
const palettes: [string, Record<string, string>][] = [["default light", DEFAULT_LIGHT as unknown as Record<string, string>], ["default dark", DEFAULT_DARK as unknown as Record<string, string>]]
for (const f of readdirSync(THEMES).filter((x) => x.endsWith(".css"))) {
  const t = tokens(readFileSync(join(THEMES, f), "utf8"))
  if (t.light.bg) palettes.push([`${f} light`, t.light])
  if (t.dark?.bg) palettes.push([`${f} dark`, t.dark])
}
const ratio = (p: Record<string, string>, a: string, b: string) => contrast(parseColor(p[a]!), parseColor(p[b]!))

describe("the view tabs read as tabs", () => {
  const tab = rule(/^\.bar \.views button$/), on = rule(/^\.bar \.views button\.on$/), badge = rule(/^\.views b$/)

  test("a hit area of 2.5rem and a label of 0.95rem, where the bar's buttons were 29px and 13px", () => {
    expect(rem(decl(tab, "min-height"))).toBeGreaterThanOrEqual(2.5)
    expect(rem(decl(tab, "font-size"))).toBeGreaterThanOrEqual(0.95)
    expect(decl(tab, "padding")).toMatch(/1rem$/)
  })

  test("the active tab differs from the others by more than colour: weight, a fill and an accent underline", () => {
    expect(+decl(on, "font-weight")!).toBeGreaterThan(+decl(tab, "font-weight")!)
    expect(decl(on, "background")).toBe("var(--panel)")
    expect(decl(tab, "background")).toBe("var(--bg)")
    expect(decl(on, "border-bottom-color")).toBe("color-mix(in srgb,var(--accent) 70%,var(--ink))")
    expect(decl(tab, "border-bottom")).toMatch(/^3px /)
  })

  test("every colour is a theme token, so each theme's own palette is what is tested below", () => {
    for (const css of [tab, on, badge]) for (const m of css.matchAll(/(?:color|background|border[\w-]*)\s*:\s*([^;]+)/g)) expect(m[1], m[0]).not.toMatch(/#[0-9a-f]{3}|\brgba?\(/i)
  })

  test("the palettes under test are the defaults and every theme file, light and dark", () => {
    const files = readdirSync(THEMES).filter((x) => x.endsWith(".css"))
    for (const f of files) expect(palettes.some(([n]) => n.startsWith(f + " ")), `${f} yields no palette`).toBe(true)
  })

  for (const [name, p] of palettes) {
    test(`${name}: label AA on the idle and the active tab, the count badge AA, the underline 3:1 on both`, () => {
      expect(ratio(p, "ink", "bg"), "idle label").toBeGreaterThanOrEqual(4.5)
      expect(ratio(p, "ink", "panel"), "active label").toBeGreaterThanOrEqual(4.5)
      expect(ratio(p, "bg", "ink"), "badge: --bg on --ink").toBeGreaterThanOrEqual(4.5)
      // the active underline is 70% accent, 30% ink: still the accent's hue, and 3:1 on the ground it sits against
      const mix = parseColor(p.accent!).map((x: number, i: number) => x * 0.7 + parseColor(p.ink!)[i]! * 0.3)
      expect(contrast(mix, parseColor(p.bg!)), "underline on the bar").toBeGreaterThanOrEqual(3)
      expect(contrast(mix, parseColor(p.panel!)), "underline on the active tab").toBeGreaterThanOrEqual(3)
    })
  }
})
