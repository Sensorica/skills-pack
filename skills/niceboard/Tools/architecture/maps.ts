/**
 * architecture/maps.ts: the navigable C4 maps, shared by every template that draws a codebase's structure (the
 * Architecture board, the CodeExplain board). From one model of components and relations it draws every level once
 * (Context, then each system's Containers, then each container's Components, diagrams.ts) and lays each map out as
 * one figure per level, the one it starts on shown, with a breadcrumb, zoom controls and a legend. The runtime that
 * walks them is maps.js, the styles maps.css.
 */
import { diagram } from "../Board.ts"
import { escapeHtml } from "../render/RenderMarkdown.ts"
import type { Change, ChangeLabels, Component, Relation } from "./parse.ts"
import { type Diagram, changeName, componentDiagram, containerDiagram, contextDiagram } from "./diagrams.ts"

/** What the maps are drawn from: the components and the relations between them. */
export type MapModel = { components: Component[]; relations: Relation[]; phases?: string[]; changeLabels?: ChangeLabels }

const KIND_NAMES: Record<string, string> = { person: "Person", external: "External system", service: "Service", store: "Store", module: "Module", ui: "User interface" }
const CHANGE_NAMES: Record<string, string> = { new: "New in this design", modified: "Modified by this design", removed: "Removed by this design" }
let figCopy = 1000
/** A drawn figure again, with its own ids, so the same level can sit in more than one map. The SVG keeps its
 * natural size (its viewBox), so its text reads at the size it was drawn and the map pans instead of shrinking. */
function figCopyOf(html: string): string {
  const n = /data-fig="(\d+)"/.exec(html)?.[1]
  const m = ++figCopy
  let out = n ? html.replaceAll(`bsvg-${n}-`, `bsvg-${m}-`).replace(`data-fig="${n}"`, `data-fig="${m}"`).replace(`<span class="fn">${n}</span>`, "") : html
  out = out.replace(/<svg id="([^"]+)" width="100%"([^>]*?) style="max-width: [\d.]+px;([^"]*)" viewBox="([\d.\- ]+)"/g, (_all, id, mid, rest, vb) => {
    const [, , w, h] = vb.trim().split(/\s+/).map(Number)
    return `<svg id="${id}" width="${Math.ceil(w)}" height="${Math.ceil(h)}"${mid} style="${rest.trim()}" viewBox="${vb}"`
  })
  return c4Style(out)
}

/** The C4 colours, written into each SVG's own <style> so they win over Mermaid's theme fills wherever the SVG
 * is drawn (the user's Chrome, a capture, the viewer's copy); the colours still come from the page's theme
 * variables, which the inline SVG inherits. Mermaid's own cluster and node fills are removed first. */
