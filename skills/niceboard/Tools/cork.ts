/**
 * The corkboard: a second view of one `board-stickies` block, its notes pinned on cork and tied by strings
 *.
 *
 * A link is declared on the sticky that speaks, `links: [{ to: <title of another sticky>, rel }]`.
 * Each block gets its own corkboard; a link to a sticky of another block is drawn to an anchor at the edge of this
 * one, never as a string across the page.
 *
 * Everything is computed here, at build time, and is pure: the same source gives the same corkboard byte for byte.
 * Notes sit on a grid in source order, at a fixed size; a string runs only through the gutters between rows and
 * columns, so no string ever passes under a note (`underNotes` proves it on any layout).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { escapeHtml, inline } from "./render/RenderMarkdown.ts"

export const RELS = ["précise", "appuie", "contredit", "limite", "répond à", "conclut"] as const
export type Rel = (typeof RELS)[number]
export type Link = { to: string; rel: Rel }

/** One hue per relation, readable on cork in both themes (the cork itself does not change with the theme). */
export const REL_COLOR: Record<Rel, string> = { précise: "#1e5aa8", appuie: "#22703f", contredit: "#b42318", limite: "#b54708", "répond à": "#5b3cc4", conclut: "#8a5a00" }
const REL_EN: Record<Rel, string> = { précise: "details", appuie: "supports", contredit: "contradicts", limite: "limits", "répond à": "answers", conclut: "concludes" }

// The geometry is one plain-JS source, cork-route.js, run here at build time and carried by the page, which lays the
// corkboard out again when a note is dragged: one algorithm, never a second copy that could drift.
export const ROUTE_JS = readFileSync(join(import.meta.dir, "cork-route.js"), "utf8")
// the script attaches itself to `window`; here a plain object stands in for it
const route = new Function("window", ROUTE_JS + "\nreturn window.NB_CORK")({}) as {
  CORK: { w: number; h: number; gx: number; gy: number; pad: number }
  colsFor: (n: number) => number
  layout: (n: number, edges: CorkEdge[], slots?: number[]) => Laid
  slotAt: (n: number, x: number, y: number, rows: number) => number
}
/** Cell geometry, in px: a note's box, the gutters the strings run in, the cork's margin. */
export const CORK = route.CORK

export type CorkNote = { k: string; title: string; kind: string; excerpt: string }
/** The far end of a link that lives in another block: where to go, and what to call it. */
export type CorkAnchor = { k: string; title: string; zone: string; dir: "out" | "in" }
export type CorkEdge = { from: number; to: number; rel: Rel }
export type Rect = { x: number; y: number; w: number; h: number }
export type Laid = { width: number; height: number; cols: number; rows: number; cells: Rect[]; paths: { pts: [number, number][]; label: [number, number]; e: CorkEdge }[] }

/** Columns for n cells: wide enough to stay a board, narrow enough to read without scrolling sideways on a laptop. */
export const colsFor = (n: number) => route.colsFor(n)

/**
 * Lays n cells (notes first, then anchors) in grid slots, reading order unless `slots` places them, and routes each
 * edge through the gutters (cork-route.js says how).
 */
export const layout = (n: number, edges: CorkEdge[], slots?: number[]): Laid => route.layout(n, edges, slots)
export const slotAt = (n: number, x: number, y: number, rows: number) => route.slotAt(n, x, y, rows)

/** Every stretch of string that crosses a note's box (the two notes it ties excluded only at their pin). Empty means fixed. */
export function underNotes(l: Laid): { edge: number; cell: number }[] {
  const hits: { edge: number; cell: number }[] = []
  const inside = (x: number, y: number, r: Rect) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h
  l.paths.forEach((p, ei) => {
    for (let s = 0; s + 1 < p.pts.length; s++) {
      const [x1, y1] = p.pts[s]!, [x2, y2] = p.pts[s + 1]!
      // sample each straight stretch every 2px: the stretches are axis-aligned, so this is exact enough for a proof
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 2))
      for (let t = 0; t <= steps; t++) {
        const x = x1 + ((x2 - x1) * t) / steps, y = y1 + ((y2 - y1) * t) / steps
        l.cells.forEach((r, ci) => { if (inside(x, y, r) && !hits.some((h) => h.edge === ei && h.cell === ci)) hits.push({ edge: ei, cell: ci }) })
      }
    }
  })
  return hits
}

