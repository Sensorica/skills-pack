/**
 * The theme is defined once and consumed, never copied.
 *
 * The check is structural: it fails when two definitions of the theme coexist in the skill. It
 * measures the tree rather than an intention, because a "do not copy" rule held by discipline
 * lasts until the first hurried evening.
 */

import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))

describe("one definition of the theme", () => {
  test("only one file of the skill defines the colour tokens", () => {
    const definers = [HERE, join(HERE, "..", "session")].filter((d) => existsSync(d)).flatMap((d) => readdirSync(d).map((f) => join(d, f)))
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      // Any theme token counts, not only `--accent`: a file defining `--bg` without `--accent`
      // would otherwise pass.
      .filter((f) => /--(?:accent|bg|ink|line)\s*:\s*#/.test(readFileSync(f, "utf8")))
    expect(definers.map((f) => f.slice(HERE.length + 1))).toEqual(["theme.ts"])
  })

  test("the theme carries the light set and the dark set", async () => {
    const { TOKENS } = await import("./theme.ts")
    expect(TOKENS).toContain(":root{")
    expect(TOKENS).toContain("prefers-color-scheme:dark")
  })

  test("the theme carries no layout, which is what makes it shareable", async () => {
    const { TOKENS } = await import("./theme.ts")
    for (const layout of ["grid-template", "max-width", "@media (max-width"]) {
      expect(TOKENS).not.toContain(layout)
    }
  })
})