const C4_RULES = (id: string) => [
  `#${id} .cluster rect{fill:transparent!important;stroke:var(--dim)!important;stroke-dasharray:7 5!important;stroke-width:1.5px!important}`,
  `#${id} .k_person :is(path,rect,circle,polygon,ellipse){fill:color-mix(in srgb,var(--accent) 48%,var(--panel))!important;stroke:var(--accent)!important;stroke-width:2px!important}`,
  // in dark the accent is the light end of the mix, and at 48% it lifted a person's box until its --ink label fell to
  // as low as 4.06:1 on the tightest project theme; 36% keeps it the strongest box and its label above 4.5:1 on every theme
  `html.dark #${id} .k_person :is(path,rect,circle,polygon,ellipse){fill:color-mix(in srgb,var(--accent) 36%,var(--panel))!important}`,
  `#${id} :is(.k_service,.k_module,.k_ui,.k_store) :is(path,rect,polygon,ellipse){fill:color-mix(in srgb,var(--accent) 26%,var(--panel))!important;stroke:var(--accent)!important;stroke-width:1.5px!important}`,
  `#${id} .k_external :is(path,rect,polygon){fill:color-mix(in srgb,var(--dim) 32%,var(--panel))!important;stroke:var(--dim)!important;stroke-dasharray:6 4!important}`,
  // the edges, the arrowheads and the label lines Mermaid otherwise paints #333 on any theme
  `#${id} .flowchart-link{stroke:var(--dim)!important}`,
  `#${id} .marker :is(path,polygon,circle){fill:var(--dim)!important;stroke:var(--dim)!important}`,
  // a description sits on its box's tinted fill, where --dim fell to 2.4:1 in light and 3.9:1 in dark: it takes --ink,
  // and the title stays apart by its weight
  `#${id} :is(.c4t,.labelBkg,.c4d){color:var(--ink)!important}`,
  // what the design changes (#235): a new box outlined in --ok, a modified one in --warn and dashed long, a removed one
  // ghosted, dashed short in --bad and struck; arrows the same. The current-only view (body.show-now) drops the marks
  ...([["new", "var(--ok)", "none"], ["modified", "var(--warn)", "10 3"], ["removed", "var(--bad)", "4 3"]] as const).flatMap(([ch, ink, dash]) => [
    `body:not(.show-now) #${id} g.ch_${ch} :is(path,rect,circle,polygon,ellipse):not(.drillb *){stroke:${ink}!important;stroke-width:3px!important;stroke-dasharray:${dash}!important}`,
    `body:not(.show-now) #${id} path.ch_${ch}{stroke:${ink}!important;stroke-width:2.5px!important;stroke-dasharray:${dash}!important}`,
    // a chip's ground leans a fifth toward --ink, away from its --bg text in either theme: --warn alone gave 4.05:1
    `#${id} .c4ch.c-${ch},#${id} g.ch_${ch} .c4ch{background:color-mix(in srgb,${ink} 80%,var(--ink))!important;color:var(--bg)!important}`,
  ]),
  `#${id} .c4ch{display:inline-block;padding:0 .35em;border-radius:3px;font-size:.7em;font-weight:700;letter-spacing:.05em;text-transform:uppercase;line-height:1.5}`,
  `body:not(.show-now) #${id} g.ch_removed{opacity:.6}body:not(.show-now) #${id} g.ch_removed .nodeLabel b{text-decoration:line-through}`,
  `body.show-now #${id} .c4ch{display:none!important}`,
  // last, so a ringed box outranks its kind's outline
  `#${id} g.sel :is(path,rect,circle,polygon,ellipse):not(.drillb *){stroke:var(--warn)!important;stroke-width:4px!important;stroke-dasharray:none!important}`,
  // its glow is an SVG filter that states its own region (glowDefs); the pulse swaps to the wider one at its peak
  `#${id} g.sel{filter:url(#${id}-glow)}`,
  `#${id} g.sel:focus-visible{filter:url(#${id}-glow) drop-shadow(0 0 3px var(--accent))}`,
  `@keyframes selpulse-${id}{50%{filter:url(#${id}-glowpeak)}}`,
  `@media (prefers-reduced-motion:no-preference){#${id} g.sel{animation:selpulse-${id} 1.2s ease-out 2}}`,
].join("")

/**
 * The glow of a ringed box, as two SVG filters of the diagram (`<id>-glow`, and `<id>-glowpeak` for the top of the pulse).
 * A CSS `drop-shadow()` on a `<g>` is clipped by the browser to a box a few pixels wider than the element, so the halo
 * ended in a square frame. A filter states its own region, here a good deal wider than the box on
 * every side. The colour is read from the page's `--warn` through `style`, where a custom property resolves.
 */
const glowDefs = (id: string) => {
  const f = (name: string, region: string, near: number, far: number) =>
    `<filter id="${id}-${name}" ${region} color-interpolation-filters="sRGB">` +
    `<feDropShadow dx="0" dy="0" stdDeviation="${near}" style="flood-color:var(--warn,#e0a000)"/>` +
    `<feDropShadow dx="0" dy="0" stdDeviation="${far}" style="flood-color:var(--warn,#e0a000)"/></filter>`
  return `<defs>${f("glow", 'x="-40%" y="-70%" width="180%" height="240%"', 1, 4)}${f("glowpeak", 'x="-80%" y="-120%" width="260%" height="340%"', 2, 11)}</defs>`
}
function c4Style(html: string): string {
  return html.replace(/<svg id="([^"]+)"([\s\S]*?)<style>([\s\S]*?)<\/style>/g, (_all, id, mid, css) => {
    const own = css.replace(/[^{}]*\.cluster rect\{[^}]*\}/g, "")
    return `<svg id="${id}"${mid}<style>${own}${C4_RULES(id)}</style>${glowDefs(id)}`
  })
}