/** Two cells that overlap; empty on any grid, kept as a check on the geometry. */
export function overlaps(l: Laid): [number, number][] {
  const out: [number, number][] = []
  l.cells.forEach((a, i) => l.cells.forEach((b, j) => { if (i < j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push([i, j]) }))
  return out
}

const plain = (s: string) => s.replace(/[*_`[\]]/g, "").replace(/\s+/g, " ").trim()
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s)

/**
 * The corkboard of one block: its notes, its anchors, its strings, hidden until its view is picked.
 * `fr` writes the relations as declared; otherwise each label is translated.
 */
export function corkHtml(block: string, notes: CorkNote[], anchors: CorkAnchor[], edges: CorkEdge[], fr: boolean): string {
  const l = layout(notes.length + anchors.length, edges)
  const word = (r: Rel) => (fr ? r : REL_EN[r])
  const cellHtml = (i: number) => {
    const r = l.cells[i]!, pos = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`
    if (i < notes.length) {
      const n = notes[i]!
      return `<div class="cnote ${n.kind}" data-i="${i}" data-for="${n.k}" data-key="n:${n.k}" data-title="${escapeHtml(n.title)}" tabindex="0" style="${pos}"><i class="cpin" title="${fr ? "tirer une ficelle" : "draw a string"}"></i><b>${inline(n.title)}</b><span>${escapeHtml(clip(plain(n.excerpt), 150))}</span></div>`
    }
    const a = anchors[i - notes.length]!
    const arrow = a.dir === "out" ? "→" : "←"
    return `<div class="canchor" role="button" tabindex="0" data-i="${i}" data-goto="${a.k}" data-key="a:${a.dir}:${a.k}" data-title="${escapeHtml(a.title)}" style="${pos}" title="${escapeHtml(a.zone + " : " + a.title)}"><i class="cpin" title="${fr ? "tirer une ficelle" : "draw a string"}"></i><small>${arrow} ${escapeHtml(a.zone)}</small><b>${inline(a.title)}</b></div>`
  }
  const pathHtml = (p: Laid["paths"][number]) => {
    const d = "M" + p.pts.map(([x, y]) => `${x},${y}`).join("L")
    const c = REL_COLOR[p.e.rel]
    return `<g class="cstr" data-a="${p.e.from}" data-b="${p.e.to}" data-rel="${p.e.rel}" tabindex="0" style="--c:${c}"><path d="${d}"/><text x="${p.label[0]}" y="${p.label[1]}">${escapeHtml(word(p.e.rel))}</text></g>`
  }
  const legend = [...new Set(edges.map((e) => e.rel))].map((r) => `<span><i style="background:${REL_COLOR[r]}"></i>${escapeHtml(word(r))}</span>`).join("")
  const reset = fr ? "remettre le liège à zéro" : "reset the corkboard"
  // the page draws strings again when notes move or a string is drawn by hand: it gets each relation's colour and word here
  const rels = escapeHtml(JSON.stringify(Object.fromEntries(RELS.map((r) => [r, [REL_COLOR[r], word(r)]]))))
  return `<div class="corkwrap" data-block="${block}" data-n="${notes.length + anchors.length}" data-rels="${rels}" hidden><div class="clegend">${legend}<button type="button" class="creset" title="${reset}">${fr ? "réinitialiser" : "reset"}</button></div><div class="cork" style="width:${l.width}px;height:${l.height}px"><svg class="cstrings" width="${l.width}" height="${l.height}" aria-hidden="true">${l.paths.map(pathHtml).join("")}</svg>${Array.from({ length: notes.length + anchors.length }, (_, i) => cellHtml(i)).join("")}</div></div>`
}

/**
 * One string drawn on the corkboard, as the export writes it: `- on "<title>": links: [{ to: "<title>", rel: "<rel>" }]`,
 * each title and the relation a JSON string, so a title holding a quote still reads back exactly.
 */
export const DREW_LINE = /^- on ("(?:[^"\\]|\\.)*"): links: \[\{ to: ("(?:[^"\\]|\\.)*"), rel: ("(?:[^"\\]|\\.)*") \}\]\s*$/

