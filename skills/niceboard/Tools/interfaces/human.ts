/**
 * interfaces/human.ts: the reading a person gets before the code (pm#99, the user 2026-10-26 05:39). The YAML and
 * the schemas suit agents; a person reads tables. Two structured kinds are rendered by the template itself, and
 * each row remembers the code line it came from, so a comment on a row anchors on that line:
 *
 *   a JSON Schema         one row per field: field, type, required, allowed values, description
 *   a policy manifest     a routes table (route, methods, who may, fields an update may change) and a subjects
 *                         table (name, where from)
 *
 * Anything else, or anything more, is the file's own `human:` markdown. A file the template cannot read as either
 * kind and that has no `human:` has no human view, and its code opens by default.
 */
import { escapeHtml, inline } from "../render/RenderMarkdown.ts"

export type Row = { cells: string[]; line: number | null }
export type Table = { caption: string; head: string[]; rows: Row[] }

/** The 1-based line of the first line at or after `from` that names `needle`, or null. */
function lineOf(lines: string[], needle: string | RegExp, from = 0): number | null {
  for (let i = Math.max(0, from); i < lines.length; i++) if (typeof needle === "string" ? lines[i]!.includes(needle) : needle.test(lines[i]!)) return i + 1
  return null
}

const code = (s: unknown) => `<code>${escapeHtml(String(s))}</code>`

function typeOf(s: Record<string, any>): string {
  if ("const" in s) return `${code(JSON.stringify(s.const))} (fixed)`
  if (s.enum) return "one of the values →"
  if (s.type === "array") return `list of ${escapeHtml(String(s.items?.type ?? (s.items?.enum ? "values" : "items")))}`
  if (s.type === "object" && s.additionalProperties && typeof s.additionalProperties === "object") return "map of named entries"
  return escapeHtml(Array.isArray(s.type) ? s.type.map(String).join(" or ") : String(s.type ?? "any"))
}

function allowedOf(s: Record<string, any>): string {
  const out: string[] = []
  if (s.enum) out.push(s.enum.map(code).join(", "))
  if (s.items?.enum) out.push(`each one of ${s.items.enum.map(code).join(", ")}`)
  if (s.pattern) out.push(`matches ${code(s.pattern)}`)
  if (s.items?.pattern) out.push(`each matches ${code(s.items.pattern)}`)
  if (s.propertyNames?.pattern) out.push(`names match ${code(s.propertyNames.pattern)}`)
  if (s.minItems !== undefined) out.push(`at least ${escapeHtml(String(s.minItems))}`)
  if (s.minProperties !== undefined) out.push(`at least ${escapeHtml(String(s.minProperties))} entr${s.minProperties === 1 ? "y" : "ies"}`)
  if (s.additionalProperties === false && s.type === "object") out.push("no other key")
  if (s.uniqueItems) out.push("no repeats")
  return out.join("; ")
}

/** A JSON Schema as one row per field, nested fields named by their path (`routes[].methods`, `subjects.<name>.from`). */
export function schemaTable(text: string): Table | null {
  let schema: any
  try { schema = JSON.parse(text) } catch { return null }
  if (!schema || typeof schema !== "object" || (!schema.$schema && !schema.properties)) return null
  const lines = text.split("\n")
  const rows: Row[] = []
  const walk = (s: any, prefix: string, required: string[], from: number) => {
    for (const [k, v] of Object.entries<any>(s.properties ?? {})) {
      // the key itself (`"k":`), not a mention of it in a required list
      const at = lineOf(lines, new RegExp(`"${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:`), from) ?? null
      const name = prefix + k
      rows.push({ cells: [code(name), typeOf(v), required.includes(k) ? "yes" : "", allowedOf(v), v.description ? inline(v.description) : ""], line: at })
      const next = at ?? from
      if (v.type === "object" && v.properties) walk(v, name + ".", v.required ?? [], next)
      if (v.type === "object" && v.additionalProperties && typeof v.additionalProperties === "object") walk(v.additionalProperties, `${name}.<name>.`, v.additionalProperties.required ?? [], next)
      if (v.type === "array" && v.items?.properties) walk(v.items, `${name}[].`, v.items.required ?? [], next)
    }
  }
  walk(schema, "", schema.required ?? [], 0)
  return rows.length ? { caption: schema.title ? `Fields of ${escapeHtml(schema.title)}` : "Fields", head: ["Field", "Type", "Required", "Allowed values", "Description"], rows } : null
}

/** A policy manifest (subjects and routes) as two tables. */
export function policyTables(text: string): Table[] | null {
  let doc: any
  try { doc = Bun.YAML.parse(text) } catch { return null }
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.routes)) return null
  const lines = text.split("\n")
  const list = (v: unknown) => (Array.isArray(v) ? v.map(code).join(", ") : v === undefined ? "" : code(v))
  const out: Table[] = []
  const routesAt = lineOf(lines, /^routes:/) ?? 0
  out.push({
    caption: "Routes: who may do what",
    head: ["Route", "Methods", "Who may", "Fields an update may change"],
    rows: doc.routes.map((r: any) => ({ cells: [code(r.path ?? "?"), list(r.methods), list(r.allow), r.fields ? list(r.fields) : `<span class="dim">any</span>`], line: lineOf(lines, new RegExp(`path:\\s*(["']?)${String(r.path ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1\\s*$`), routesAt) })),
  })
  if (doc.subjects && typeof doc.subjects === "object") {
    const subjectsAt = lineOf(lines, /^subjects:/) ?? 0
    out.push({
      caption: "Subjects: who a request can be",
      head: ["Name", "Where from"],
      rows: Object.entries<any>(doc.subjects).map(([name, s]) => ({ cells: [code(name), s && typeof s === "object" ? list(s.from) : list(s)], line: lineOf(lines, new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:`), subjectsAt) })),
    })
  }
  return out
}

/** The tables the template renders for a file, by what it is, never by its name alone. */
export function tablesFor(path: string, lang: string, text: string): Table[] {
  if (lang === "json" || path.endsWith(".json")) { const t = schemaTable(text); return t ? [t] : [] }
  if (lang === "yaml" || /\.ya?ml$/.test(path)) return policyTables(text) ?? []
  return []
}

export function tableHtml(t: Table, anchorBase: string): string {
  return `<figure class="htable"><figcaption>${t.caption}</figcaption><div class="tscroll"><table><thead><tr>${t.head.map((h) => `<th scope="col">${h}</th>`).join("")}<th class="cm" aria-label="comment"></th></tr></thead><tbody>${t.rows.map((r) => {
    const anchor = r.line ? `${anchorBase}#R${r.line}` : anchorBase
    return `<tr data-anchor="${escapeHtml(anchor)}"${r.line ? ` data-line="${r.line}"` : ""}>${r.cells.map((c) => `<td>${c}</td>`).join("")}<td class="cm"><button type="button" class="rowc" data-row-comment="${escapeHtml(anchor)}" title="comment on this row${r.line ? ` (code line ${r.line})` : " (the whole file)"}">💬</button></td></tr>`
  }).join("")}</tbody></table></div></figure>`
}
