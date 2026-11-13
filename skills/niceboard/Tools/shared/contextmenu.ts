/**
 * shared/contextmenu.ts: the assets of the context menu every niceboard carries.
 *
 * shared/contextmenu.js is the behaviour (right-click, the ContextMenu key and Shift+F10, the items, the registry a
 * template adds its own actions through), shared/contextmenu.css the look. No template inlines them itself: they ride
 * in `ERRS_HTML` (render/ErrorBanner.ts), the one block every template already emits ahead of its own scripts, so a
 * new template has the menu the day it has the error banner. `Format.md` § The context menu is the contract.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

const HERE = import.meta.dir

/** The menu's stylesheet, in the board's tokens. */
export const CONTEXTMENU_CSS = readFileSync(join(HERE, "contextmenu.css"), "utf8")

/** The behaviour, ready to inline in a `<script>` (a closing script tag inside it cannot end the block). */
export const CONTEXTMENU_JS = readFileSync(join(HERE, "contextmenu.js"), "utf8").replaceAll("</script", "\\x3C/script")

/** The style and the script, as the page carries them. */
export const CONTEXTMENU_HTML = `<style id="nbcm-css">\n${CONTEXTMENU_CSS}</style>\n<script>\n${CONTEXTMENU_JS}</script>`