/** The drawn arrows the design changes carry `ch_<change>`, on the path and on its label. Mermaid draws the arrows
 * in source order, which is the diagram's `edges` order, so the n-th arrow of each SVG is `edges[n]`; the arrow's own
 * name (`L_<from>_<to>_<n>`) is not used, since `web_app → db` and `web → app_db` share it. A label is drawn only for
 * an arrow with words, so a label is paired with its path through the `data-id` both carry, the k-th label of an id
 * with the k-th path of that id, never by counting labels. */
export function markEdges(html: string, edges: [string, string][], edgeChange: Record<string, Change>): string {
  if (!Object.keys(edgeChange).length) return html
  const at = (i: number) => { const e = edges[i]; return e ? edgeChange[`${e[0]}>${e[1]}`] : undefined }
  return html.replace(/<svg[\s\S]*?<\/svg>/g, (svg) => {
    let p = 0
    const byId = new Map<string, (Change | undefined)[]>()
    const marked = svg.replace(/<path [^>]*\bdata-edge="true"[^>]*>/g, (m) => {
      const ch = at(p++), id = /\bdata-id="([^"]*)"/.exec(m)?.[1]
      if (id !== undefined) byId.set(id, [...(byId.get(id) ?? []), ch])
      return ch ? m.replace(' class="', ` class="ch_${ch} `) : m
    })
    return marked.replace(/<g class="label"( data-id="([^"]*)")/g, (m, attr, id) => { const ch = byId.get(id)?.shift(); return ch ? `<g class="label ch_${ch}"${attr}` : m })
  })
}

/** A status in the legend: its own words when the board renamed it ("Planified"), else the standing phrase. */
const legendName = (c: Change, labels: ChangeLabels) => (labels[c as keyof ChangeLabels] ? escapeHtml(labels[c as keyof ChangeLabels]!.replace(/^./, (x) => x.toUpperCase())) : CHANGE_NAMES[c])

/** On a page that declares phases, every box and arrow a phase brings about carries `data-ph` (the phase's index in
 * the frontmatter's order) and `data-pc` (what it does then: new, modified, removed); maps.js shows the architecture
 * as it stands after any phase from them. An arrow's label carries the same, paired with its path as markEdges pairs
 * them. A page with no phases is left as it is. */
export function markPhases(html: string, d: Diagram, doc: MapModel): string {
  const order = doc.phases ?? []
  const np = d.nodePhase ?? {}, ep = d.edgePhase ?? {}
  if (!order.length || (!Object.keys(np).length && !Object.keys(ep).length)) return html
  const attrs = (ph: string, ch: Change | undefined) => ` data-ph="${order.indexOf(ph)}" data-pc="${ch ?? "existing"}"`
  const changeOf = (id: string) => doc.components.find((c) => c.id === id)?.change
  return html.replace(/<svg[\s\S]*?<\/svg>/g, (svg) => {
    let p = 0
    const byId = new Map<string, string[]>()
    const at = (tag: string, a: string) => tag.replace(/\s*\/?>$/, (end) => a + end)
    let out = svg.replace(/<g [^>]*?id="[^"]*-flowchart-([A-Za-z][A-Za-z0-9_]*)-\d+"[^>]*>/g, (m, id) => (np[id] ? at(m, attrs(np[id]!, changeOf(id))) : m))
    out = out.replace(/<path [^>]*\bdata-edge="true"[^>]*>/g, (m) => {
      const e = d.edges[p++], key = e ? `${e[0]}>${e[1]}` : "", ph = ep[key], id = /\bdata-id="([^"]*)"/.exec(m)?.[1]
      const a = ph ? attrs(ph, d.edgeChange[key]) : ""
      if (id !== undefined) byId.set(id, [...(byId.get(id) ?? []), a])
      return a ? at(m, a) : m
    })
    return out.replace(/<g class="label([^"]*)"( data-id="([^"]*)")/g, (m, cls, attr, id) => { const a = byId.get(id)?.shift(); return a ? `<g class="label${cls}"${attr}${a}` : m })
  })
}

/** The view of what the design changes, on every map that draws a change: everything, the architecture as it is
 * today (nothing new, no marks), or the change alone (what stays as it is, faded). maps.js keeps them in step. */
