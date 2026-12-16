// WCAG contrast of the drawer's own colours on every project theme (themes/*.css), for the tests that check a drawer feature's CSS.
// A theme sets its tokens in one or more blocks (dark, light, an explicit switch): every block that names the tokens is one palette.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

export type RGB = [number, number, number]
export type Palette = { theme: string; block: number; tokens: Record<string, RGB> }

const THEMES = join(import.meta.dir, "../../themes")

export function hex(h: string): RGB | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(h.trim())
  if (!m) return null
  const s = m[1]!.length === 3 ? m[1]!.replace(/./g, "$&$&") : m[1]!
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)) as RGB
}
const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
export const luminance = (c: RGB) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
export function ratio(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}
/** color-mix(in srgb, <a> pct%, <b>) */
export const mix = (a: RGB, pct: number, b: RGB): RGB => a.map((v, i) => Math.round((v * pct) / 100 + b[i]! * (100 - pct) / 100)) as RGB

/** Every palette a theme file spells out with the named tokens as hex values. */
export function palettes(names: string[]): Palette[] {
  const out: Palette[] = []
  for (const f of readdirSync(THEMES).filter((x) => x.endsWith(".css")).sort()) {
    const css = readFileSync(join(THEMES, f), "utf8")
    let n = 0
    for (const m of css.matchAll(/\{([^{}]*)\}/g)) {
      const tokens: Record<string, RGB> = {}
      for (const t of m[1]!.matchAll(/--([a-z-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*[;}]?/g)) { const c = hex(t[2]!); if (c) tokens[t[1]!] = c }
      if (names.every((k) => tokens[k])) out.push({ theme: f, block: n++, tokens })
    }
  }
  return out
}
