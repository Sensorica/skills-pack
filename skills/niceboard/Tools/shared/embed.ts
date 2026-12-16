/**
 * shared/embed.ts: a board fit to be framed inside a design-system site (`--embed`, 2026-11-20).
 *
 * A design-system site frames a published board in an iframe under its own chrome, which already carries a comments
 * drawer and a light/dark toggle. The board it frames is a reading surface: everything that only serves the local
 * reading and answering loop leaves the page (the comment pins, reset, copy my answers and every export, the "new"
 * badges, the lifecycle bar, the threads, the answer boxes, the theme switch), and the theme is the host's.
 * Everything that explores the content stays: the maps and their controls, the spec panel, the rail, search, the keys,
 * the diagram viewer.
 *
 * One transform for every template, applied to the finished page (`embedPage`), so a template that gains a reader
 * control later is covered by adding one rule here, not by threading a flag through its renderer. What it removes
 * is kept, detached, for the page's own scripts: a runtime that wires `#reset` finds a node that is in no document,
 * so it runs unchanged and nothing it does reaches the screen.
 *
 * The theme: a host that writes `data-theme="light"|"dark"` on the board's `<html>` (a same-origin parent can) sets
 * it, at once and on every later change; `?theme=light|dark` in the board's address is the first value; without
 * either, the page keeps its own default. `html.dark` and `color-scheme` follow, so every per-theme figure repaints.
 * `Format.md` § Embedded in a design-system site is the contract.
 */

import { readFileSync } from "node:fs"
import { join } from "node:path"

/** What leaves an embedded page: a start tag matches when every given part matches. */
type Rule = { tag?: string; id?: string; cls?: string[]; attr?: [string, string] }

export const EMBED_RULES: Rule[] = [
  // the bar's reader controls: comment on, reset, copy my answers, every export, the saved stamp, the reply drawer
  ...["pinMode", "reset", "copyAll", "anyBtn", "drawerToggle", "saved", "planJson", "seeds", "nextStage", "liveSend"].map((id) => ({ id })),
  { tag: "button", id: "spec" },
  // the comment layer and its box, the brainstorm's Anything else panel and section, the architecture's
  ...["pins", "pinpop", "anypop", "zc", "anything-else"].map((id) => ({ id })),
  { tag: "a", attr: ["href", "#zc"] },
  { tag: "a", attr: ["href", "#anything-else"] },
  // the lifecycle bar and its Next button
  { cls: ["lifecycle"] },
  { cls: ["lcwrap"] },
  // the threads with the agent, and the rail's hints, which teach the comment keys and the threads
  { cls: ["thrbox"] },
  { cls: ["thr-mount"] },
  { tag: "p", cls: ["hint"] },
  // every answer box: notes, decision notes, comments; the picks of a decision card; the "add a sticky" button
  { tag: "textarea" },
  { tag: "input", attr: ["type", "radio"] },
  { tag: "button", cls: ["sticky", "add"] },
  // a meeting's reactions (agree, question, settle) and every comment button that opens a note or a thread
  { cls: ["react"] },
  { tag: "button", cls: ["cm"] },
  // "reading as": who the local reader is
  { tag: "select", id: "reader" },
  // a meeting action's own note
  { tag: "input", cls: ["act-note"] },
]

/** Classes and ids a runtime creates after load that an embedded page never shows, whatever made them; then the page
 * is never wider than its frame, at any width: a long path or a signature wraps or scrolls in its own box, a wide map
 * keeps its frame and pans or zooms inside it at a scale its labels can be read at (the maps' floor, pm#82), and
 * whatever still overflows is clipped by the body, never by a
 * sideways scroll of the whole board (the R&O board measured 910px wide in a 390px frame, 2026-11-20). */
export const EMBED_CSS = `#themeSwitch,#newAll,#newAllRead,.newallread,.newall,.newgroup,.newmarks,.newmark,.newzone,.newlist,#pinTray,.pintray,.pins,.pinpop,.lifecycle,.thrbox,#liveDot,.live-dot,.drawer{display:none!important}
textarea:not([data-embed-keep]),button.cm,.fcm,[data-file-comment],[data-verdict],.fcomm,.thr-mount,tr.note,[data-act],[data-intent],[data-react],[data-settle],[data-edit-open],[data-aclear],.reply-box,.cbox,.acts-row{display:none!important}
html,body{max-width:100%}body{overflow-x:clip}
main,main *,.wrap,.board,.zone{min-width:0}
:not(pre)>code,.spec dd,.spec li,td,th{overflow-wrap:anywhere}
pre{max-width:100%;overflow-x:auto}
img,video{max-width:100%;height:auto}
:not(.fig)>table{display:block;max-width:100%;overflow-x:auto}`

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"])
const RAW = new Set(["script", "style", "textarea", "title"])
const TAG = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|<!--[\s\S]*?-->/g