const showBar = (labels: ChangeLabels) => `<div class="chgseg" role="group" aria-label="what the maps show"><button type="button" class="btn on" data-show="all" title="today's architecture and what this design changes">all</button><button type="button" class="btn" data-show="now" title="the architecture as it is today: nothing ${escapeHtml(changeName("new", labels))}, no marks">current</button><button type="button" class="btn" data-show="change" title="only what this design adds, changes or removes">change</button></div>`

/** The layer control, on a page that declares phases and tags something with one (frontmatter `phases:`): **all phases**
 * draws the design whole, as a page without phases does; a phase's name shows the architecture as it stands after it,
 * every earlier phase included, its own changes marked; each later phase's box toggles its layer on or off over the
 * base, to compare. One state for the whole page, the maps and the Specification alike (maps.js). No phase, no bar. */
export function phaseBar(doc: MapModel, lang: "en" | "fr" = "en"): string {
  const order = doc.phases ?? []
  if (!order.length || ![...doc.components, ...doc.relations].some((x) => x.phase)) return ""
  const fr = lang === "fr"
  const all = `<button type="button" class="btn phpick on" data-phase="all" aria-pressed="true" title="${fr ? "toutes les phases à la fois, comme le dessin les montre" : "every phase at once, as the design draws it"}">${fr ? "toutes les phases" : "all phases"}</button>`
  const one = (ph: string, i: number) => `<span class="phc"><button type="button" class="btn phpick" data-phase="${i}" aria-pressed="false" title="${escapeHtml(fr ? `l'architecture telle qu'elle est après ${ph}, ses changements marqués` : `the architecture as it stands after ${ph}, its changes marked`)}">${escapeHtml(ph)}</button>${i ? `<label class="phon" title="${escapeHtml(fr ? `afficher ou masquer la couche de ${ph}` : `show or hide ${ph}'s layer`)}"><input type="checkbox" data-phon="${i}" checked aria-label="${escapeHtml(fr ? `couche ${ph}` : `${ph}'s layer`)}"></label>` : ""}</span>`
  return `<div class="phbar" role="group" aria-label="${fr ? "phases" : "phases"}" data-phases="${escapeHtml(JSON.stringify(order))}"><span class="phlab">${fr ? "phases" : "phases"}</span>${all}${order.map(one).join("")}</div>`
}

/** The button that rings every entry point, on a page whose model marks one; the page's
 * runtime (architecture.js) rings them through ⊙ and clears them on a second click. No entry, no button. */
export function entryButton(components: Component[], lang: "en" | "fr"): string {
  const ids = components.filter((c) => c.entry).map((c) => c.id)
  if (!ids.length) return ""
  const fr = lang === "fr"
  const what = fr ? "les points d'entrée" : "the entry points"
  const title = fr ? "mettre en évidence les points d'entrée sur les diagrammes" : "ring the entry points on the diagrams"
  return `<button type="button" class="btn entrybtn" data-entry="${escapeHtml(ids.join(","))}" data-what="${escapeHtml(what)}" aria-pressed="false" title="${escapeHtml(title)}">▶ ${fr ? "points d'entrée" : "entry points"}</button>`
}

/** A level's legend: one swatch per shape it draws, the changes it shows (in the board's words, `change-new`), and the
 * drill hint. */
const legendOf = (d: Diagram, labels: ChangeLabels = {}) => `<div class="legend">${d.kinds.map((k) => `<span class="lg"><i class="sw k-${k}"></i>${KIND_NAMES[k]}</span>`).join("")}${d.boundary ? `<span class="lg"><i class="sw bnd"></i>Boundary</span>` : ""}${(d.changes ?? []).map((c) => `<span class="lg lgch"><i class="sw ch-${c}"></i>${legendName(c, labels)}</span>`).join("")}${Object.keys(d.drill).length ? `<span class="lg hint"><b class="dsw">▸</b>holds more: double-click or ▸</span>` : ""}</div>`

/**
 * Every level drawn once on the page, by reference: one `<template class="lvlsrc" data-of="<level>">` each, which a
 * map's slot for that level is filled from when it is shown (maps.js), under ids of its own. Every map holds every
 * level, so copying each level into each map grew the page with the square of the level count: 22.6 MB at 11 levels
 * for the R&O frontend board, 102 MB at 23. A template is inert: what it holds is neither styled nor laid
 * out, so the page carries no live SVG until a map shows one.
 */
