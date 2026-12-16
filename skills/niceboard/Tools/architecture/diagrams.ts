/**
 * architecture/diagrams.ts: the C4 diagrams of an architecture page, generated from its components and
 * relations, never written by hand. Each is a Mermaid flowchart whose node ids are the component ids, so
 * the page finds a clicked box's component from the SVG Mermaid draws (`…-flowchart-<id>-<n>`).
 *
 *   context     every system: the people, the externals, the system itself; relations lifted to them
 *   containers  one system's containers inside its boundary, and the systems they talk to
 *   components  one container's components inside its boundary, and what they talk to outside it
 *
 * A relation between two components is drawn on a level as the relation between their ancestors at that
 * level; two relations that land on the same pair of boxes are drawn once, their words joined.
 *
 * A box or an arrow the design adds, changes or removes (`change`) is tagged in its words and carries the class
 * `ch_<change>`, which the maps colour (maps.ts); an arrow's class is set on the drawn SVG, from `edgeChange`.
 */
import type { ArchitectureDoc, Change, ChangeLabels, Component, Kind } from "./parse.ts"

/** All a diagram is drawn from: any page that holds components and relations (an architecture page, a CodeExplain model). */
type Model = Pick<ArchitectureDoc, "components" | "relations"> & { phases?: string[]; changeLabels?: ChangeLabels }

/** drill: a box that opens a deeper diagram (its id → that diagram's id); kinds: the shapes drawn, for the legend;
 * changes: the statuses other than existing drawn on it, for the legend; edgeChange: `from>to` → its status */
export type Diagram = { id: string; title: string; caption: string; source: string; nodes: string[]; edges: [string, string][]; drill: Record<string, string>; kinds: Kind[]; boundary: boolean; changes: Change[]; edgeChange: Record<string, Change>; nodePhase?: Record<string, string>; edgePhase?: Record<string, string> }

/** Mermaid label text: quotes and angle brackets as entities, so no name can break the source. */
/** The word a status is shown as: the board's own (`change-new: planified`), else the stored status. */
export const changeName = (ch: Change, labels: ChangeLabels = {}): string => (ch === "existing" ? ch : labels[ch]) ?? ch

function label(s: string): string {
  return s.replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;").replace(/\n+/g, " ")
}

const SHAPE: Record<Kind, [string, string]> = {
  person: ['(["', '"])'],
  external: ['["', '"]'],
  service: ['["', '"]'],
  store: ['[("', '")]'],
  module: ['[["', '"]]'],
  ui: ['[/"', '"/]'],
}

/** The first sentence of what a component does, whole: the box wraps it. Only a run past a paragraph's worth is cut. */
function oneLine(s?: string): string {
  if (!s) return ""
  const first = s.replace(/\s+/g, " ").split(/(?<=[.;])\s/)[0]!.replace(/[.;]$/, "")
  return first.length > 200 ? first.slice(0, 197).replace(/\s+\S*$/, "") + "…" : first
}

/** A container or component map with more arrows than this is dense (the context, the one map that says who talks
 * to the system, keeps its words): its boxes carry their name and technology but not what they do, and its
 * arrows no words, so the drawing stays small enough to read. The spec beside it, which a
 * click on any box opens, carries every word (R&O and ND containers maps, 2026-11-20: 4725px wide, unreadable at fit). */
export const DENSE_EDGES = 12

/** A C4 box: its name, [technology], and one line of what it does; its kind is a class the page colours. */
function node(c: Component, labels: ChangeLabels = {}, dense = false): string {
  const [open, close] = SHAPE[c.kind]
  const does = dense ? "" : oneLine(c.does)
  const tag = c.change ? `<span class='c4ch'>${label(changeName(c.change, labels))}</span><br/>` : ""
  // an entry point reads as one on every level, without the button: ▶ before its name
  const text = tag + `<b>${c.entry ? "▶ " : ""}${label(c.name)}</b>` + (c.tech ? `<br/><span class='c4t'>[${label(c.tech)}]</span>` : "") + (does ? `<br/><span class='c4d'>${label(does)}</span>` : "")
  return `  ${c.id}${open}${text}${close}:::k_${c.kind}`
}

