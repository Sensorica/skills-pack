import { describe, expect, test } from "bun:test"
import { readFileSync } from "fs"
import { join } from "path"

// The code pane's background follows the board's own theme switch, not only the OS (#810). The switch writes data-theme
// on <html> (shared/page.js themeSwitch); a board left on auto has none and follows the OS. --code-bg mixes the page's
// background toward black on a dark page and toward white on a light one.
const CSS = readFileSync(join(import.meta.dir, "editor.css"), "utf8")

async function codeBg(os: "light" | "dark", theme: "light" | "dark" | null): Promise<string> {
  const { Window } = await import("happy-dom")
  const w = new Window({ settings: { device: { prefersColorScheme: os } } })
  const d = w.document
  d.write(`<!doctype html><html${theme ? ` data-theme="${theme}"` : ""}><head><style>${CSS}</style></head><body></body></html>`)
  return w.getComputedStyle(d.body).getPropertyValue("--code-bg").trim()
}
const LIGHT = /#fff\b/, DARK = /#000\b/

describe("the code pane's background follows the board's chosen theme, whatever the OS", () => {
  test("data-theme=light on a dark OS gives the light code background", async () => {
    const v = await codeBg("dark", "light")
    expect(v).toMatch(LIGHT)
    expect(v).not.toMatch(DARK)
  })
  test("data-theme=dark on a light OS gives the dark code background", async () => {
    const v = await codeBg("light", "dark")
    expect(v).toMatch(DARK)
    expect(v).not.toMatch(LIGHT)
  })
  test("with no choice (auto), the OS decides, both ways", async () => {
    expect(await codeBg("light", null)).toMatch(LIGHT)
    expect(await codeBg("dark", null)).toMatch(DARK)
  })
  test("a choice that agrees with the OS keeps it", async () => {
    expect(await codeBg("light", "light")).toMatch(LIGHT)
    expect(await codeBg("dark", "dark")).toMatch(DARK)
  })
})
