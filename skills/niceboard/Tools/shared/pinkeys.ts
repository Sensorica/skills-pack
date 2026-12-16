/**
 * shared/pinkeys.ts: pins on every template by default (#232). shared/pins.ts is the comment system; this is what a
 * template adds to take it: `pinsOn(frontmatter)` (on unless the source says `pins: off`, as `drawer: off` turns the
 * drawer off), the markup for the bar and the body, and `PINKEYS_JS`, the adapter (shared/pinkeys.js) that keys pins
 * on the template's own ids. Inline `PINS_CSS`, then `PINS_JS` and `PINKEYS_JS` after shared/page.js.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Lang } from "./chrome.ts"
import { PINS_CSS, PINS_JS, pinButtonHtml, pinPopHtml, pinsLayerHtml } from "./pins.ts"

/** The adapter, ready to inline in a `<script>`. */
export const PINKEYS_JS = readFileSync(join(import.meta.dir, "pinkeys.js"), "utf8").replaceAll("</script", "\\x3C/script")

/** Pins are on for every board, off only when the frontmatter says `pins: off` (or `false`, `no`). */
export function pinsOn(frontmatter: Record<string, unknown>): boolean {
  const v = String(frontmatter.pins ?? "").trim().toLowerCase()
  return !["off", "false", "no"].includes(v)
}

/** What a template emits for pins, or empty strings when they are off. */
export function pinsMarkup(on: boolean, lang: Lang = "en"): { css: string; button: string; body: string; js: string } {
  if (!on) return { css: "", button: "", body: "", js: "window.NB_PINS_OFF=true;" }
  return { css: PINS_CSS, button: pinButtonHtml(lang), body: pinsLayerHtml() + "\n" + pinPopHtml(lang), js: PINS_JS + "\n" + PINKEYS_JS }
}