/** The component's ancestor at a level, or itself when it sits there; undefined above its own level. */
function at(c: Component, level: "system" | "container", byId: Map<string, Component>): Component | undefined {
  let x: Component | undefined = c
  while (x && x.level !== level) {
    if (level === "container" && x.level === "system") return undefined
    x = x.parent ? byId.get(x.parent) : undefined
  }
  return x
}

type Edge = { from: string; to: string; says: string[]; changes: Change[]; phases: string[] }
/** An arrow's status: the one every relation drawn as it shares, else modified; existing is undefined. */
const edgeChangeOf = (e: Edge): Change | undefined => {
  const all = [...new Set(e.changes)]
  const one = all.length === 1 ? all[0] : "modified"
  return one === "existing" ? undefined : one
}

function edgesOf(doc: Model, lift: (c: Component) => Component | undefined): Map<string, Edge> {
  const byId = new Map(doc.components.map((c) => [c.id, c]))
  const out = new Map<string, Edge>()
  for (const r of doc.relations) {
    const a = lift(byId.get(r.from)!), b = lift(byId.get(r.to)!)
    if (!a || !b || a.id === b.id) continue
    const key = `${a.id}>${b.id}`
    const e = out.get(key) ?? { from: a.id, to: b.id, says: [], changes: [], phases: [] }
    // an arrow that says nothing of itself takes a new or removed end's status: it cannot outlive or predate that box
    const ends = [byId.get(r.from)!.change, byId.get(r.to)!.change]
    e.changes.push(r.change ?? (ends.includes("new") ? "new" : ends.includes("removed") ? "removed" : "existing"))
    // its phase likewise: its own, else the phase of the end it cannot outlive or predate
    const end = [byId.get(r.from)!, byId.get(r.to)!].find((c) => c.phase && (c.change === "new" || c.change === "removed"))
    const ph = r.phase ?? end?.phase
    if (ph) e.phases.push(ph)
    // a relation reads as C4 writes it: what it does, then [how]
    const words = [r.says, r.via ? `[${r.via}]` : ""].filter(Boolean).join(" ")
    if (words && !e.says.includes(words)) e.says.push(words)
    out.set(key, e)
  }
  return out
}

function edgeLine(e: Edge, labels: ChangeLabels = {}, dense = false): string {
  // the status is in the words too, so it reads without the colour
  const ch = edgeChangeOf(e)
  // a dense map's arrow carries no words: each label is laid out as a box of its own and pushed the drawing past what
  // fits a column; its status still shows in its line style (changesOf, edgeChange), and every word is in the spec of both its ends
  if (dense) return `  ${e.from} --> ${e.to}`
  const says = [label(e.says.join(" · ")), ch ? `<span class='c4ch'>${label(changeName(ch, labels))}</span>` : ""].filter(Boolean).join(" ")
  return says ? `  ${e.from} -->|"${says}"| ${e.to}` : `  ${e.from} --> ${e.to}`
}

/** `class <id> ch_<change>` for every changed box drawn, after the boxes. */
function changeLines(doc: Model, ids: string[]): string[] {
  const changed = ids.map((id) => doc.components.find((c) => c.id === id)!).filter((c) => c.change)
  // the classes are defined only where a box uses one, so a page with no change draws the same source as before
  return changed.length ? [...new Set(changed.map((c) => c.change))].map((ch) => `  classDef ch_${ch} stroke-width:3px`).concat(changed.map((c) => `  class ${c.id} ch_${c.change}`)) : []
}
/** What a diagram's legend and its drawn arrows need: the statuses present, and each arrow's own; on a page that
 * declares phases, the phase of each box and arrow that has one (an arrow drawn for several relations takes the
 * latest of theirs). */
