// the user, 2026-11-10 02:14: (translated) "when I comment on the diagram's elements, the header contains the code". In the zoom
// viewer, shared/pins.js maps a copied part back to the page only through cfg.partSel; pinKeys never handed it on, so
// a pin on a copied graph node fell back to the whole figure and was labelled with the figure's raw text.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const PINKEYS = readFileSync(join(import.meta.dir, "pinkeys.js"), "utf8")

describe("pinKeys hands the viewer's part selectors to the comment system", () => {
  test("partSel and htmlParts reach NB.pins.create", async () => {
    const { Window } = await import("happy-dom")
    const w = new Window() as any
    let seen: any = null
    const root: any = { document: w.document, NB: { pins: { create: (c: any) => (seen = c, {}) } } }
    new Function("window", "self", PINKEYS.replace(/\}\)\((?:typeof window[^)]*|window|this)\)\s*;?\s*$/, "})(window)"))(root, root)
    root.NB.pinKeys({ state: () => ({}), save: () => {}, fit: () => {}, key: "k", targets: [], partSel: "svg g[data-step]", htmlParts: ".x" })
    expect(seen).not.toBeNull()
    expect(seen.partSel).toBe("svg g[data-step]")
    expect(seen.htmlParts).toBe(".x")
  })
  test("the issues runtime names its graph nodes as the viewer's parts", () => {
    const js = readFileSync(join(import.meta.dir, "../issues/issues.js"), "utf8")
    expect(js).toMatch(/pinKeys\(\{[\s\S]*?partSel:\s*"svg g\[data-step\]"/)
  })
})
