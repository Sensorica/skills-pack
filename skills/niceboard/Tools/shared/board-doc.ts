// toBoardDoc: a board's tree as its board.json document (demo#828, #829; J1 to J4). Pure: no file, no HTML, no
// script; Board.ts passes in what the HTML pass computed (element keys, anchors).
// This module takes only TYPES from board-json.ts, and a type import is erased at build: so a Board.ts build never
// loads effect, which the schema needs and a build does not (with it on the path a tiny build went from 0.12 s to
// 0.33 s, and three tests elsewhere ran out of their 5 s). The schema validates; it is imported by what validates.
import type { Board, Compare, Decision, Segment } from "../Board.ts"
import type { Block, BoardDoc, DecisionBlock } from "./board-json.ts"

export const SCHEMA_ID = "niceboard/board@1" as const

/** What the HTML pass knows and the tree does not: the `data-nk` key and the element id of each drawn node. */
export type BuiltAt = {
  source: string
  html: string
  /** `data-nk` of a segment, a decision card or a sticky, by the object the tree holds. */
  keys: ReadonlyMap<object, string>
  /** The `id` board.html gives the element drawn for that same object, where it has one. */
  anchors: ReadonlyMap<object, string>
}

/** A compare's caption, one wording for board.html's figcaption and board.json's title: its own, else the cards' titles. */
export const compareCaption = (v: Compare): string =>
  v.caption ?? (v.middle ? `${v.left.title} · ${v.middle.title} · ${v.right.title}` : `${v.left.title} ${v.between ?? "vs"} ${v.right.title}`)

const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.trim() ?? ""
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function titleOf(s: Segment): string {
  switch (s.kind) {
    case "mermaid": return /^\s*%%\s*caption:\s*(.+)$/m.exec(s.source)?.[1]?.trim() ?? "diagram"
    case "stickies": return count(s.items.length, "sticky", "stickies")
    case "compare": return compareCaption(s.value)
    case "tally": return s.items.map((t) => t.label).join(", ")
    case "idea": return firstLine(s.value.headline)
    case "sketch": return s.value.hint ?? "sketch wall"
    case "index": return s.value.placeholder ?? count(s.value.items.length, "entry", "entries")
    case "curriculum": return "curriculum"
    default: return s.kind
  }
}

const decision = (d: Decision, id: string, anchor: string): DecisionBlock => ({
  type: "decision",
  id,
  anchor,
  q: d.q,
  context: d.context,
  options: d.options.map((o) => ({ pick: o.pick, effect: o.effect })),
  ...(d.lean === undefined ? {} : { lean: d.lean }),
  ...(d.tick ? { tick: true } : {}),
})

/**
 * The block(s) one segment becomes. `fallback` is the zone's anchor, used where the HTML gives the element no id of
 * its own (board.html is never changed to give it one: J4), and `slot` names the segment by its place when it has no key.
 */
function blocksOf(s: Segment, at: BuiltAt, zone: { id: string; anchor: string }, slot: number): Block[] {
  const key = at.keys.get(s) ?? `${zone.id}/${s.kind}@${slot}`
  const anchor = at.anchors.get(s) ?? zone.anchor
  switch (s.kind) {
    case "markdown": return [{ type: "markdown", id: key, text: s.text }]
    case "decisions": return s.items.map((d, i) => decision(d, at.keys.get(d) ?? `${key}#${i + 1}`, at.anchors.get(d) ?? anchor))
    case "reply": return [{ type: "reply", id: key, anchor, to: s.value.to, ...(s.value.hint ? { hint: s.value.hint } : {}) }]
    default: return [{ type: "placeholder", id: key, anchor, kind: s.kind, title: titleOf(s) }]
  }
}

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "zone"

/** Pure: the same tree parseBoard produced for board.html, never a second parse (J1). */
export function toBoardDoc(b: Board, at: BuiltAt): BoardDoc {
  const hero = { id: "hero", anchor: "top" }
  const seen = new Map<string, number>()
  return {
    schema: SCHEMA_ID,
    source: at.source,
    html: at.html,
    title: b.title,
    lang: /^fr\b/.test(b.lang ?? "") ? "fr" : "en",
    template: b.frontmatter?.template ?? b.frontmatter?.type ?? "brainstorm",
    intro: b.intro.flatMap((s, i) => blocksOf(s, at, hero, i + 1)),
    zones: b.zones.map((z, i) => {
      // the same rule the build keys a zone by, so a block's fallback id and the html's data-nk agree
      const base = slug(z.title), n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      const zone = { id: n > 1 ? `${base}-${n}` : base, anchor: `z${i + 1}` }
      const lede: Block[] = z.lede ? [{ type: "markdown", id: `${zone.id}/lede/1`, text: z.lede }] : []
      return { id: zone.id, anchor: zone.anchor, title: z.title, blocks: [...lede, ...z.segments.flatMap((s, k) => blocksOf(s, at, zone, k + 1))] }
    }),
  }
}