function changesOf(doc: Model, nodes: string[], edges: Edge[]): Pick<Diagram, "changes" | "edgeChange" | "nodePhase" | "edgePhase"> {
  const edgeChange: Record<string, Change> = {}
  for (const e of edges) { const ch = edgeChangeOf(e); if (ch) edgeChange[`${e.from}>${e.to}`] = ch }
  const seen = new Set<Change>([...nodes.map((id) => doc.components.find((c) => c.id === id)!.change).filter((x): x is Change => !!x), ...Object.values(edgeChange)])
  const out: Pick<Diagram, "changes" | "edgeChange" | "nodePhase" | "edgePhase"> = { changes: (["new", "modified", "removed"] as Change[]).filter((c) => seen.has(c)), edgeChange }
  const order = doc.phases ?? []
  if (!order.length) return out
  const nodePhase: Record<string, string> = {}, edgePhase: Record<string, string> = {}
  for (const id of nodes) { const ph = doc.components.find((c) => c.id === id)!.phase; if (ph) nodePhase[id] = ph }
  for (const e of edges) if (e.phases.length) edgePhase[`${e.from}>${e.to}`] = e.phases.reduce((a, b) => (order.indexOf(b) > order.indexOf(a) ? b : a))
  return { ...out, nodePhase, edgePhase }
}

// every kind is a class, so the page colours it from the theme (architecture.css); Mermaid needs each defined
// the classic look, not the hand-drawn one: C4 reads by solid fills per kind, which hatching hides (pm#71)
const HEAD = (cap: string) => `---\nconfig:\n  look: classic\n---\n%% caption: ${cap}\nflowchart LR\n${(["person", "external", "service", "store", "module", "ui"] as Kind[]).map((k) => `  classDef k_${k} stroke-width:1.5px`).join("\n")}`

/** The deeper diagram each box opens: a system its containers, a container its components. A box drawn as a neighbour,
 * outside the boundary, is the same box and opens the same diagram. */
function drillOf(doc: Model, ids: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const id of ids) {
    const c = doc.components.find((x) => x.id === id)!
    const below = c.level === "system" ? "container" : c.level === "container" ? "component" : null
    if (below && doc.components.some((x) => x.parent === id && x.level === below)) out[id] = `${below === "container" ? "containers" : "components"}-${id}`
  }
  return out
}
const kindsOf = (doc: Model, ids: string[]) => [...new Set(ids.map((id) => doc.components.find((c) => c.id === id)!.kind))]

export function contextDiagram(doc: Model): Diagram {
  const byId = new Map(doc.components.map((c) => [c.id, c]))
  const systems = doc.components.filter((c) => c.level === "system")
  const edges = [...edgesOf(doc, (c) => at(c, "system", byId)).values()]
  const cap = "Context: who and what the system talks to"
  const nodes = systems.map((c) => c.id)
  const source = [HEAD(cap), ...systems.map((c) => node(c, doc.changeLabels)), ...changeLines(doc, nodes), ...edges.map((e) => edgeLine(e, doc.changeLabels))].join("\n")
  return { id: "context", title: "Context", caption: cap, source, nodes, edges: edges.map((e) => [e.from, e.to]), drill: drillOf(doc, nodes), kinds: kindsOf(doc, nodes), boundary: false, ...changesOf(doc, nodes, edges) }
}

