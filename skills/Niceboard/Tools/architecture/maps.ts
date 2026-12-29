/**
 * architecture/maps.ts: the navigable C4 maps, shared by every template that draws a codebase's structure (the
 * Architecture board, the CodeExplain board). From one model of components and relations it draws every level once
 * (Context, then each system's Containers, then each container's Components, diagrams.ts) and lays each map out as
 * one figure per level, the one it starts on shown, with a breadcrumb, zoom controls and a legend. The runtime that
 * walks them is maps.js, the styles maps.css.
 */
import { diagram } from "../Board.ts"
import { escapeHtml } from "../render/RenderMarkdown.ts"
import type { Change, Component, Relation } from "./parse.ts"
import { type Diagram, componentDiagram, containerDiagram, contextDiagram } from "./diagrams.ts"

/** What the maps are drawn from: the components and the relations between them. */
export type MapModel = { components: Component[]; relations: Relation[] }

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
].join("")
function c4Style(html: string): string {
  return html.replace(/<svg id="([^"]+)"([\s\S]*?)<style>([\s\S]*?)<\/style>/g, (_all, id, mid, css) => {
    const own = css.replace(/[^{}]*\.cluster rect\{[^}]*\}/g, "")
    return `<svg id="${id}"${mid}<style>${own}${C4_RULES(id)}</style>`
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

/** The view of what the design changes, on every map that draws a change: everything, the architecture as it is
 * today (nothing new, no marks), or the change alone (what stays as it is, faded). maps.js keeps them in step. */
const SHOW = `<div class="chgseg" role="group" aria-label="what the maps show"><button type="button" class="btn on" data-show="all" title="today's architecture and what this design changes">all</button><button type="button" class="btn" data-show="now" title="the architecture as it is today: nothing new, no marks">current</button><button type="button" class="btn" data-show="change" title="only what this design adds, changes or removes">change</button></div>`

/** A map: one figure per level, the one it starts on shown; a breadcrumb, zoom controls and a legend. */
export function mapHtml(start: string, levels: Diagram[], parentOf: Map<string, string>, drawn: Map<string, string>): string {
  const legend = (d: Diagram) => `<div class="legend">${d.kinds.map((k) => `<span class="lg"><i class="sw k-${k}"></i>${KIND_NAMES[k]}</span>`).join("")}${d.boundary ? `<span class="lg"><i class="sw bnd"></i>Boundary</span>` : ""}${(d.changes ?? []).map((c) => `<span class="lg lgch"><i class="sw ch-${c}"></i>${CHANGE_NAMES[c]}</span>`).join("")}${Object.keys(d.drill).length ? `<span class="lg hint"><b class="dsw">▸</b>holds more: double-click or ▸</span>` : ""}</div>`
  const changed = levels.some((d) => d.changes?.length)
  return `<section class="map" id="map-${escapeHtml(start)}" data-map data-diagram="${escapeHtml(start)}" data-start="${escapeHtml(start)}"><div class="maphead"><nav class="crumbs" aria-label="diagram levels"></nav>${changed ? SHOW : ""}<div class="mapctl"><button type="button" class="btn" data-z="out" title="zoom out (−)">−</button><button type="button" class="btn" data-z="fit" title="fit to the width (0)">fit</button><button type="button" class="btn" data-z="in" title="zoom in (+)">+</button><button type="button" class="btn zoom" data-zoomer title="open full screen">⤢</button></div></div>
${levels.map((d) => `<div class="lvl" data-lvl="${escapeHtml(d.id)}" data-title="${escapeHtml(d.title)}" data-parent="${escapeHtml(parentOf.get(d.id) ?? "")}" data-drill="${escapeHtml(JSON.stringify(d.drill))}"${d.id === start ? "" : " hidden"}>${markEdges(figCopyOf(drawn.get(d.id)!), d.edges, d.edgeChange ?? {})}${legend(d)}</div>`).join("\n")}
</section>`
}

/** Every level drawn once, and the map that walks them from a starting level: the context opens the page, each
 * system's containers and each container's components open where they explain. */
export function drawMaps(doc: MapModel, noDiagrams: boolean) {
  const systems = doc.components.filter((c) => c.level === "system")
  const containerFigs = systems.map((s) => containerDiagram(doc, s.id)).filter((d): d is Diagram => !!d)
  const componentFig = new Map(doc.components.filter((c) => c.level === "container").map((c) => [c.id, componentDiagram(doc, c.id)] as const).filter((x): x is readonly [string, Diagram] => !!x[1]))
  // every level, each drawn once; a map shows one at a time and walks between them (pm#72)
  const context = contextDiagram(doc)
  const levels = [context, ...containerFigs, ...componentFig.values()]
  const parentOf = new Map<string, string>()
  for (const d of levels) for (const target of Object.values(d.drill)) parentOf.set(target, d.id)
  const drawn = new Map(levels.map((d) => [d.id, diagram(d.source, noDiagrams, false)]))
  const fig = (d: Diagram | null) => (d ? mapHtml(d.id, levels, parentOf, drawn) : "")
  return { context, containerFigs, componentFig, levels, fig }
}
