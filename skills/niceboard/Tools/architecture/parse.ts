/**
 * architecture/parse.ts: an architecture source, read as the model an Architecture Niceboard renders.
 *
 * The source is ordinary markdown with `template: architecture` in its frontmatter. `# Title` names the
 * page, prose before the first `##` is the hero, and every `## Heading` is a section whose prose renders
 * as markdown. Two fenced blocks carry the model the diagrams are generated from:
 *
 *   ```board-components   id, name, level (system, container, component), parent, kind (person,
 *                         external, service, store, module, ui), tech, does, satisfies, code, change, entry, links
 *   ```board-relations    from, to, says, via, change
 *
 * `change` says what the design does to a box or an arrow: `existing` (the default, it is there today), `new`,
 * `modified` or `removed`; the maps draw each apart and the spec says it in words.
 *
 * `phase` names the step of the design that brings a box, an arrow or an interface about, one of the ordered labels
 * declared in the frontmatter (`phases: today, U1, U2`). A box or an arrow with a phase and no `change` is `new` in it.
 * The maps and the Specification then show the architecture as it stands after any phase; a page with no `phases:`
 * draws as before, and a `phase` on it fails the build.
 *
 * `entry` marks a box where the system is entered: `true`, or a short text naming who enters there
 * (`entry: adoptant`). The maps draw ▶ before its name and a button in each map's head rings them all.
 *
 * Every diagram on the page is generated from these two blocks, so a box without its spec cannot exist,
 * and a relation or a parent naming a component the page does not have fails the build.
 *
 *   ```board-adrs         id, title, context, options (each pick and effect), lean, why, consequences,
 *                         satisfies, touches (component ids), picked (the option the user chose, once folded)
 *
 *   ```board-interfaces   id, component, kind (route, function, event, config, type), lang, signature,
 *                         contract, satisfies: drawn in its component's Specification section
 *
 * `links` is a list of `{ label, url }`, each url an http(s) address or a site-relative `/path`: the pages that
 * explain a box, an arrow or an interface (an issue, a design note, a published doc), listed in its spec.
 * `repo: <owner>/<name>` with `sha:` in the frontmatter makes every `code` ref a link to that file at that commit on GitHub.
 *
 *   ```board-threads      on (adr:<id>, c:<id>, if:<id>), to, text, revised: Claude's answers in the
 *                         threads of a decision, a component or an interface (shared/threads.ts)
 *
 * `board-annexe` items each name the test that executes them (`test:`, a repo path, required); the page lists
 * them as live once that file exists, pending until then (SoftwareDesign § The Executable Annexe, pm#86).
 */
import { parseYaml } from "../Board.ts"
import { isAbsolute } from "node:path"
import { parseThreadAnswers, ThreadsError, type ThreadAnswers } from "../shared/threads.ts"

export const LEVELS = ["system", "container", "component"] as const
export type Level = (typeof LEVELS)[number]
export const KINDS = ["person", "external", "service", "store", "module", "ui"] as const
export type Kind = (typeof KINDS)[number]

export const CHANGES = ["existing", "new", "modified", "removed"] as const
export type Change = (typeof CHANGES)[number]
/** The words a board shows for a status in place of `new`, `modified` or `removed`, from the frontmatter keys `change-new`,
 * `change-modified` and `change-removed`. The stored `change:` values never change; only what the page says does. */
