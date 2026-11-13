// SH7 for the agent: its light variant is the Albedo, goals-journal's light block taken as is,
// and every text colour on it reaches WCAG AA. A drift between the two files fails here, not on a board.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const THEMES = join(import.meta.dir, "../../themes")
const read = (n: string) => readFileSync(join(THEMES, `${n}.css`), "utf8")
const lightBlocks = (css: string) => {
  const m = /@media \(prefers-color-scheme:light\)\{[\s\S]*?\n\}\nhtml:root\[data-theme="light"\]\{[\s\S]*?\n\}/.exec(css)
  return m ? m[0] : ""
}
const vars = (block: string) => Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
const lum = (h: string) => { const [r, g, b] = rgb(h); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05) }

describe("the agent's light variant is the Albedo", () => {
  test("its light blocks are goals-journal's, character for character", () => {
    const own = lightBlocks(read("demo")), albedo = lightBlocks(read("goals-journal"))
    expect(albedo.length).toBeGreaterThan(0)
    expect(own).toBe(albedo)
  })
  test("ink, dim and accent reach AA on bg and panel in light", () => {
    const v = vars(lightBlocks(read("demo")))
    for (const fg of ["--ink", "--dim", "--accent"]) for (const bg of ["--bg", "--panel"]) {
      expect(`${fg} on ${bg}: ${ratio(v[fg]!, v[bg]!) >= 4.5}`).toBe(`${fg} on ${bg}: true`)
    }
  })
})