/** The value of a `- title:` line as YAML reads it: plain, double-quoted or single-quoted. */
function titleOf(raw: string): string {
  const v = raw.trim()
  if (v.startsWith('"')) { try { return JSON.parse(v) as string } catch { return v.slice(1, -1).replace(/\\"/g, '"') } }
  if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'")
  return v
}

/**
 * Folds the strings drawn on a corkboard (the export's "Strings I drew on the corkboard" lines) into the source:
 * each goes into the `links:` of the sticky it was drawn from, so the next build draws it as its own. A string the
 * source already has is skipped. A title the source does not hold, at either end, is reported in `missing`, never
 * guessed; a line the build would refuse (an unknown relation, a sticky tied to itself) is reported in `rejected`
 * and leaves the source untouched, so a fold never turns a board that builds into one that does not.
 */
export function foldStrings(src: string, exported: string): { src: string; folded: number; missing: string[]; rejected: string[] } {
  const lines = src.split("\n"), missing: string[] = [], rejected: string[] = []
  let folded = 0
  // every sticky's `- title:` line inside a board-stickies block, quoted or not
  const titles = () => {
    const at = new Map<string, number>()
    let inBlock = false
    for (let i = 0; i < lines.length; i++) {
      if (/^`{3,}\s*board-stickies\s*$/.test(lines[i]!)) { inBlock = true; continue }
      if (inBlock && /^`{3,}\s*$/.test(lines[i]!)) { inBlock = false; continue }
      const t = inBlock && /^- title:\s*(.*)$/.exec(lines[i]!)
      if (t) { const v = titleOf(t[1]!); if (!at.has(v)) at.set(v, i) }
    }
    return at
  }
  for (const l of exported.split("\n")) {
    const m = DREW_LINE.exec(l)
    if (!m) continue
    let from: string, to: string, rel: string
    try { from = JSON.parse(m[1]!); to = JSON.parse(m[2]!); rel = JSON.parse(m[3]!) } catch { rejected.push(l); continue }
    if (!(RELS as readonly string[]).includes(rel) || from === to) { rejected.push(l); continue }
    const at = titles()
    if (!at.has(to)) { missing.push(to); continue }
    const start = at.get(from)
    if (start === undefined) { missing.push(from); continue }
    // the sticky's own lines run until the next item or the end of the block; a blank line inside a `|` body belongs
    // to the sticky when an indented line follows it, so a multi-paragraph body is never cut in two
    let end = start + 1
    while (end < lines.length && (/^ {2}/.test(lines[end]!) || (lines[end]!.trim() === "" && /^ {2}/.test(lines.slice(end).find((x) => x.trim() !== "") ?? "")))) end++
    const own = lines.slice(start + 1, end)
    const item = `{ to: ${JSON.stringify(to)}, rel: ${JSON.stringify(rel)} }`
    // a link the sticky already has, written quoted or not, in block or flow style
    const unq = (v: string) => v.trim().replace(/^(["'])([\s\S]*)\1$/, "$2")
    const has = own.some((x) => [...x.matchAll(/\{\s*to:\s*("(?:[^"\\]|\\.)*"|[^,}]+?)\s*,\s*rel:\s*("(?:[^"\\]|\\.)*"|[^,}]+?)\s*\}/g)].some((h) => unq(h[1]!) === to && unq(h[2]!) === rel))
    if (has) continue
    const li = own.findIndex((x) => /^ {2}links:/.test(x))
    if (li < 0) lines.splice(end, 0, "  links:", `    - ${item}`)
    else if (/^ {2}links:\s*\[/.test(own[li]!)) {
      // a flow list, on one line or over several: the item goes before its closing bracket
      const close = own.findIndex((x, j) => j >= li && /\]\s*$/.test(x))
      if (close < 0) { rejected.push(l); continue }
      const k = start + 1 + close
      if (lines[k]!.trim() === "]") {
        // the bracket on its own line: the item goes on a line of its own above it, after a comma unless one is there
        const sep = /[,[]\s*$/.test(lines[k - 1]!) ? "" : ", "
        lines.splice(k, 0, `    ${sep}${item}`)
      } else lines[k] = lines[k]!.replace(/\s*\]\s*$/, (/\[\s*\]\s*$/.test(lines[k]!) ? "" : ", ") + item + "]")
    } else { let k = start + 1 + li + 1; while (k < end && /^ {4}/.test(lines[k]!)) k++; lines.splice(k, 0, `    - ${item}`) }
    folded++
  }
  return { src: lines.join("\n"), folded, missing, rejected }
}
