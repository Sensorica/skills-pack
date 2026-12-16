// What the issues and requirements parsers both read off a `board-questions` item that was settled in the
// source: the line of a field, for an error that names it, and the `picked` option index.

/** The source line of `field` inside the item `id` of a block whose fence is on `fence`, so an error names the line the writer must fix (the fence when the field is not found). */
export function fieldLine(yaml: string, fence: number, id: string, field: string): number {
  let cur = ""
  const at = yaml.split("\n").findIndex((l) => {
    const item = /^- id:\s*(.+?)\s*$/.exec(l)
    if (item) cur = item[1]!.replace(/^["']|["']$/g, "")
    return cur === id && new RegExp(`^\\s+${field}:`).test(l)
  })
  return at < 0 ? fence : fence + 1 + at
}

/** `picked` of a question with `count` options: undefined when absent, the option index when it is one (a number or digits), null when it is anything else. */
export function pickedIndex(value: unknown, count: number): number | undefined | null {
  if (value === undefined || value === null) return undefined
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : NaN
  return Number.isInteger(n) && n >= 0 && n < count ? n : null
}

/** The source line of `field` inside the item at `index` (from 0) of a list block whose items have no id, as a decision card of `board-decisions`; the fence when the field is not found. */
export function itemFieldLine(yaml: string, fence: number, index: number, field: string): number {
  let n = -1
  const at = yaml.split("\n").findIndex((l) => {
    if (/^-\s/.test(l)) n++
    return n === index && new RegExp(`^(?:-\\s+|\\s+)${field}:`).test(l)
  })
  return at < 0 ? fence : fence + 1 + at
}
