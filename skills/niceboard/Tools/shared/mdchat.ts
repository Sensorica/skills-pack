/**
 * MdChat: how a message of the drawer chat is read before it is drawn (shared/mdclient.ts draws it, with the renderer and the
 * allowlist of a reply's Preview). Pure, so a test reads it without a page. Two things only, both for messages already stored:
 *
 *   - A quote line stored HTML-escaped (`&gt; 2) The Keep mine bar...`) is the quote it was meant to be: a line that starts
 *     with `&gt;` starts with `>`.
 *   - The doubled form an older drawer wrote when a chat message was quoted, a `[label](board#liveMsgs)` link line and then the
 *     same words as a `> ` quote, is its quote alone: the link line points at the whole conversation, not at a message, and
 *     it shows the words a second time.
 *
 * Nothing here adds markup: the text goes on to the same renderer, which escapes all raw HTML.
 */

/** A link line to the conversation as a whole: what an older drawer wrote above the quote of a message. */
const LINK_LINE = /^[ \t]*\[(?:\\.|[^\]\n])*\]\([^)\n]*#liveMsgs\)[ \t]*$/
const QUOTE_LINE = /^[ \t]{0,3}>/
// a fence opens with three backticks or three tildes, indented up to three spaces; it closes on a run of the same character
// at least as long, alone on its line. A backtick run with a backtick later on its line is inline code, not a fence (CommonMark)
const FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/
const CLOSER = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/
/** The fence a line leaves open: `open` while inside a fenced block (or the fence this line opens), "" outside. */
function fenceAfter(l: string, open: string): string {
  if (!open) return FENCE.exec(l)?.[1] ?? ""
  const c = CLOSER.exec(l)?.[1]
  return c && c[0] === open[0] && c.length >= open.length ? "" : open
}

/**
 * The text of a stored message, ready for the renderer. A fenced code block is left exactly as written: what is in code is
 * not a quote, and a conversation link there is the code's own.
 */
export function prepareChat(text: string): string {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n")
  const out: string[] = []
  let fence = "" // the run of the fence we are inside, "" outside
  // the line as a quote reads it: a leading &gt; is a >
  const unescaped = (l: string) => l.replace(/^([ \t]{0,3})((?:&gt;[ \t]?)+)/, (_m, lead: string, marks: string) => lead + marks.replace(/&gt;/g, ">"))
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const was = fence
    fence = fenceAfter(l, fence)
    if (was || fence) { out.push(l); continue }
    const u = unescaped(l)
    if (LINK_LINE.test(u)) {
      // the doubled form: this link line, blank lines, then the quote of the same words
      let k = i + 1
      while (k < lines.length && !lines[k]!.trim()) k++
      if (k < lines.length && !FENCE.test(lines[k]!) && QUOTE_LINE.test(unescaped(lines[k]!))) { i = k - 1; continue }
    }
    out.push(u)
    // a line typed right after a quote ends it: in a chat, markdown's lazy continuation would swallow it (#1210)
    const next = lines[i + 1]
    if (QUOTE_LINE.test(u) && next !== undefined && next.trim() !== "" && !QUOTE_LINE.test(unescaped(next))) out.push("")
  }
  return out.join("\n")
}

/**
 * The text with a blank line after every quote line whose next line is text, so markdown's lazy continuation cannot swallow
 * that line into the quote (#1210, #1238). The source is otherwise untouched (no unescaping): the live box, the Preview and the
 * drawer all read this rule, so what looks unquoted while typing is unquoted once sent. `inserted` holds the index, in `text`,
 * of each added newline, so a caller that draws the source can map an offset of `text` back to the typed one. Fenced code is
 * left as typed, and so is a quote already followed by a blank line or by another quote line.
 */
export function endQuotes(src: string): { text: string; inserted: number[] } {
  const lines = String(src ?? "").split("\n")
  const inserted: number[] = []
  let out = "", fence = ""
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    out += l
    const last = i === lines.length - 1
    if (!last) out += "\n"
    const was = fence
    fence = fenceAfter(l, fence)
    if (was || fence) continue
    const next = lines[i + 1]
    if (!last && QUOTE_LINE.test(l) && next !== undefined && next.replace(/\r$/, "").trim() !== "" && !QUOTE_LINE.test(next)) { inserted.push(out.length); out += "\n" }
  }
  return { text: out, inserted }
}

/** The id the drawer gives a message, from its time: what a quote links to, so it points at that message and not at the list. */
export const messageId = (at: string): string => "liveMsg-" + String(at ?? "").replace(/\D/g, "")

/** A link that stays in the page (an anchor): it opens nothing new, so it carries no target. */
export function keepInPage(html: string): string {
  return html.replace(/<a href="(#[^"]*)" target="_blank" rel="noopener noreferrer">/g, '<a href="$1">')
}

/**
 * A remote image is a link: a message must not make the page fetch a picture from another host the moment it is drawn. What the
 * renderer drew as a picture from an https address (the scheme in any case) becomes a link to it, named by its alt text; a picture beside the board
 * (a relative path the renderer already confined to the board's folder) stays a picture.
 */
export function remoteImagesAsLinks(html: string): string {
  return html.replace(/<span class="md-img"[^>]*><img src="(https:[^"]*)" alt="([^"]*)"[^>]*><\/span>/gi,
    (_m, src: string, alt: string) => `<a href="${src}" target="_blank" rel="noopener noreferrer">${alt || "image"}</a>`)
}
