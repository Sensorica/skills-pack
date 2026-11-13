/**
 * meeting/parse.ts: a meeting journal, read as the data a Meeting Niceboard renders.
 *
 * Ported from a design system's meeting parser, where the template was first built, and extended to
 * the French journal shape (`Mises à jour`, `Décisions`, `[2 à 12]`, `**the user :**`).
 *
 * The journal shape is fixed (TL;DR, Updates, Discussion, Decisions, Discussed not decided,
 * Actions, Outstanding, Corrections), but older journals vary: hard-wrapped lines, `###`
 * subsections, a Reports section, actions without a bold owner, an actions table. Anything the
 * parser does not recognise renders as prose, so no text is lost.
 */
import { inline, render } from "../render/RenderMarkdown.ts"

/** Minutes into the recording, as written in the journal: `[62 to 67m]`, `[2 à 12]`, `[31]`. */
export type Span = [number, number]

export type Block =
  | { type: "entry"; id: string; lead: string; leadHtml: string; html: string; spans: Span[] }
  | { type: "sub"; id: string; title: string }
  | { type: "item"; id: string; lead: string; leadHtml: string; html: string; spans: Span[]; recorded?: boolean }
  /** A ```mermaid fence: a diagram, numbered and captioned by its `%% caption:` line. */
  | { type: "figure"; id: string; lead: string; leadHtml: string; html: string; spans: Span[]; caption: string; n: number }
  /** Any other fence: code, shown as written, never numbered. */
  | { type: "code"; id: string; lead: string; leadHtml: string; html: string; spans: Span[] }

export type SectionKind = "tldr" | "prose" | "decisions" | "open" | "actions" | "outstanding" | "corrections"

export type Section = { id: string; title: string; kind: SectionKind; lede: string; blocks: Block[] }

/** An action, and the section it was written in (a journal may carry two Actions sections). */
export type Action = { id: string; section: string; owner: string; html: string; text: string; spans: Span[]; recorded: boolean }

export type Lang = "en" | "fr"

export type Meeting = {
  title: string
  lang: Lang
  frontmatter: Record<string, string>
  dateLine: string
  attendees: string
  context: string
  /** Header paragraphs other than Date, Attendees and Context (a facilitator line, an intro), so nothing above the first section is lost. */
  intro: string[]
  durationMin: number | null
  breaks: Span[]
  tldr: string
  sections: Section[]
  actions: Action[]
  owners: string[]
  /** Words of the journal's body that the page carries, for the no-text-lost check. */
  words: number
}

const PART = String.raw`\d+\s*m?(?:\s*(?:to|à|-|–)\s*\d+\s*m?)?`
const SPAN_RE = new RegExp(String.raw`\s*\[(${PART}(?:\s*,\s*${PART})*)\]\s*\.?\s*$`)

/** Pull the trailing minute ranges off a paragraph or bullet. */
export function takeSpans(text: string): { text: string; spans: Span[] } {
  const m = text.match(SPAN_RE)
  if (!m) return { text, spans: [] }
  const spans = m[1]!.split(",").map((part) => {
    const [a, b] = part.replace(/m/g, "").trim().split(/\s*(?:to|à|-|–)\s*/).map(Number)
    return [a!, b ?? a!] as Span
  })
  return { text: text.slice(0, m.index).trim(), spans }
}