export type ChangeLabels = Partial<Record<Exclude<Change, "existing">, string>>
export function changeLabelsOf(frontmatter: Record<string, string>): ChangeLabels {
  const out: ChangeLabels = {}
  for (const ch of ["new", "modified", "removed"] as const) {
    const v = frontmatter[`change-${ch}`]?.trim()
    if (v) out[ch] = v
  }
  return out
}
/** a page that explains an item, listed in its spec: an http(s) address or a site-relative `/path` */
export type Link = { label: string; url: string }
export type Component = { id: string; name: string; level: Level; parent?: string; kind: Kind; tech?: string; does?: string; satisfies: string[]; code: string[]; change?: Change; entry?: true | string; phase?: string; links?: Link[] }
export type Relation = { from: string; to: string; says?: string; via?: string; change?: Change; phase?: string; links?: Link[] }
/** the anchor of a thread on an architecture board: a decision, a component, an interface */
export const ANCHOR = { adr: (id: string) => `adr:${id}`, component: (id: string) => `c:${id}`, iface: (id: string) => `if:${id}` }
export const IFACE_KINDS = ["route", "function", "event", "config", "type"] as const
/** the languages a signature may be highlighted in, each with the file extension the highlighter keys on */
export const LANGS: Record<string, string> = { typescript: "ts", javascript: "js", yaml: "yaml", json: "json", rust: "rs", php: "php", bash: "sh", toml: "toml", sql: "sql", python: "py", go: "go", graphql: "graphql" }
export type Interface = { id: string; component: string; kind: (typeof IFACE_KINDS)[number]; lang: string; signature: string; contract?: string; satisfies: string[]; phase?: string; links?: Link[] }
export type Adr = { id: string; title: string; context?: string; options: { pick: string; effect?: string }[]; lean?: number; why?: string; consequences?: string; satisfies: string[]; touches: string[]; picked?: number }
export type Part = { kind: "markdown"; text: string } | { kind: "mermaid"; source: string } | { kind: "map" } | { kind: "later"; block: string; count: number } | { kind: "adrs"; ids: string[] }
export type Section = { id: string; title: string; parts: Part[] }
export type ArchitectureDoc = {
  frontmatter: Record<string, string>
  title: string
  lang: "en" | "fr"
  /** the design's steps in order (frontmatter `phases:`), empty when the page declares none */
  phases: string[]
  intro: Part[]
  sections: Section[]
  components: Component[]
  relations: Relation[]
  adrs: Adr[]
  interfaces: Interface[]
  /** Claude's answers in the threads, by anchor (ANCHOR) */
  threads: ThreadAnswers
  /** blocks of later slices, kept as parsed YAML until they are drawn */
  later: Record<string, unknown[]>
}

export class ArchitectureError extends Error {}

const COMPONENT_FIELDS = ["id", "name", "level", "parent", "kind", "tech", "does", "satisfies", "code", "change", "entry", "phase", "links"]
const RELATION_FIELDS = ["from", "to", "says", "via", "change", "phase", "links"]
const ADR_FIELDS = ["id", "title", "context", "options", "lean", "why", "consequences", "satisfies", "touches", "picked"]
const IFACE_FIELDS = ["id", "component", "kind", "lang", "signature", "contract", "satisfies", "phase", "links"]
const LATER = ["annexe"]
const REFUSED = ["stickies", "decisions", "compare", "idea", "sketch", "reply", "index", "requirements", "questions"]
// a component id is a Mermaid node id: plain, and never one of the words a flowchart reserves
const ID = /^[A-Za-z][A-Za-z0-9_]*$/
const RESERVED = new Set(["end", "graph", "subgraph", "flowchart", "style", "class", "classDef", "click", "linkStyle", "default"])

function fail(block: string, line: number, why: string): never {
  throw new ArchitectureError(`board-${block} at line ${line}: ${why}`)
}

function text(o: Record<string, unknown>, k: string, block: string, line: number, at: string, required: boolean): string | undefined {
  const v = o[k]
  if (v === undefined || v === null || v === "") {
    if (required) fail(block, line, `${at}: ${k} is required`)
    return undefined
  }
  if (typeof v !== "string" && typeof v !== "number") fail(block, line, `${at}: ${k} must be text`)
  return String(v).trim()
}

function strings(o: Record<string, unknown>, k: string, block: string, line: number, at: string): string[] {
  const v = o[k]
  if (v === undefined || v === null) return []
  const list = typeof v === "string" ? [v] : v
  if (!Array.isArray(list) || list.some((x) => typeof x !== "string" && typeof x !== "number")) fail(block, line, `${at}: ${k} must be a list of text`)
  return list.map((x) => String(x).trim()).filter(Boolean)
}

