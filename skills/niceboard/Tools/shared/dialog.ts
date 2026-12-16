/**
 * shared/dialog.ts: the assets of the dialogs every niceboard carries, in place of the browser's alert(), confirm() and prompt().
 *
 * shared/dialog.js is the behaviour (window.NB.dialog.confirm and .alert, promise-based, keyboard accessible), shared/dialog.css
 * the look. Like the context menu, they ride in `ERRS_HTML` (render/ErrorBanner.ts), the one block every template emits ahead of
 * its own scripts, so a template has them the day it has the error banner. A native dialog freezes the page and the extension
 * automation that drives it and ignores the theme, so the boards carry their own non-blocking modal and confirm dialog.
 * `Board.nativedialogs.test.ts` fails on any runtime that calls one.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

const HERE = import.meta.dir

/** The dialogs' stylesheet, in the board's tokens. */
export const DIALOG_CSS = readFileSync(join(HERE, "dialog.css"), "utf8")

/** The behaviour, ready to inline in a `<script>` (a closing script tag inside it cannot end the block). */
export const DIALOG_JS = readFileSync(join(HERE, "dialog.js"), "utf8").replaceAll("</script", "\\x3C/script")

/** The style and the script, as the page carries them. */
export const DIALOG_HTML = `<style id="nbdlg-css">\n${DIALOG_CSS}</style>\n<script>\n${DIALOG_JS}</script>`
