/**
 * MdClient: the board's markdown preview, for a page. A `board-reply` box holds text that only exists at runtime, so its
 * Preview tab cannot be written at build time as a fenced block's is. This is the same code, bundled for the page
 * (render/MdClient.ts): the block renderer of shared/mdcore.ts and the allowlisted raw HTML of render/MarkdownPreview.ts.
 * Nothing here reaches the network or the file system; a fenced block is coloured by the same shallow rules as the build (shared/highlightshallow.ts); what the page cannot draw (mermaid) stays legible source.
 *
 *   window.NB.mdPreview(markdown) -> the preview as an html string
 *   window.NB.mdChat(message)     -> a drawer chat message as an html string (quotes, lists, paragraphs, line breaks kept)
 *   window.NB.mdHighlight(code, lang) -> the code as escaped html with the board's token spans, for a live box (shared/mdlive.js)
 *   window.NB.mdSource(text)      -> the text itself as html, each construct styled where it was typed, for a live box (shared/mdlive.js)
 *
 * Every one of them reads the text with the same CommonMark and GFM parser (shared/mdgfm.ts), so a box, its Preview, the drawer
 * and a sent reply cannot draw one text two ways.
 *
 * The result is only ever set as the innerHTML of the Preview panel: the renderer escapes every `<`, and the allowlist restores
 * a handful of tags with no attribute but a checked http(s) `href`, so no script, handler or style can reach the page.
 */
import { escapeHtml } from "./mdcore.ts"
import { renderGfm, renderGfmInline, sourceHtml } from "./mdgfm.ts"
import { renderPreview } from "../render/MarkdownPreview.ts"
import { endQuotes, keepInPage, prepareChat, remoteImagesAsLinks } from "./mdchat.ts"
import { highlightShallow } from "./highlightshallow.ts"

const fence = (lang: string, raw: string): string =>
  lang === "mermaid"
    ? `<pre class="mermaid" data-mermaid-state="unavailable">${escapeHtml(raw)}</pre>`
    : `<div class="code"><button class="copy" type="button">Copy</button><pre><code class="lang-${escapeHtml(lang || "text")}">${highlightShallow(raw, lang)}</code></pre></div>`

// CommonMark and GFM, read by the parser of shared/mdgfm.ts; the block pass of MarkdownPreview.ts adds <details> and the allowlist
const gfmEngine = (o: Parameters<typeof renderGfm>[1]) => ({ render: (m: string) => renderGfm(m, o), inline: (m: string) => renderGfmInline(m, o), ownQuotes: true })
// a table sits in its own scrolling box: `.wrap` is the page column of a board, so the reply's Preview names its own class
const mdPreview = (md: string): string => renderPreview(endQuotes(md).text, gfmEngine({ fence, tableClass: "mdb-tbl" }))

// a chat message has no copy script behind it: a code block is a coloured pre, no Copy button
const chatFence = (lang: string, raw: string): string => `<pre><code class="lang-${escapeHtml(lang || "text")}">${highlightShallow(raw, lang)}</code></pre>`
const mdChat = (text: string): string =>
  remoteImagesAsLinks(keepInPage(renderPreview(prepareChat(text), gfmEngine({ fence: chatFence, breaks: true, tableClass: "tbl" }))))

const w = window as unknown as { NB?: Record<string, unknown> }
w.NB = w.NB || {}
w.NB.mdPreview = mdPreview
w.NB.mdChat = mdChat
w.NB.mdHighlight = highlightShallow
// the live box's source view (shared/mdlive.js): the same parse, drawn as the text itself with its markers dimmed
w.NB.mdSource = (text: string): string => sourceHtml(text, highlightShallow)