/** One system's containers inside its boundary, with the systems outside it that they relate to. */
export function containerDiagram(doc: Model, systemId: string): Diagram | null {
  const byId = new Map(doc.components.map((c) => [c.id, c]))
  const sys = byId.get(systemId)
  const inside = doc.components.filter((c) => c.level === "container" && c.parent === systemId)
  if (!sys || !inside.length) return null
  // a component inside this system is drawn as its container, anything else as its system
  const lift = (c: Component) => (at(c, "system", byId)?.id === systemId ? at(c, "container", byId) : at(c, "system", byId))
  // only what touches a container inside, as on the component level: an arrow between two other systems is the
  // context diagram's business, and drawn here it buried the system's own containers (R&O, ND, 2026-11-20)
  const ins = new Set(inside.map((c) => c.id))
  const edges = [...edgesOf(doc, lift).values()].filter((e) => ins.has(e.from) || ins.has(e.to))
  const outside = [...new Set(edges.flatMap((e) => [e.from, e.to]))].filter((id) => !inside.some((c) => c.id === id)).map((id) => byId.get(id)!)
  const cap = `Containers: inside ${sys.name}`
  const nodes = [...outside, ...inside].map((c) => c.id)
  const dense = edges.length > DENSE_EDGES
  const source = [
    HEAD(cap),
    ...outside.map((c) => node(c, doc.changeLabels, dense)),
    `  subgraph b_${sys.id}["${label(sys.name)}"]`,
    ...inside.map((c) => "  " + node(c, doc.changeLabels, dense)),
    "  end",
    ...changeLines(doc, nodes),
    ...edges.map((e) => edgeLine(e, doc.changeLabels, dense)),
  ].join("\n")
  return { id: `containers-${systemId}`, title: `Containers of ${sys.name}`, caption: cap, source, nodes, edges: edges.map((e) => [e.from, e.to]), drill: drillOf(doc, nodes), kinds: kindsOf(doc, nodes), boundary: true, ...changesOf(doc, nodes, edges) }
}

/** One container's components inside its boundary; anything outside it is drawn as its container when it
 * sits in the same system, else as its system. */
export function componentDiagram(doc: Model, containerId: string): Diagram | null {
  const byId = new Map(doc.components.map((c) => [c.id, c]))
  const box = byId.get(containerId)
  const inside = doc.components.filter((c) => c.level === "component" && c.parent === containerId)
  if (!box || box.level !== "container" || !inside.length) return null
  const lift = (c: Component) => {
    if (c.level === "component" && c.parent === containerId) return c
    return at(c, "system", byId)?.id === box.parent ? at(c, "container", byId) : at(c, "system", byId)
  }
  // only what touches a component inside: the rest of the system is the containers diagram's business
  const ins = new Set(inside.map((c) => c.id))
  const edges = [...edgesOf(doc, lift).values()].filter((e) => ins.has(e.from) || ins.has(e.to))
  const outside = [...new Set(edges.flatMap((e) => [e.from, e.to]))].filter((id) => !inside.some((c) => c.id === id)).map((id) => byId.get(id)!)
  const cap = `Components: inside ${box.name}`
  const nodes = [...outside, ...inside].map((c) => c.id)
  const dense = edges.length > DENSE_EDGES
  const source = [HEAD(cap), ...outside.map((c) => node(c, doc.changeLabels, dense)), `  subgraph b_${box.id}["${label(box.name)}"]`, ...inside.map((c) => "  " + node(c, doc.changeLabels, dense)), "  end", ...changeLines(doc, nodes), ...edges.map((e) => edgeLine(e, doc.changeLabels, dense))].join("\n")
  // the container itself can be drawn as a neighbour (a component that reads its own container): it is the diagram
  // being looked at, so it opens nothing
  return { id: `components-${containerId}`, title: `Components of ${box.name}`, caption: cap, source, nodes, edges: edges.map((e) => [e.from, e.to]),
  drill: drillOf(doc, nodes.filter((id) => id !== containerId)), kinds: kindsOf(doc, nodes), boundary: true, ...changesOf(doc, nodes, edges) }
}

/** Every diagram the page draws: the context, the containers of each system, the components of each container. */
export function diagramsOf(doc: Model): Diagram[] {
  const out = [contextDiagram(doc)]
  for (const s of doc.components.filter((c) => c.level === "system")) { const d = containerDiagram(doc, s.id); if (d) out.push(d) }
  for (const c of doc.components.filter((c) => c.level === "container")) { const d = componentDiagram(doc, c.id); if (d) out.push(d) }
  return out
}
