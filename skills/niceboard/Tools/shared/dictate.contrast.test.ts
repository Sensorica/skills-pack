// The « Scribe » word beside the dictation microphone (.nb-dict-cloud) is text at 11.5 px bold, so WCAG AA wants 4.5:1 on
// whatever the composer is drawn on (the panel, or the page) in both themes. The skill's own --warn on a white panel read
// 4.39:1 (demo#1082). The word is drawn in --warn mixed into --ink; this reads that mix from dictate.js itself and
// computes the ratio from the token values, no browser. Run alone: systemd-run --user --scope -p MemoryMax=2G -p RuntimeMaxSec=300 env -u PAI_DIR bun test shared/dictate.contrast.test.ts
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { DEFAULT_DARK, DEFAULT_LIGHT } from "../render/theme.ts"

const TOOLS = join(import.meta.dir, "..")
const THEMES = join(TOOLS, "..", "themes")
const read = (p: string) => readFileSync(p, "utf8")

/** The custom properties declared in the first block that opens with `head`. */
function tokens(css: string, head: string): Record<string, string> {
  const i = css.indexOf(head)
  if (i < 0) throw new Error(`no block ${head}`)
  const open = css.indexOf("{", i + head.length - 1), close = css.indexOf("}", open)
  const out: Record<string, string> = {}
  for (const m of css.slice(open + 1, close).matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) out[m[1]!] = m[2]!.toLowerCase()
  return out
}
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
/** color-mix(in srgb, a t%, b): each channel interpolated in sRGB, as the browser does. */
const mix = (a: string, b: string, t: number) => "#" + rgb(a).map((v, i) => Math.round(v * t + rgb(b)[i]! * (1 - t)).toString(16).padStart(2, "0")).join("")
function lum(h: string): number {
  const f = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  const [r, g, b] = rgb(h).map(f)
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

/** How much of --warn the word keeps, read from the rule dictate.js ships; null when the word is the bare token. */
function warnShare(): number | null {
  const rule = /\.nb-dict-cloud\{[^}]*\}/.exec(read(join(TOOLS, "shared/dictate.js")))![0]
  const m = /color:color-mix\(in srgb,var\(--warn,#[0-9a-f]+\) (\d+)%,var\(--ink,#[0-9a-f]+\)\)/.exec(rule)
  return m ? Number(m[1]) / 100 : null
}

const RO = read(join(THEMES, "requests-and-offers.css"))
const ND = read(join(THEMES, "nondominium.css"))
type Scheme = { name: string; t: Record<string, string> }
const SCHEMES: Scheme[] = [
  { name: "skill default light", t: { ...DEFAULT_LIGHT } },
  { name: "skill default dark", t: { ...DEFAULT_DARK } },
  { name: "R&O light", t: tokens(RO, ":root{") },
  { name: "R&O dark", t: { ...tokens(RO, ":root{"), ...tokens(RO, "@media (prefers-color-scheme:dark){:root{") } },
  { name: "ND dark", t: tokens(ND, "html:root{") },
  { name: "ND light", t: { ...tokens(ND, "html:root{"), ...tokens(ND, 'html:root[data-theme="light"]{') } },
]

describe("the Scribe word reads at 4.5:1 or more (WCAG AA) on the panel and on the page, in both themes", () => {
  test("the bare --warn of the skill's light theme is the 4.39:1 the issue measured, so the word is not drawn in it", () => {
    expect(contrast(DEFAULT_LIGHT.warn, DEFAULT_LIGHT.panel)).toBeCloseTo(4.39, 2)
    expect(warnShare()).not.toBeNull()
  })

  for (const { name, t } of SCHEMES) {
    for (const [where, bg] of Object.entries({ panel: t.panel!, page: t.bg! })) {
      test(`${name}: the word on the ${where} (${bg})`, () => {
        const fg = mix(t.warn!, t.ink!, warnShare() ?? 1)
        expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }

  test("the ratios are WCAG's: black on white is 21:1", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5)
  })
})
