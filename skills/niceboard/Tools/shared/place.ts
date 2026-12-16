/**
 * shared/place.ts: the one popup placement every niceboard carries.
 *
 * shared/place.js is the behaviour (NB.place.compute, apply, clamp, track). Like the context menu it rides in
 * `ERRS_HTML` (render/ErrorBanner.ts), so a template has it the day it has the error banner, and every popup (the
 * comment box, the context menu, the new-marks list, the symbol popups, the skills list) lands through it.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

const HERE = import.meta.dir

/** The placement, ready to inline in a `<script>` (a closing script tag inside it cannot end the block). */
export const PLACE_JS = readFileSync(join(HERE, "place.js"), "utf8").replaceAll("</script", "\\x3C/script")

/** The script, as the page carries it. */
export const PLACE_HTML = `<script>\n${PLACE_JS}</script>`