function items(data: unknown, block: string, line: number, fields: string[]): Record<string, unknown>[] {
  if (!Array.isArray(data) || !data.length) fail(block, line, "the block must be a non-empty YAML list")
  return data.map((raw, i) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(block, line, `item ${i + 1} must be a mapping`)
    const unknown = Object.keys(raw).filter((k) => !fields.includes(k))
    if (unknown.length) fail(block, line, `item ${i + 1}: unknown field ${unknown.map((k) => `\`${k}\``).join(", ")} (fields: ${fields.join(", ")})`)
    return raw as Record<string, unknown>
  })
}

/** Whether a link may be published: http(s) to a host that is not this machine, or a path from the site's root, never
 * `file:`, a loopback address or a `..` step. */
export function linkUrlOk(url: string): boolean {
  // a `..` step is refused as the browser reads it: percent-encoded dots decode to the same step
  const steps = (path: string) => { try { return decodeURIComponent(path).split(/[/\\]/).includes("..") } catch { return true } }
  if (/^\/(?!\/)/.test(url)) return !steps(url.split(/[?#]/)[0]!)
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false
  // this machine by any of its names: localhost (a trailing dot too), a loopback or unspecified address, IPv4 or IPv6
  const host = u.hostname.toLowerCase().replace(/\.$/, "")
  if (host === "localhost" || host.endsWith(".localhost") || /^127\./.test(host) || host === "0.0.0.0") return false
  if (/^\[(::1?|::ffff:(127\.|0\.0\.0\.0|7f)[^\]]*|0*:)/.test(host)) return false
  return !steps(u.pathname) && !steps(url.split(/[?#]/)[0]!)
}

function linksOf(o: Record<string, unknown>, block: string, line: number, at: string): Link[] | undefined {
  const v = o.links
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v) || !v.length) fail(block, line, `${at}: links must be a non-empty list of label and url`)
  return v.map((x, i) => {
    if (!x || typeof x !== "object" || Array.isArray(x)) fail(block, line, `${at}: link ${i + 1} must be a mapping of label and url`)
    const bad = Object.keys(x).filter((f) => f !== "label" && f !== "url")
    if (bad.length) fail(block, line, `${at}: link ${i + 1}: unknown field \`${bad[0]}\` (fields: label, url)`)
    const label = text(x as Record<string, unknown>, "label", block, line, `${at} link ${i + 1}`, true)!
    const url = text(x as Record<string, unknown>, "url", block, line, `${at} link ${i + 1}`, true)!
    if (!linkUrlOk(url)) fail(block, line, `${at}: link ${i + 1}: url \`${url}\` must be an http(s) address that is not this machine, or a site-relative /path, with no ..`)
    return { label, url }
  })
}

/** `change`, when given: one of CHANGES; `existing` is the default and is not stored. */
function changeOf(o: Record<string, unknown>, block: string, line: number, at: string): Change | undefined {
  const v = text(o, "change", block, line, at, false)?.toLowerCase()
  if (v === undefined) return undefined
  if (!(CHANGES as readonly string[]).includes(v)) fail(block, line, `${at}: change must be one of ${CHANGES.join(", ")}`)
  return v === "existing" ? undefined : (v as Change)
}

/** The frontmatter's `phases:`: ordered labels, comma separated, each once. */
export function phasesOf(v: string | undefined): string[] {
  const out = (v ?? "").split(",").map((x) => x.trim()).filter(Boolean)
  const twice = out.find((x, i) => out.indexOf(x) !== i)
  if (twice) throw new ArchitectureError(`frontmatter phases: ${twice} is named twice`)
  return out
}

/** `phase`, when given: one of the page's declared phases. */
function phaseOf(o: Record<string, unknown>, phases: string[], block: string, line: number, at: string): string | undefined {
  const v = text(o, "phase", block, line, at, false)
  if (v === undefined) return undefined
  if (!phases.length) fail(block, line, `${at}: phase ${v} needs the phases the page declares, in its frontmatter (phases: today, U1, U2)`)
  if (!phases.includes(v)) fail(block, line, `${at}: phase must be one of ${phases.join(", ")}`)
  return v
}

/** `entry`, when given: true, or a short text naming who enters there; false or absent is no entry point. */
function entryOf(o: Record<string, unknown>, block: string, line: number, at: string): true | string | undefined {
  const v = o.entry
  if (v === undefined || v === null || v === false) return undefined
  if (v === true) return true
  if (typeof v === "string" && v.trim()) return v.trim()
  fail(block, line, `${at}: entry must be true or a short text naming who enters there`)
}

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section"
}