/** Markdown inline marks stripped, for labels, exports and word counts. */
export const plain = (s: string) => s.replace(/\*\*|`|\[([^\]]+)\]\([^)]*\)/g, (_, t) => t ?? "").trim()

/**
 * `**Lead.** rest` or `**Owner:** rest` (`**Owner :**` in French) -> lead and rest. A bold phrase
 * that runs on into its sentence (`**Whether X** happens`) is not a lead and stays inline.
 */
export function splitLead(text: string): { lead: string; rest: string } {
  const m = text.match(/^\*\*(.+?)\*\*(\s*[:.]?)\s*([\s\S]*)$/)
  if (!m) return { lead: "", rest: text }
  const [, bold, mark, rest] = m
  const isLead = /[.:?!]$/.test(bold!.trim()) || mark!.trim() !== "" || !rest
  if (!isLead) return { lead: "", rest: text }
  return { lead: bold!.replace(/\s*[.:]\s*$/, "").trim(), rest: rest!.trim() }
}

export function slugify(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

/** Element ids the page itself uses: a section never takes one, or its script would bind to the heading. */
export const PAGE_IDS = ["tldr", "anything-else", "comment", "reset", "saved", "reader", "copyAll", "toast", "errs", "rec", "nDone", "nSettled"]

export function sectionKind(title: string): SectionKind {
  const t = slugify(title)
  if (t.startsWith("tl-dr")) return "tldr"
  if (t.startsWith("decision")) return "decisions"
  if (t.includes("not-decided") || t.includes("non-tranche") || t.startsWith("open-question") || t.startsWith("questions-ouvertes")) return "open"
  if (t.startsWith("action")) return "actions"
  if (t.startsWith("outstanding") || t.startsWith("en-suspens")) return "outstanding"
  if (t.startsWith("correction")) return "corrections"
  return "prose"
}

type Chunk = { kind: "p" | "li" | "h3" | "table" | "code"; text: string; rows?: string[][] }

/** Split a section body into paragraphs, bullets, tables and `###` headings, joining wrapped lines. */
function chunks(body: string): Chunk[] {
  const out: Chunk[] = []
  let cur: Chunk | null = null
  // A fenced block is kept whole, blank lines included, and never joins its neighbours.
  let fence: Chunk | null = null
  for (const raw of body.split("\n")) {
    if (fence) {
      fence.text += raw + "\n"
      if (/^```\s*$/.test(raw)) fence = null
      continue
    }
    if (/^```/.test(raw)) {
      fence = { kind: "code", text: raw + "\n" }
      out.push(fence)
      cur = null
      continue
    }
    const line = raw.replace(/\s+$/, "")
    if (!line.trim()) {
      cur = null
      continue
    }
    if (/^\|/.test(line)) {
      if (cur?.kind !== "table") {
        cur = { kind: "table", text: "", rows: [] }
        out.push(cur)
      }
      cur.text += line + "\n"
      if (!/^\|[\s:|-]+\|$/.test(line)) cur.rows!.push(line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()))
      continue
    }
    if (/^###\s/.test(line)) {
      out.push({ kind: "h3", text: line.replace(/^###\s+/, "") })
      cur = null
      continue
    }
    const bullet = line.match(/^(?:[-*]|\d+\.)\s+(.*)$/)
    if (bullet) {
      cur = { kind: "li", text: bullet[1]! }
      out.push(cur)
      continue
    }
    const nested = line.match(/^\s+(?:[-*]|\d+\.)\s+(.*)$/)
    if (nested && cur) {
      cur.text += " · " + nested[1]
      continue
    }
    if (cur) {
      cur.text += " " + line.trim()
      continue
    }
    cur = { kind: "p", text: line.trim() }
    out.push(cur)
  }
  return out
}

/** `(2h 41m, ...)`, `(1 h 47, ...)` or `(72 min)` on the date line. */
export function durationOf(dateLine: string): number | null {
  const hm = dateLine.match(/\((\d+)\s*h\s*(\d+)/)
  if (hm) return Number(hm[1]) * 60 + Number(hm[2])
  const min = dateLine.match(/\((\d+)\s*min/)
  return min ? Number(min[1]) : null
}

/** `breaks at 54 to 62m and 106 to 110m`, `pause de 80 à 84`. */
export function breaksOf(dateLine: string): Span[] {
  const at = dateLine.match(/(?:breaks?|pauses?)\s+(?:at|de|à|entre)?\s*([^)]*)/i)
  if (!at) return []
  return [...at[1]!.matchAll(/(\d+)\s*(?:to|à|-|–)\s*(\d+)/g)].map((m) => [Number(m[1]), Number(m[2])] as Span)
}

const countWords = (s: string) => plain(s).split(/\s+/).filter(Boolean).length

/** The journal's language: French when its section headings are French, else English. `lang:` in the frontmatter wins. */
function langOf(fm: Record<string, string>, body: string): Lang {
  if (fm.lang === "fr" || fm.lang === "en") return fm.lang
  return /^##\s+(Mises à jour|Décisions|Discuté|Depuis la dernière|En suspens|Corrections après)/m.test(body) ? "fr" : "en"
}

export function parseMeeting(src: string): Meeting {
  const fm: Record<string, string> = {}
  const body = src.replace(/^---\n([\s\S]*?)\n---\n/, (_, block: string) => {
    for (const line of block.split("\n")) {
      const m = line.match(/^(\w+):\s*"?(.*?)"?\s*$/)
      if (m) fm[m[1]!] = m[2]!
    }
    return ""
  })

  const title = body.match(/^# (.+)$/m)?.[1]!.trim() ?? "Meeting"
  const HEAD = { date: ["Date"], attendees: ["Attendees", "Participants"], context: ["Context", "Contexte"] }
  const head = (keys: string[]) => {
    for (const k of keys) {
      const m = body.match(new RegExp(String.raw`^\*\*${k}\s*:\*\*\s*([\s\S]*?)(?=\n\s*\n|\n\*\*\p{Lu}[\p{L}]+\s*:\*\*|\n## )`, "mu"))
      if (m) return m[1]!.replace(/\s*\n\s*/g, " ").trim()
    }
    return ""
  }
  const dateLine = head(HEAD.date)
  const lang = langOf(fm, body)
  const team = lang === "fr" ? "Équipe" : "Team"

  // The header: everything between the title and the first section that is not one of the three known lines.
  const [pre, ...parts] = body.split(/^## /m)
  const known = new RegExp(String.raw`^\*\*(${Object.values(HEAD).flat().join("|")})\s*:\*\*`, "u")
  const intro: string[] = []
  let words = 0
  // A `**Label:**` line opens its own paragraph even when the header lines touch, so an unknown one is never swallowed by a known one.
  const header = pre!.replace(/^# .+$/m, "").replace(/\n(?=\*\*\p{Lu}[^*\n]*?\s*:\*\*)/gu, "\n\n")
  for (const c of chunks(header)) {
    if (known.test(c.text)) continue
    words += countWords(c.text)
    intro.push(c.kind === "table" ? render(c.text) : inline(c.text))
  }

  const sections: Section[] = []
  const actions: Action[] = []
  const used = new Set(PAGE_IDS)
  let tldr = ""
  let figures = 0

  for (const part of parts) {
    const nl = part.indexOf("\n")
    const titleText = (nl < 0 ? part : part.slice(0, nl)).trim()
    const kind = sectionKind(titleText)
    let id = slugify(titleText) || `s${sections.length + 1}`
    for (let k = 2; used.has(id); k++) id = `${slugify(titleText) || "s"}-${k}`
    used.add(id)
    const section: Section = { id, title: titleText, kind, lede: "", blocks: [] }
    let n = 0
    // In an Actions section, a `### Owner` heading names the owner of the bullets under it (the older journal shape).
    let owner = team
    for (const c of chunks(nl < 0 ? "" : part.slice(nl + 1))) {
      // A diagram's source is not prose the page shows as text, so it stays out of the no-text-lost count.
      if (c.kind !== "code") words += countWords(c.text.replace(/\|/g, " "))
      if (kind === "tldr") {
        tldr += (tldr ? "\n\n" : "") + c.text
        continue
      }
      if (c.kind === "table") {
        const rows = c.rows!
        if (kind === "actions" && rows.length > 1) {
          for (const r of rows.slice(1)) {
            n += 1
            const ref = (r[2] ?? "").replace(/^\[|\]$/g, "")
            const spans = ref ? takeSpans(` [${ref}]`).spans : []
            const cell = r[1] ?? ""
            const ticked = /^\[[xX]\]\s*/.test(cell)
            const what = cell.replace(/^\[[ xX]\]\s*/, "")
            actions.push({ id: `${id}--${n}`, section: id, owner: r[0] || team, html: inline(what), text: plain(what), spans, recorded: ticked })
          }
        } else section.lede += render(c.text)
        continue
      }
      if (c.kind === "code" && !/^```\s*mermaid\b/.test(c.text)) {
        n += 1
        section.blocks.push({ type: "code", id: `${id}--code${n}`, lead: "", leadHtml: "", html: render(c.text), spans: [] })
        continue
      }
      if (c.kind === "code") {
        figures += 1
        const caption = (c.text.match(/^%%\s*caption:\s*(.+)$/m)?.[1] ?? "").trim()
        section.blocks.push({ type: "figure", id: `${id}--fig${figures}`, lead: caption, leadHtml: inline(caption), html: render(c.text), spans: [], caption, n: figures })
        continue
      }
      if (c.kind === "h3") {
        if (kind === "actions") owner = plain(c.text).replace(/\s*[:.]\s*$/, "") || team
        else section.blocks.push({ type: "sub", id: `${id}--${slugify(c.text)}`, title: c.text })
        continue
      }
      // `- [x] ...` in the journal records an action as done or a question as settled, on the record.
      const task = c.kind === "li" ? c.text.match(/^\[( |x|X)\]\s+/) : null
      const recorded = !!task && task[1] !== " "
      const { text, spans } = takeSpans(task ? c.text.slice(task[0].length) : c.text)
      n += 1
      // `--` never occurs in a slug, so a block id can never equal a section id (`## Updates 2` is `updates-2`).
      const bid = `${id}--${n}`
      const { lead, rest } = splitLead(text)
      // An action is a bullet, or a paragraph that opens on its owner (`**Leo:** ...`).
      const ownerLead = /^\*\*[^*]+?(\s*:\*\*|\*\*\s*:)/.test(text)
      if (kind === "actions" && (c.kind === "li" || ownerLead)) {
        actions.push({ id: bid, section: id, owner: (ownerLead && lead) || owner, html: inline(lead ? rest : text), text: plain(lead ? rest : text), spans, recorded })
        continue
      }
      if (c.kind === "p" && !text.startsWith("**") && kind !== "prose") {
        section.lede += (section.lede ? " " : "") + inline(text)
        continue
      }
      // Leads read as sentences on the page: a full stop is added unless one is there.
      const leadHtml = lead ? inline(/[?!.]$/.test(lead) ? lead : `${lead}.`) : ""
      section.blocks.push({ type: c.kind === "li" ? "item" : "entry", id: bid, lead: plain(lead), leadHtml, html: inline(lead ? rest : text), spans, ...(recorded ? { recorded } : {}) })
    }
    sections.push(section)
  }

  return {
    title,
    lang,
    frontmatter: fm,
    dateLine: plain(dateLine),
    attendees: inline(head(HEAD.attendees)),
    context: inline(head(HEAD.context)),
    intro,
    durationMin: durationOf(dateLine),
    breaks: breaksOf(dateLine),
    tldr: inline(tldr.replace(/\n\n/g, " ")),
    sections,
    actions,
    owners: [...new Set(actions.map((a) => a.owner))],
    words,
  }
}
