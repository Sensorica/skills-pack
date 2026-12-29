/**
 * shared/pins.ts: the markup and the assets of the comment system every template can opt into.
 *
 * The brainstorm board's comments, pinned on any part of the page, are one module: shared/pins.js for the behaviour
 * (picking, pins, the box, the tray, the export lines) and shared/pins.css for the look. A template that takes
 * comments emits `pinButtonHtml()` in its bar, `pinsLayerHtml()` and `pinPopHtml()` in its body, inlines `PINS_CSS`
 * and `PINS_JS` (after shared/page.js), and hands `NB.pins.create` what is pickable and how it is keyed.
 * `Format.md` § Comments pinned on any part of a board is the contract.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

const HERE = import.meta.dir

/** The stylesheet of the pins, the box, the viewer's pins and the tray. */
export const PINS_CSS = readFileSync(join(HERE, "pins.css"), "utf8")

/** The behaviour, ready to inline in a `<script>` (a closing script tag inside it cannot end the block). */
export const PINS_JS = readFileSync(join(HERE, "pins.js"), "utf8").replaceAll("</script", "\\x3C/script")

/** The bar's "comment on…" button, which carries the c key. */
export const pinButtonHtml = () =>
  `<button class="btn" id="pinMode" title="pick any part of the board and leave a comment on it (key: c, Esc to cancel)"><span class="l">comment on…</span><kbd>c</kbd></button>`

/** The layer the numbered pins are drawn in. */
export const pinsLayerHtml = () => `<div class="pins" id="pins"></div>`

/** The box a comment is written in: where it is on, the text, save, delete, close. A pin leaves with the board's Send. */
export const pinPopHtml = () =>
  `<div class="pinpop" id="pinpop" role="dialog" aria-label="comment on this part of the board"><p class="pp-where"></p><textarea data-md placeholder="your comment on this part… (Ctrl+Enter saves)"></textarea><div class="pp-btns"><button class="btn" data-act="save">save</button><button class="btn" data-act="del">delete</button><button class="btn" data-act="close">close</button></div></div>`