export function parseArchitecture(src: string): ArchitectureDoc {
  let body = src
  let offset = 0
  const frontmatter: Record<string, string> = {}
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  if (fm) {
    for (const l of fm[1]!.split("\n")) {
      const kv = /^([\w-]+):\s*(.*)$/.exec(l)
      if (kv) frontmatter[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, "").trim()
    }
    body = src.slice(fm[0].length)
    offset = fm[0].split("\n").length - 1
  }
  const lines = body.split("\n")
  const phases = phasesOf(frontmatter.phases)
  const components: Component[] = []
  const relations: { r: Relation; line: number }[] = []
  const parents: { c: Component; line: number }[] = []
  const later: Record<string, unknown[]> = {}
  const adrs: { a: Adr; line: number }[] = []
  const ifaces: { i: Interface; line: number }[] = []
  const threadBlocks: { data: unknown; line: number }[] = []
  const sections: Section[] = []
  const intro: Part[] = []
  let title = ""
  let parts = intro
  let plain: string[] = []
  let mapPlaced = false
  const flush = () => {
    if (plain.join("").trim()) parts.push({ kind: "markdown", text: plain.join("\n").trim() })
    plain = []
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const line = offset + i + 1
    const h1 = /^#\s+(.+)$/.exec(l)
    if (h1 && !title) { title = h1[1]!.trim(); continue }
    const h2 = /^##\s+(.+?)\s*$/.exec(l)
    if (h2) {
      flush()
      const t = h2[1]!.trim()
      const base = slugify(t)
      let id = base
      for (let n = 2; sections.some((s) => s.id === id); n++) id = `${base}-${n}`
      sections.push({ id, title: t, parts: [] })
      parts = sections.at(-1)!.parts
      continue
    }
    const fence = /^(`{3,}|~{3,})\s*([\w-]+)?\s*$/.exec(l)
    if (!fence) { plain.push(l); continue }
    const lang = fence[2] ?? ""
    const start = i
    const inner: string[] = []
    for (i++; i < lines.length && !lines[i]!.startsWith(fence[1]!); i++) inner.push(lines[i]!)
    if (i >= lines.length) fail(lang.replace(/^board-/, "") || "code", line, "fence is never closed")
    if (lang !== "mermaid" && !lang.startsWith("board-")) {
      plain.push(l, ...inner, lines[i]!)
      continue
    }
    flush()
    const block = lang.replace(/^board-/, "")
    const yaml = inner.join("\n")
    if (lang === "mermaid") parts.push({ kind: "mermaid", source: yaml })
    else if (block === "components") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, COMPONENT_FIELDS).entries()) {
        const id = text(o, "id", block, line, `item ${k + 1}`, true)!
        if (!ID.test(id)) fail(block, line, `${id}: an id is a letter then letters, digits or _ (it names a diagram node)`)
        if (RESERVED.has(id)) fail(block, line, `${id}: this word is reserved by Mermaid flowcharts; pick another id`)
        if (components.some((c) => c.id === id)) fail(block, line, `${id} is used twice on this page`)
        const level = text(o, "level", block, line, id, true)!.toLowerCase()
        if (!(LEVELS as readonly string[]).includes(level)) fail(block, line, `${id}: level must be one of ${LEVELS.join(", ")}`)
        const kind = text(o, "kind", block, line, id, true)!.toLowerCase()
        if (!(KINDS as readonly string[]).includes(kind)) fail(block, line, `${id}: kind must be one of ${KINDS.join(", ")}`)
        const parent = text(o, "parent", block, line, id, false)
        if (level !== "system" && !parent) fail(block, line, `${id}: a ${level} names its parent`)
        if (level === "system" && parent) fail(block, line, `${id}: a system has no parent`)
        const code = strings(o, "code", block, line, id)
        for (const c of code) {
          if (!/^[^:\s]+:\d+(-\d+)?$/.test(c)) fail(block, line, `${id}: code \`${c}\` must be path:line or path:start-end`)
          const path = c.split(":")[0]!
          if (path.startsWith("/") || path.startsWith("~") || path.split("/").includes("..")) fail(block, line, `${id}: code \`${c}\` must be a path inside the repository, relative, with no ..`)
        }
        const c: Component = {
          id, name: text(o, "name", block, line, id, true)!, level: level as Level, parent, kind: kind as Kind,
          tech: text(o, "tech", block, line, id, false), does: text(o, "does", block, line, id, false),
          satisfies: strings(o, "satisfies", block, line, id), code,
        }
        const change = changeOf(o, block, line, id)
        if (change) c.change = change
        const phase = phaseOf(o, phases, block, line, id)
        if (phase) { c.phase = phase; if (!change && phase !== phases[0]) c.change = "new" }
        const entry = entryOf(o, block, line, id)
        if (entry) c.entry = entry
        const links = linksOf(o, block, line, id)
        if (links) c.links = links
        components.push(c)
        if (parent) parents.push({ c, line })
      }
      if (!mapPlaced) { parts.push({ kind: "map" }); mapPlaced = true }
    } else if (block === "relations") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, RELATION_FIELDS).entries()) {
        const at = `item ${k + 1}`
        const r: Relation = { from: text(o, "from", block, line, at, true)!, to: text(o, "to", block, line, at, true)!, says: text(o, "says", block, line, at, false), via: text(o, "via", block, line, at, false) }
        const change = changeOf(o, block, line, `${r.from} → ${r.to}`)
        if (change) r.change = change
        const phase = phaseOf(o, phases, block, line, `${r.from} → ${r.to}`)
        if (phase) { r.phase = phase; if (!change && phase !== phases[0]) r.change = "new" }
        const links = linksOf(o, block, line, `${r.from} → ${r.to}`)
        if (links) r.links = links
        relations.push({ r, line })
      }
    } else if (block === "adrs") {
      const data = parseYaml(block, yaml, offset + start + 1)
      const ids: string[] = []
      for (const [k, o] of items(data, block, line, ADR_FIELDS).entries()) {
        const id = text(o, "id", block, line, `item ${k + 1}`, true)!
        if (components.some((c) => c.id === id) || adrs.some((x) => x.a.id === id)) fail(block, line, `${id} is used twice on this page`)
        const raw = o.options
        if (!Array.isArray(raw) || raw.length < 2) fail(block, line, `${id}: options needs at least two`)
        const options = raw.map((x, i) => {
          if (!x || typeof x !== "object" || Array.isArray(x)) fail(block, line, `${id}: option ${i + 1} must be a mapping of pick and effect`)
          const bad = Object.keys(x).filter((f) => f !== "pick" && f !== "effect")
          if (bad.length) fail(block, line, `${id}: option ${i + 1}: unknown field \`${bad[0]}\` (fields: pick, effect)`)
          return { pick: text(x as Record<string, unknown>, "pick", block, line, `${id} option ${i + 1}`, true)!, effect: text(x as Record<string, unknown>, "effect", block, line, `${id} option ${i + 1}`, false) }
        })
        const index = (f: string) => {
          if (o[f] === undefined) return undefined
          const n = Number(o[f])
          if (!(Number.isInteger(n) && n >= 0 && n < options.length)) fail(block, line, `${id}: ${f} must be an option index, 0 to ${options.length - 1}`)
          return n
        }
        adrs.push({ a: { id, title: text(o, "title", block, line, id, true)!, context: text(o, "context", block, line, id, false), options, lean: index("lean"), why: text(o, "why", block, line, id, false), consequences: text(o, "consequences", block, line, id, false), satisfies: strings(o, "satisfies", block, line, id), touches: strings(o, "touches", block, line, id), picked: index("picked") }, line })
        ids.push(id)
      }
      parts.push({ kind: "adrs", ids })
    } else if (block === "interfaces") {
      const data = parseYaml(block, yaml, offset + start + 1)
      for (const [k, o] of items(data, block, line, IFACE_FIELDS).entries()) {
        const id = text(o, "id", block, line, `item ${k + 1}`, true)!
        if (ifaces.some((x) => x.i.id === id)) fail(block, line, `${id} is used twice on this page`)
        const kind = text(o, "kind", block, line, id, true)!.toLowerCase()
        if (!(IFACE_KINDS as readonly string[]).includes(kind)) fail(block, line, `${id}: kind must be one of ${IFACE_KINDS.join(", ")}`)
        const lang = text(o, "lang", block, line, id, true)!.toLowerCase()
        if (!LANGS[lang]) fail(block, line, `${id}: lang must be one of ${Object.keys(LANGS).join(", ")}`)
        const sig = o.signature
        if (typeof sig !== "string" || !sig.trim()) fail(block, line, `${id}: signature is required, as a block of code (signature: |)`)
        ifaces.push({ i: { id, component: text(o, "component", block, line, id, true)!, kind: kind as Interface["kind"], lang, signature: sig.replace(/\n+$/, ""), contract: text(o, "contract", block, line, id, false), satisfies: strings(o, "satisfies", block, line, id), ...((ph) => (ph ? { phase: ph } : {}))(phaseOf(o, phases, block, line, id)), ...(o.links !== undefined ? { links: linksOf(o, block, line, id) } : {}) }, line })
      }
    } else if (block === "threads") {
      // answers wait for the whole page: an answer may name a component written further down
      threadBlocks.push({ data: parseYaml(block, yaml, offset + start + 1), line })
    } else if (LATER.includes(block)) {
      const data = parseYaml(block, yaml, offset + start + 1)
      if (!Array.isArray(data)) fail(block, line, "the block must be a YAML list")
      // an annexe item ships only with the test that executes it (SoftwareDesign § The Executable Annexe, pm#86)
      if (block === "annexe") data.forEach((o, n) => {
        const name = o && typeof o === "object" ? String((o as Record<string, unknown>).id ?? (o as Record<string, unknown>).name ?? `item ${n + 1}`) : `item ${n + 1}`
        const t = o && typeof o === "object" ? (o as Record<string, unknown>).test : undefined
        if (typeof t !== "string" || !t.trim()) fail(block, line, `${name}: test is required, the repo path of the test that executes this item`)
        if (isAbsolute(t) || t.split("/").includes("..")) fail(block, line, `${name}: test ${t} must be a repo-relative path with no ..`)
      })
      ;(later[block] ??= []).push(...data)
      parts.push({ kind: "later", block, count: data.length })
    } else if (REFUSED.includes(block)) {
      fail(block, line, "not used on an architecture page: a box is a board-components item, an arrow a board-relations item")
    } else fail(block, line, "unknown block")
  }
  flush()
  if (!components.length) throw new ArchitectureError("an architecture page needs at least one board-components block")
  const byId = new Map(components.map((c) => [c.id, c]))
  // a parent is one level up: a container sits in a system, a component in a container
  for (const { c, line } of parents) {
    const p = byId.get(c.parent!)
    if (!p) fail("components", line, `${c.id}: parent ${c.parent} is not a component on this page`)
    const want = c.level === "container" ? "system" : "container"
    if (p.level !== want) fail("components", line, `${c.id}: a ${c.level}'s parent is a ${want}, and ${p.id} is a ${p.level}`)
  }
  for (const { r, line } of relations) {
    for (const end of [r.from, r.to]) if (!byId.has(end)) fail("relations", line, `${r.from} → ${r.to}: ${end} is not a component on this page`)
    if (r.from === r.to) fail("relations", line, `${r.from} → ${r.to}: a component does not relate to itself`)
  }
  for (const { i, line } of ifaces) if (!byId.has(i.component)) fail("interfaces", line, `${i.id}: component ${i.component} is not a component on this page`)
  for (const { a, line } of adrs) for (const t of a.touches) if (!byId.has(t)) fail("adrs", line, `${a.id}: touches ${t}, which is not a component on this page`)
  const known = new Set([...adrs.map((x) => ANCHOR.adr(x.a.id)), ...components.map((c) => ANCHOR.component(c.id)), ...ifaces.map((x) => ANCHOR.iface(x.i.id))])
  const threads: ThreadAnswers = {}
  for (const b of threadBlocks) {
    let got: ThreadAnswers
    try { got = parseThreadAnswers(b.data, b.line, known) } catch (e) { if (e instanceof ThreadsError) throw new ArchitectureError(e.message); throw e }
    for (const [anchor, list] of Object.entries(got)) (threads[anchor] ??= []).push(...list)
  }
  // code refs link to GitHub at the board's commit: the repository is owner/name, and a link needs the commit
  if (frontmatter.repo !== undefined) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(frontmatter.repo)) throw new ArchitectureError(`frontmatter repo: \`${frontmatter.repo}\` must be <owner>/<name>, a GitHub repository`)
    if (!/^[0-9a-f]{7,40}$/i.test(frontmatter.sha ?? "")) throw new ArchitectureError("frontmatter repo: needs sha:, the commit its code refs link to (7 to 40 hex digits)")
  }
  const lang = frontmatter.lang === "fr" ? "fr" : "en"
  return { frontmatter, title: title || "Architecture", lang, phases, intro, sections, components, relations: relations.map((x) => x.r), adrs: adrs.map((x) => x.a), interfaces: ifaces.map((x) => x.i), threads, later }
}

/** Whether a source asks for the architecture template: `template: architecture` in its frontmatter. */
export function isArchitectureSource(src: string): boolean {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  return !!fm && /^template:\s*"?architecture"?\s*$/m.test(fm[1]!)
}