export function levelStore(levels: Diagram[], drawn: Map<string, string>, parentOf: Map<string, string>, doc: MapModel = { components: [], relations: [] }): string {
  return `<div class="lvlstore" hidden>${levels.map((d) => `<template class="lvlsrc" data-of="${escapeHtml(d.id)}" ${slotAttrs(d, parentOf)}>${markPhases(markEdges(figCopyOf(drawn.get(d.id)!), d.edges, d.edgeChange ?? {}), d, doc)}${legendOf(d, doc.changeLabels)}</template>`).join("")}</div>`
}

/** What a map's slot for a level says of it: its id, title, parent and what its boxes open. */
const slotAttrs = (d: Diagram, parentOf: Map<string, string>) => `data-lvl="${escapeHtml(d.id)}" data-title="${escapeHtml(d.title)}" data-parent="${escapeHtml(parentOf.get(d.id) ?? "")}" data-drill="${escapeHtml(JSON.stringify(d.drill))}"`

/** A map: the slot of the level it starts on, filled from the level store when shown; maps.js adds a slot for every
 * other level from the store, so a map's size does not grow with the level count either. A breadcrumb, zoom controls
 * and a legend. */
export function mapHtml(start: string, levels: Diagram[], parentOf: Map<string, string>, entry = "", bar = "", labels: ChangeLabels = {}): string {
  const changed = levels.some((d) => d.changes?.length)
  return `<section class="map" id="map-${escapeHtml(start)}" data-map data-diagram="${escapeHtml(start)}" data-start="${escapeHtml(start)}"><div class="maphead"><nav class="crumbs" aria-label="diagram levels"></nav>${changed ? showBar(labels) : ""}${entry}<div class="mapctl"><button type="button" class="btn" data-z="out" title="zoom out (−)">−</button><button type="button" class="btn" data-z="fit" title="fit to the width (0)">fit</button><button type="button" class="btn" data-z="in" title="zoom in (+)">+</button><button type="button" class="btn zoom" data-zoomer title="open full screen">⤢</button></div></div>${bar}
${levels.filter((d) => d.id === start).map((d) => `<div class="lvl" ${slotAttrs(d, parentOf)}></div>`).join("")}
</section>`
}

/** Every level drawn once, and the map that walks them from a starting level: the context opens the page, each
 * system's containers and each container's components open where they explain. `entries` puts the entry points'
 * button in each map's head, in the page's language. `store` is the levels' drawings, which the page carries once,
 * outside any section a panel copies. */
export function drawMaps(doc: MapModel, noDiagrams: boolean, entries?: { lang: "en" | "fr" }) {
  const systems = doc.components.filter((c) => c.level === "system")
  const containerFigs = systems.map((s) => containerDiagram(doc, s.id)).filter((d): d is Diagram => !!d)
  const componentFig = new Map(doc.components.filter((c) => c.level === "container").map((c) => [c.id, componentDiagram(doc, c.id)] as const).filter((x): x is readonly [string, Diagram] => !!x[1]))
  // every level, each drawn once; a map shows one at a time and walks between them (pm#72)
  const context = contextDiagram(doc)
  const levels = [context, ...containerFigs, ...componentFig.values()]
  const parentOf = new Map<string, string>()
  // the first level to hold a box is its parent: levels run context, containers, components, so a neighbour that
  // links to a box never takes the place of the level the box sits in
  for (const d of levels) for (const target of Object.values(d.drill)) if (!parentOf.has(target)) parentOf.set(target, d.id)
  const drawn = new Map(levels.map((d) => [d.id, diagram(d.source, noDiagrams, false)]))
  // the entry points' button sits in every map's head, on a template that asks for it (the Architecture board)
  const entry = entries ? entryButton(doc.components, entries.lang) : ""
  const bar = phaseBar(doc, entries?.lang)
  const fig = (d: Diagram | null) => (d ? mapHtml(d.id, levels, parentOf, entry, bar, doc.changeLabels) : "")
  return { context, containerFigs, componentFig, levels, fig, store: levelStore(levels, drawn, parentOf, doc), bar }
}