function attrsOf(s: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of s.matchAll(/([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ""
  return out
}

function matches(r: Rule, tag: string, a: Record<string, string>): boolean {
  if (r.tag && r.tag !== tag) return false
  if (r.id && a.id !== r.id) return false
  if (r.cls) { const c = (a.class ?? "").split(/\s+/); if (!r.cls.every((x) => c.includes(x))) return false }
  if (r.attr && a[r.attr[0]] !== r.attr[1]) return false
  return true
}

/** The end of the element whose start tag ends at `from`: the offset after its closing tag (or `from` when it has none). */
function endOf(html: string, tag: string, from: number): number {
  if (RAW.has(tag)) { const i = html.toLowerCase().indexOf(`</${tag}`, from); return i < 0 ? from : html.indexOf(">", i) + 1 }
  const re = new RegExp(TAG.source, "g")
  re.lastIndex = from
  let depth = 1
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (!m[2]) continue
    const t = m[2].toLowerCase()
    if (RAW.has(t) && !m[1]) { re.lastIndex = endOf(html, t, re.lastIndex); continue }
    if (t !== tag || VOID.has(t) || m[4]) continue
    depth += m[1] ? -1 : 1
    if (!depth) return re.lastIndex
  }
  return from
}

/** The page with every element a rule names cut out, and what was cut, in page order. */
export function stripElements(html: string, rules: Rule[] = EMBED_RULES): { html: string; removed: string[] } {
  const removed: string[] = []
  let out = "", at = 0
  const re = new RegExp(TAG.source, "g")
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (!m[2] || m[1]) continue
    const tag = m[2].toLowerCase(), start = m.index, open = re.lastIndex
    const a = attrsOf(m[3] ?? "")
    // `data-embed-keep`: a control a template draws for the host's visitor too (the dogfood session's checklist)
    if (!("data-embed-keep" in a) && rules.some((r) => matches(r, tag, a))) {
      const end = VOID.has(tag) || m[4] ? open : endOf(html, tag, open)
      out += html.slice(at, start)
      removed.push(html.slice(start, end))
      at = end
      re.lastIndex = end
      continue
    }
    // a script's or a style's text is never markup: `"<div id=\"pins\">"` inside a runtime is not an element
    if (RAW.has(tag)) re.lastIndex = endOf(html, tag, open)
  }
  return { html: out + html.slice(at), removed }
}

/** The script an embedded page runs first (shared/embed.js), told what the build cut. */
const EMBED_JS = readFileSync(join(import.meta.dir, "embed.js"), "utf8").replaceAll("</script", "\\x3C/script")
export function embedBoot(removed: string[]): string {
  const sink = JSON.stringify(removed.join("")).replaceAll("<", "\\u003c")
  return `<script>window.NB_EMBED_SINK=${sink};\n${EMBED_JS}</script>`
}

/**
 * A stylesheet whose light and dark come only from the OS (`@media (prefers-color-scheme: dark)`) taught to answer the
 * host's `data-theme` too: inside the media block every rule is kept off when the host asks for the other scheme, and
 * a copy of it, outside the block, applies when the host asks for this one. A theme that already answers `data-theme`
 * comes out the same, only more guarded. Without this, the R&O theme, the default palette and a meeting's figures
 * could not follow the host at all.
 */
export function bridgeSchemes(css: string): string {
  const MEDIA = /@media\s*\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)\s*\{/g
  let out = "", at = 0
  for (let m = MEDIA.exec(css); m; m = MEDIA.exec(css)) {
    const open = MEDIA.lastIndex
    let depth = 1, i = open
    for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0
    if (depth) break
    const inner = css.slice(open, i - 1), scheme = m[1]!, other = scheme === "dark" ? "light" : "dark"
    const guard = (sel: string, attr: string) => sel.split(",").map((x) => {
      const t = x.trim(), r = /^(html:root|:root|html)(?![\w-])/.exec(t)
      return r ? r[1] + attr + t.slice(r[1]!.length) : `:root${attr} ${t}`
    }).join(",")
    const rules = (attr: string) => inner.replace(/([^{}]+)\{([^{}]*)\}/g, (_, sel: string, body: string) => `${guard(sel, attr)}{${body}}`)
    out += css.slice(at, m.index) + `@media (prefers-color-scheme:${scheme}){${rules(`:not([data-theme="${other}"])`)}}` + rules(`[data-theme="${scheme}"]`)
    at = i
    MEDIA.lastIndex = i
  }
  return out + css.slice(at)
}

/** Whether an `<a>`'s attributes send the reader off the page: an href that is not an in-page anchor or a script, on
 * a link that names no target of its own. In-page anchors (`#…`) and the maps' own navigation stay in the frame. */
export function leavesPage(attrs: string): boolean {
  const a = attrsOf(attrs)
  const href = (a.href ?? a["xlink:href"] ?? "").trim()
  return !!href && !href.startsWith("#") && !/^javascript:/i.test(href) && !("target" in a)
}

/** A finished board made fit for a design-system host (see the head of this file). */
export function embedPage(html: string): string {
  // the "reading as" label goes with its select
  const { html: cut, removed } = stripElements(html.replace(/<label>([^<]*)(<select id="reader">[\s\S]*?<\/select>)<\/label>/, "$2"))
  // markup only: a runtime's script or a stylesheet may spell the same words; a stylesheet learns the host's theme
  const page = cut.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/i).map((part, i) => (i % 2 ? (/^<style/i.test(part) ? bridgeSchemes(part) : part) : part
    // a "new" badge is the local reader's memory of what changed since the last build; the host has its own
    .replace(/ data-new="[^"]*"/g, "")
    // a field whose only content was a thread is no field at all
    .replace(/<dt>Thread<\/dt><dd>\s*<\/dd>\n?/g, "")
    // a check box shows what is done; it is no longer the reader's to tick
    .replace(/<input type="checkbox"(?![^>]*\bdisabled)/g, '<input type="checkbox" disabled')
    // a link that leaves the page opens in a new tab: GitHub and most sites refuse to be framed, so followed inside
    // the host's iframe it left the reader on a broken page (255 links on the R&O board, 2026-11-20)
    .replace(/<a\b([^>]*)>/g, (tag, attrs: string) => (leavesPage(attrs) ? `<a${attrs} target="_blank" rel="noopener">` : tag)))).join("")
  const head = `${embedBoot(removed)}\n<style>${EMBED_CSS}</style>\n`
  const i = page.search(/<\/head>/i)
  return i < 0 ? head + page : page.slice(0, i) + head + page.slice(i)
}
